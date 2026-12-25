// ──────────────────────────────────────────────
// Global Error Handlers (prevent server crashes)
// ──────────────────────────────────────────────
process.on('uncaughtException', (err) => {
  console.error('=== UNCAUGHT EXCEPTION ===');
  console.error('Error name:', err?.name);
  console.error('Error message:', err?.message);
  console.error('Stack trace:', err?.stack);
  console.error('============================');
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('=== UNHANDLED REJECTION ===');
  console.error('Reason:', reason);
  console.error('Promise:', promise);
  console.error('============================');
});

const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const session = require('express-session');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const ProcessedPaymentEvent = require('./models/ProcessedPaymentEvent');
const Booking = require('./models/Booking');
const OAuthHandoff = require('./models/OAuthHandoff');
const { google } = require('googleapis');
const { createOAuth2ClientWithRefresh, buildGcalEventBody, insertEventWithOptionalMeet, bookingConfirmedDescription } = require('./services/googleCalendar');
const fs = require('fs');
const path = require('path');
const rateLimit = require('express-rate-limit');
const pricing = require('./config/pricing');
const { TERMS_VERSION } = require('./config/legal');
const crypto = require('crypto'); // For Lemon Squeezy webhook HMAC signature verification
const multer = require('multer');
const { getRequestLocation, getRequestTimeZone, isValidTimeZone, buildLocation } = require('./services/userLocation');
const { getScheduleEventsForDate, isZeroDurationEvent, occurrenceDateOf, nextDateForDay, pinUndatedOneOffs } = require('./services/scheduleOccurrence');
const { detectContact } = require('./services/contactDetect');
const { notifyUser } = require('./services/userNotify');
const { verifyAppleIdentityToken, isAppleEmailVerified } = require('./services/appleAuth');
const { computeFreeGaps } = require('./services/freeGaps');
const { normalizeGroupSize, openSlots, groupStatus, responderKey, pendingSummary, heldTimes, slotHeldBy, slotIsPast, slotClashesSchedule } = require('./services/groupBooking');

// Times friends already marked on a host's open meeting links, so parallel
// coordinations never hand the same hour to two people (see heldTimes).
async function loadHeldTimes(hostId, excludeBookingId = null) {
  try {
    const others = await Booking.find({
      hostId, status: 'active', isLocked: { $ne: true }, 'responses.0': { $exists: true },
      ...(excludeBookingId ? { bookingId: { $ne: excludeBookingId } } : {})
    }).select('bookingId hostTimezone status isLocked groupSize responses slots duration date subject').limit(50).lean();
    return heldTimes(others, { excludeBookingId });
  } catch (err) {
    console.error('Held times lookup failed:', err.message);
    return [];
  }
}
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } }); // 10MB max

dotenv.config({ path: path.join(__dirname, '.env') });

const isProduction = process.env.NODE_ENV === 'production' || !!process.env.RENDER;

// Node's c-ares DNS resolver can fail to query a link-local IPv6 DNS server
// (seen on some Windows networks) with ECONNREFUSED specifically on the SRV
// lookup `mongodb+srv://` needs, even though the OS resolver (nslookup) has
// no trouble with it. Point Node at public DNS for local dev only, so the
// Atlas connection doesn't depend on that resolver; production environments
// (Render) are unaffected.
if (!isProduction) {
  try {
    require('dns').setServers(['8.8.8.8', '1.1.1.1']);
  } catch (dnsErr) {
    console.warn('Could not set fallback DNS servers:', dnsErr.message);
  }
}

const JWT_SECRET = require('./config/jwtSecret');
const SESSION_SECRET = process.env.SESSION_SECRET?.trim() || (!isProduction ? 'calendai-secret-key-change-me' : null);
const MONGO_URI = process.env.MONGODB_URI?.trim() || process.env.MONGO_URI?.trim() || (!isProduction ? 'mongodb://localhost:27017/calendai' : null);
if (isProduction && (!JWT_SECRET || !SESSION_SECRET || !MONGO_URI)) {
  throw new Error('Production requires JWT_SECRET, SESSION_SECRET, and MONGODB_URI (or MONGO_URI).');
}
if (!JWT_SECRET || !SESSION_SECRET || !MONGO_URI) {
  throw new Error('JWT_SECRET, SESSION_SECRET, and MONGODB_URI are required.');
}

// ──────────────────────────────────────────────
// Safe module initialization (never crash on missing deps)
// ──────────────────────────────────────────────

// Safe import of AI service - if @google/generative-ai is missing,
// the server still starts and uses the fallback parser.
let parseWithGemini, parseWithGeminiSmart, rescheduleWithGemini, cleanTitle, parseImageWithVision;
try {
  const aiService = require('./services/aiService');
  parseWithGemini = aiService.parseWithGemini;
  parseWithGeminiSmart = aiService.parseWithGeminiSmart;
  rescheduleWithGemini = aiService.rescheduleWithGemini;
  cleanTitle = aiService.cleanTitle;
  parseImageWithVision = aiService.parseImageWithVision;
  console.log('✅ AI Service loaded successfully');
} catch (aiErr) {
  console.error('⚠️ Failed to load AI service:', aiErr.message);
  console.error('⚠️ Server will start with fallback parser only.');
  // Provide safe fallbacks so the server never crashes
  const { fallbackParseAdvice } = require('./services/aiFallback');
  parseWithGemini = async (text, options = {}) => fallbackParseAdvice(text);
  parseImageWithVision = async (base64Image, mimeType) => ({
    isBlocked: false,
    error: 'AI vision parsing unavailable - fallback mode',
    events: [],
    replyMessage: 'עיבוד תמונה לא זמין כרגע.'
  });
  rescheduleWithGemini = async (currentSchedule, reason) => {
    throw new Error('AI reschedule unavailable - fallback mode');
  };
  cleanTitle = (title) => title || 'פגישה / אירוע';
}

// Safe Lemon Squeezy initialization - never crash if LEMON_SQUEEZY_API_KEY is missing
// CalendAI uses Lemon Squeezy for payment processing (not Stripe).
let lemonSqueezyEnabled = false;
try {
  const lsApiKey = process.env.LEMON_SQUEEZY_API_KEY?.trim();
  if (lsApiKey && lsApiKey !== 'your_lemon_squeezy_api_key_here') {
    lemonSqueezyEnabled = true;
    console.log('✅ Lemon Squeezy payment service configured');
  } else {
    console.warn('⚠️ LEMON_SQUEEZY_API_KEY not configured. Payment features disabled.');
  }
} catch (lsErr) {
  console.error('⚠️ Failed to initialize Lemon Squeezy:', lsErr.message);
  console.error('⚠️ Payment features will be disabled.');
}

// ── Startup Environment Checks ──
console.log('=== CalendAI Startup Environment Check ===');
console.log('GOOGLE_CLIENT_ID:', process.env.GOOGLE_CLIENT_ID ? '✅ SET' : '❌ MISSING');
console.log('GOOGLE_CLIENT_SECRET:', process.env.GOOGLE_CLIENT_SECRET ? '✅ SET' : '❌ MISSING');
console.log('MONGODB_URI:', (process.env.MONGODB_URI || process.env.MONGO_URI) ? '✅ SET' : '❌ MISSING (will use default)');
console.log('ANTHROPIC_API_KEY:', process.env.ANTHROPIC_API_KEY ? '✅ SET (AI = Claude)' : '❌ MISSING (AI falls back to OpenRouter/DeepSeek)');
console.log('OPENROUTER_API_KEY:', process.env.OPENROUTER_API_KEY ? '✅ SET' : '❌ MISSING');
console.log('SESSION_SECRET:', process.env.SESSION_SECRET ? '✅ SET' : '❌ MISSING (will use default)');
console.log('NODE_ENV:', process.env.NODE_ENV || 'not set');
console.log('RENDER:', process.env.RENDER || 'not set');
console.log('PORT:', process.env.PORT || 'not set (will use 5000)');
console.log('========================================');

const app = express();
const PORT = process.env.PORT || 5000;
// The native app opens sign-in in the system browser (Google blocks web views),
// tagged with ?platform=native. The OAuth `state` carries that tag through the
// provider, and the callback then returns to the app via its URL scheme.
// A web sign-in carries the page's own origin the same way (see services/oauthReturn.js).
const { createOAuthReturn, NATIVE_APP_AUTH_URL } = require('./services/oauthReturn');
let oauthReturn = null; // built once the frontend URLs below are known
function oauthReturnBase(req) {
  return oauthReturn.baseFor(req.query.state);
}

async function createOAuthHandoff(userId) {
  const code = crypto.randomBytes(32).toString('base64url');
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  await OAuthHandoff.create({ codeHash, userId, expiresAt: new Date(Date.now() + 60_000) });
  return code;
}

// Leaves the login waiting for a home-screen web app that started this sign-in
// (see services/oauthReturn.js). Best effort: the normal redirect still happens.
async function createPwaPollHandoff(state, userId) {
  const pollHash = oauthReturn.pollHashFor(state);
  if (!pollHash) return;
  try {
    const codeHash = `poll:${pollHash}`;
    await OAuthHandoff.deleteOne({ codeHash });
    await OAuthHandoff.create({ codeHash, userId, expiresAt: new Date(Date.now() + 10 * 60_000) });
  } catch (e) {
    console.warn('Could not leave home-screen login handoff:', e.message);
  }
}

// ──────────────────────────────────────────────
// MongoDB Connection
// ──────────────────────────────────────────────
// Support both MONGODB_URI and MONGO_URI env variable names
const mongoReady = mongoose.connect(MONGO_URI);

// ──────────────────────────────────────────────
// User Schema (MongoDB) — shared model, see ./models/User.js
// ──────────────────────────────────────────────
const User = require('./models/User');

// ──────────────────────────────────────────────
// Persistent file-based storage (fallback for anonymous users)
// ──────────────────────────────────────────────
const DATA_DIR = path.join(__dirname, 'data');
const SCHEDULES_FILE = path.join(DATA_DIR, 'schedules.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadSchedules() {
  try {
    if (fs.existsSync(SCHEDULES_FILE)) {
      const raw = fs.readFileSync(SCHEDULES_FILE, 'utf-8');
      const data = JSON.parse(raw);
      const map = new Map();
      for (const [key, value] of Object.entries(data)) {
        map.set(key, value);
      }
      return map;
    }
  } catch (err) {
    console.error('Failed to load schedules from file:', err.message);
  }
  return new Map();
}

function saveSchedules(map) {
  try {
    const obj = {};
    for (const [key, value] of map.entries()) {
      obj[key] = value;
    }
    fs.writeFileSync(SCHEDULES_FILE, JSON.stringify(obj, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save schedules to file:', err.message);
  }
}

// ──────────────────────────────────────────────
// 1. Middleware
// ──────────────────────────────────────────────
// Frontend and backend are two separate Render services (different origins).
const PRODUCTION_APP_URL = 'https://www.calendai.org';
const PRODUCTION_BACKEND_URL = 'https://calendai-backend-dfmi.onrender.com';
const FRONTEND_URL = (process.env.FRONTEND_URL?.trim() || process.env.CLIENT_URL?.trim() || (isProduction ? PRODUCTION_APP_URL : 'http://localhost:5173')).replace(/\/+$/, '');
const CLIENT_URL = (process.env.CLIENT_URL?.trim() || FRONTEND_URL).replace(/\/+$/, '');
const BACKEND_URL = (process.env.BACKEND_URL?.trim() || (isProduction ? PRODUCTION_BACKEND_URL : 'http://localhost:5000')).replace(/\/+$/, '');
const GOOGLE_CALLBACK_URL = (process.env.GOOGLE_CALLBACK_URL?.trim() || `${BACKEND_URL}/api/auth/google/callback`).replace(/\/+$/, '');

app.set('trust proxy', 1);
app.set('frontendUrl', FRONTEND_URL);

const corsOrigin = process.env.FRONTEND_URL?.trim() || process.env.CORS_ORIGIN?.trim();
// Origins of the Capacitor native apps (iOS: capacitor://localhost, Android: https://localhost).
const NATIVE_APP_ORIGINS = ['capacitor://localhost', 'https://localhost'];
// CRITICAL: CORS origin must be explicit URLs, NOT wildcard '*', when using credentials: true
// Other web addresses that serve the same frontend. A home-screen icon added from
// one of them keeps opening that address, so it must be able to call the API and
// to finish Google sign-in there (not on www) or the login never sticks.
const PRODUCTION_ALT_APP_ORIGINS = ['https://calendai.org', 'https://calendai-q59p.onrender.com'];
const allowedOrigins = [
  ...(corsOrigin && corsOrigin !== '*'
    ? corsOrigin.split(',').map(origin => origin.trim().replace(/\/+$/, '')).filter(Boolean)
    : ['http://localhost:5173', PRODUCTION_APP_URL]),
  ...(isProduction ? [PRODUCTION_APP_URL, ...PRODUCTION_ALT_APP_ORIGINS] : []),
  ...NATIVE_APP_ORIGINS
];
oauthReturn = createOAuthReturn({
  frontendUrl: FRONTEND_URL,
  extraOrigins: allowedOrigins.filter(origin => !NATIVE_APP_ORIGINS.includes(origin))
});
// .env's FRONTEND_URL is a production value (e.g. https://calendai.onrender.com),
// which — when set, even while developing locally — replaced the list above
// entirely and silently dropped localhost:5173. That made every cross-origin
// fetch from the local Vite dev server fail with a CORS error that surfaces
// to users as a bare "Failed to fetch". Always keep localhost allowed outside
// production so local dev keeps working no matter what FRONTEND_URL is set to.
if (!isProduction && !allowedOrigins.includes('http://localhost:5173')) {
  allowedOrigins.push('http://localhost:5173');
}
app.use(cors({
  origin: allowedOrigins,
  credentials: true
}));

// ── Raw body middleware for payment webhook path ──
// MUST run BEFORE express.json() so the body remains a raw Buffer
// for HMAC signature verification (Stripe & Lemon Squeezy).
// body-parser sets req._body = true after raw parsing, so express.json()
// will skip requests already consumed by express.raw().
app.use('/api/payments/webhook', express.raw({ type: 'application/json' }));
app.use('/api/payments/paddle', express.raw({ type: '*/*', limit: '256kb' }));

app.use(express.json());

// ──────────────────────────────────────────────
// Serve frontend static files in production
// ──────────────────────────────────────────────
const frontendDist = path.join(__dirname, '..', 'frontend', 'dist');
app.use(express.static(frontendDist));

app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    httpOnly: true,
    maxAge: 30 * 24 * 60 * 60 * 1000
  }
}));

app.use(passport.initialize());
app.use(passport.session());

// ──────────────────────────────────────────────
// Rate limiting for AI-powered / expensive endpoints
// ──────────────────────────────────────────────
const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again in a minute.' }
});

// Email/password login and sign-up: stops password guessing from one address.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again in 15 minutes.' }
});

// New email accounts per IP per day. Every account gets free AI points, so
// a script that makes many accounts would cost us real money. (Google, Apple
// and Microsoft sign-ups come with a checked email and are not limited here.)
const registerLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: () => pricing.emailSignupsPerIpPerDay,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many new accounts from this network today. Please try again tomorrow.' }
});

// ──────────────────────────────────────────────
// Global Shabbat Middleware — blocks ALL API requests during Shabbat
// except for: /api/health, /api/shabbat/status, and static files.
// ──────────────────────────────────────────────
app.use('/api/', (req, res, next) => {
  requestTimeZone.run(getRequestTimeZone(req), next);
});

app.use('/api/', (req, res, next) => {
  // Skip Shabbat check for these whitelisted paths
  const whitelistedPaths = ['/api/health', '/api/shabbat/status'];
  // Inside app.use('/api/') req.path has the mount stripped ('/health'), so compare the full path.
  if (whitelistedPaths.includes(req.baseUrl + req.path)) {
    return next();
  }
  // The weekly closure can be switched off on the server (SHABBAT_CLOSURE=off).
  if (!shabbatService.isClosureEnabled()) return next();

  // Check if it is currently Shabbat where the requesting user is
  // (their time zone / GPS, sent by the app; Jerusalem when unknown).
  const requestLocation = getRequestLocation(req);
  // The closure is for users in Israel only; abroad the app stays open.
  if (!shabbatService.isClosureLocation(requestLocation)) return next();
  const shabbatStatus = shabbatService.isShabbatNow(requestLocation);
  if (shabbatStatus) {
    return res.status(503).json({
      isShabbat: true,
      shabbatActive: true,
      error: 'שבת שלום 🕯️ המערכת אינה זמינה בשבת. נשוב לפעול במוצאי שבת.',
      message: 'Shabbat mode is active. The system is unavailable until after Havdalah.'
    });
  }

  next();
});

// ──────────────────────────────────────────────
// 2. Google OAuth Strategy (if keys are configured)
// ──────────────────────────────────────────────
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID?.trim();
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET?.trim();

if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET &&
    GOOGLE_CLIENT_ID !== 'your_google_client_id_here') {
  passport.use(new GoogleStrategy({
    clientID: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    callbackURL: GOOGLE_CALLBACK_URL,
    accessType: 'offline',
    prompt: 'consent'
  }, async (accessToken, refreshToken, profile, done) => {
    try {
      // Find or create user in MongoDB
      let user = await User.findOne({ googleId: profile.id });
      if (!user) {
        user = await User.findOne({ email: profile.emails?.[0]?.value || '' });
        // An account created through Microsoft login carries an email Microsoft
        // did not necessarily verify, so a stranger could have pre-registered
        // this address there. Never hand such an account to a Google login.
        if (user && user.microsoftId && !user.googleId) {
          console.warn(`Google login refused to link to Microsoft-created account ${user._id}`);
          return done(null, false, { message: 'email_registered_with_microsoft' });
        }
        if (user) {
          user.googleId = profile.id;
          // Password sign-up never verifies the email, so a stranger could have
          // registered this address first with a password of their own. Google
          // has now proven who owns it: drop that password so only the owner
          // can get in.
          if (user.password) {
            console.warn(`Google login cleared the unverified password on account ${user._id}`);
            user.password = undefined;
          }
          if (!user.displayName) user.displayName = profile.displayName;
          if (!user.photo) user.photo = profile.photos?.[0]?.value || '';
          await user.save();
        } else {
          user = await User.create({
            googleId: profile.id,
            displayName: profile.displayName,
            email: profile.emails?.[0]?.value || '',
            photo: profile.photos?.[0]?.value || ''
          });
        }
      }

      // Save Google tokens to the user model for Calendar API access
      if (accessToken) {
        user.googleAccessToken = accessToken;
      }
      if (refreshToken) {
        user.googleRefreshToken = refreshToken;
      }
      await user.save();

      return done(null, { ...user.toObject(), accessToken });
    } catch (err) {
      console.error('=== GOOGLE STRATEGY ERROR ===');
      console.error('Error name:', err.name);
      console.error('Error message:', err.message);
      console.error('Stack trace:', err.stack);
      console.error('Profile ID:', profile?.id);
      console.error('Profile email:', profile?.emails?.[0]?.value);
      console.error('==============================');
      return done(err, null);
    }
  }));

  passport.serializeUser((user, done) => {
    // Store only the user ID in the session (minimal session size)
    const userId = user._id || user.id || user.googleId;
    done(null, userId ? userId.toString() : 'unknown');
  });

  passport.deserializeUser(async (id, done) => {
    try {
      let userData = { id, googleId: id };
      if (mongoose.Types.ObjectId.isValid(id)) {
        const dbUser = await User.findById(id).lean().catch(() => null);
        if (dbUser) {
          userData = {
            _id: dbUser._id,
            id: dbUser._id,
            googleId: dbUser.googleId,
            email: dbUser.email,
            displayName: dbUser.displayName,
            photo: dbUser.photo,
            isPro: isProActive(dbUser),
            proSource: dbUser.proSource,
            proExpiresAt: dbUser.proExpiresAt,
            stripeCustomerId: dbUser.stripeCustomerId,
            aiCredits: dbUser.aiCredits
          };
        }
      } else {
        const dbUser = await User.findOne({ googleId: id }).lean().catch(() => null);
        if (dbUser) {
          userData = {
            _id: dbUser._id,
            id: dbUser._id,
            googleId: dbUser.googleId,
            email: dbUser.email,
            displayName: dbUser.displayName,
            photo: dbUser.photo,
            isPro: isProActive(dbUser),
            proSource: dbUser.proSource,
            proExpiresAt: dbUser.proExpiresAt,
            stripeCustomerId: dbUser.stripeCustomerId,
            aiCredits: dbUser.aiCredits
          };
        }
      }
      done(null, userData);
    } catch (err) {
      console.error('deserializeUser error:', err.message);
      done(null, { id, googleId: id });
    }
  });
}

// ──────────────────────────────────────────────
// 3. Locations data (safe loading)
// ──────────────────────────────────────────────
let LOCATIONS = [];
const DEFAULT_LOCATION_ID = 'jerusalem';
try {
  const LOCATIONS_DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'locations.json'), 'utf-8'));
  LOCATIONS = LOCATIONS_DATA.locations || [];
  console.log(`✅ Loaded ${LOCATIONS.length} locations from data file`);
} catch (locErr) {
  console.error('⚠️ Failed to load locations.json:', locErr.message);
  console.error('⚠️ Using empty locations array. Location features may be limited.');
  LOCATIONS = [];
}

/**
 * Resolve a location for scheduling: the preset (working hours etc.) for
 * `locationId`, with the time zone replaced by the user's own when it is a
 * valid IANA zone. Users outside the four preset cities get Jerusalem's
 * working hours in their own time zone.
 */
function resolveLocation(locationId, timeZone) {
  const base = LOCATIONS.find(loc => loc.id === locationId)
    || LOCATIONS.find(loc => loc.id === DEFAULT_LOCATION_ID)
    || { id: DEFAULT_LOCATION_ID, timezone: 'Asia/Jerusalem', defaultDayStart: '06:00', defaultDayEnd: '23:00' };
  return { ...base, timezone: isValidTimeZone(timeZone) ? timeZone : base.timezone };
}

// The requesting user's time zone for the duration of a request, so helpers
// like getTodayDayName() use the user's "today" without threading it through.
const { AsyncLocalStorage } = require('async_hooks');
const requestTimeZone = new AsyncLocalStorage();
function getCurrentRequestTimeZone() {
  return requestTimeZone.getStore() || 'Asia/Jerusalem';
}
// A location preset resolved with the requesting user's time zone (when the app sent one).
function resolveUserLocation(locationId) {
  return resolveLocation(locationId || DEFAULT_LOCATION_ID, requestTimeZone.getStore());
}

// ──────────────────────────────────────────────
// 4. Persistent schedule storage per user (file-backed for anonymous, MongoDB for logged-in)
// ──────────────────────────────────────────────
let userSchedules = loadSchedules();

function saveSchedulesNow() {
  saveSchedules(userSchedules);
}

function getDefaultSchedule() {
  return {
    Sunday: [],
    Monday: [],
    Tuesday: [],
    Wednesday: [],
    Thursday: [],
    Friday: [],
    Saturday: [],
    Today: []
  };
}

/**
 * Extract the authenticated user's database _id from the request.
 * Priority: JWT Bearer token → Passport session.
 * NEVER falls back to 'anonymous' — returns null if not authenticated.
 * This is the CRITICAL gate for multi-tenant data isolation.
 */
function getAuthenticatedUserId(req) {
  // 1. JWT Bearer token auth (email/password / Google OAuth JWT)
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      if (decoded && decoded.id) return decoded.id;
    } catch (err) {
      // Invalid token — return null, caller must handle 401
    }
  }
  // 2. Session-based auth (passport / Google OAuth)
  if (req.isAuthenticated && req.isAuthenticated()) {
    const fullUser = req.session?.passport?.user;
    const id = fullUser?._id || fullUser?.id;
    if (id) return id;
  }
  return null;
}

// Legacy wrapper — for non-authenticated users, returns a per-browser guest
// ID instead of the fixed literal 'anonymous'. Used ONLY for endpoints that
// support anonymous/guest usage.
// CRITICAL: every unauthenticated request used to collapse onto the same
// 'anonymous' key, so any two guests (e.g. two people whose session/JWT
// didn't attach — a known iOS Safari cookie-drop case) read and wrote the
// exact same shared schedule. The guest ID below is stored in that browser's
// own session, so guests never see each other's data.
function getUserId(req) {
  const authed = getAuthenticatedUserId(req);
  if (authed) return authed;
  if (req.session) {
    if (!req.session.guestId) {
      req.session.guestId = `guest_${crypto.randomBytes(16).toString('hex')}`;
    }
    return req.session.guestId;
  }
  // req.session should always be present (the session middleware is mounted
  // globally ahead of every route), but if it's ever missing, fall back to a
  // fresh random id rather than the old shared literal 'anonymous' — a
  // static shared key here would reintroduce the exact cross-guest
  // collision this function exists to prevent, even though it won't persist
  // across requests without a session to store it in.
  return `guest_${crypto.randomBytes(16).toString('hex')}`;
}

// ── Semantic Router (fast vs smart track classification)
const { classifyRequest } = require('./services/semanticRouter');
const businessHoursCommand = require('./services/businessHoursCommand');
const mutualAvailabilityHelpers = require('./services/mutualAvailability');

// ── Expected Expense suggestion detector (wedding, trip, etc.) ──
const { detectExpenseSuggestion } = require('./services/expenseSuggestion');
const { prepareParsedEvent, sanitizeConfirmedEvents } = require('./services/parsedEvents');
const { placeUntimedEvents } = require('./services/autoPlace');
// A retry of a preview the phone never received is answered from here, free.
const parsePreviewCache = require('./services/previewCache').createPreviewCache();
// The AI's proposal when the user leaves the app before approving it:
// saved by the server after a few seconds, with a push (services/backgroundParse).
const backgroundParse = require('./services/backgroundParse').createBackgroundSaver({
  commit: (userId, events, ctx) => requestTimeZone.run(ctx.timeZone || 'Asia/Jerusalem', () => {
    const schedule = JSON.parse(JSON.stringify(getUserSchedule(userId)));
    parsePreviewCache.clearUser(userId);
    return commitParsedEvents(ctx.req, userId, schedule, events, {
      text: ctx.text, todayName: getTodayDayName(), locationId: ctx.location || DEFAULT_LOCATION_ID,
      datesFromText: ctx.edited !== true
    });
  }),
  // Never on Shabbat or Jewish holidays (the save itself still happens).
  notify: (userId, payload) => {
    try {
      if (require('./routes/reminderRoutes').isShabbatAt(new Date(), 'Asia/Jerusalem')) return { sent: 0 };
    } catch (e) { /* fall through: the guard must not block the notice for other reasons */ }
    return notifyUser(userId, { ...payload, url: '/' });
  }
});

// ── Public Goals & Challenges Routes ──
const goalRoutes = require('./routes/goalRoutes');
const routineRoutes = require('./routes/routineRoutes');
const reminderRoutes = require('./routes/reminderRoutes');
const { createReminders } = reminderRoutes;
const { reminderSpecsFromEvents } = require('./services/reminderSchedule');
const { isSinglePingText } = require('./services/reminderNag');
const { applyTaskIntent, taskPingEvents, scheduleHasTask } = require('./services/taskPings');
const { applyRelativeTime } = require('./services/relativeTime');
const { createDispatcher } = require('./services/reminderDispatcher');

// Expose schedule helper functions for goal routes to auto-add challenge events to user schedules
app.set('getUserSchedule', getUserSchedule);
app.set('saveSchedulesNow', saveSchedulesNow);
app.set('saveScheduleToMongo', saveScheduleToMongo);
app.set('syncTodayWithCurrentDay', syncTodayWithCurrentDay);

// Expose booking-adjacent helpers for provider routes to reuse the same
// Google Calendar sync / conflict-check / auth logic as /api/booking/:id/confirm
// (functions are hoisted, so this is safe even though some are defined later in the file).
app.set('getAuthenticatedUserId', getAuthenticatedUserId);
app.set('timeToMinutes', timeToMinutes);
app.set('getDefaultSchedule', getDefaultSchedule);
app.set('getTodayDayName', getTodayDayName);
app.set('syncEventToGoogleCalendar', syncEventToGoogleCalendar);
app.set('DEFAULT_LOCATION_ID', DEFAULT_LOCATION_ID);

// ── Token Usage Tracker (Pay-As-You-Go billing)
const { calculateCost, formatCostBreakdown } = require('./services/tokenTracker');
const { startModelPriceRefresh } = require('./services/modelPricing');
const { refillOwnerCredits, isOwnerAccount } = require('./services/ownerCredits');
const { isProActive, lemonEventEffect, applyEntitlement } = require('./services/subscriptions');

// ──────────────────────────────────────────────
// AI Credit System (Pay As You Go / PAYG)
// ──────────────────────────────────────────────

/**
 * Check if the user has AI credits remaining.
 * AI actions require a logged-in account: guests ('anonymous') are refused
 * with 401, since a frontend-only limit is bypassed by calling the API directly.
 * @returns {Promise<{allowed: boolean, credits: number|null, status?: number, error?: string}>}
 */
async function checkAICredits(userId) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return {
      allowed: false,
      credits: null,
      status: 401,
      requiresLogin: true,
      error: 'יש להתחבר לחשבון כדי להשתמש בפעולות AI.'
    };
  }
  try {
    const user = await User.findById(userId);
    if (!user) return { allowed: false, credits: null, status: 401, error: 'User account not found.' };
    const credits = await refillOwnerCredits(User, user);
    if (credits === undefined || credits === null || credits > 0) {
      return { allowed: true, credits };
    }
    return {
      allowed: false,
      status: 402,
      credits: 0,
      // Neutral on purpose: the iOS/Android apps show this text and must not point to a purchase.
      error: 'נגמרו לך הקרדיטים לפעולות AI.'
    };
  } catch (err) {
    console.error('Failed to check AI credits:', err.message);
    return { allowed: false, credits: null, status: 503, error: 'לא ניתן לאמת את יתרת הקרדיטים כרגע. אנא נסה שוב.' };
  }
}

/**
 * Deduct AI credits from the user based on token usage from OpenRouter.
 * Calculates cost from token usage, applies markup, and deducts credits.
 * Also logs the deduction to the user's aiCreditsLedger.
 * 
 * @param {string} userId - The user's MongoDB _id.
 * @param {Object} usage - The usage object from OpenRouter response ({ prompt_tokens, completion_tokens, total_tokens }).
 * @param {string} [modelName] - The model name (e.g., 'claude-haiku-5-5').
 * @param {string} [action] - The action that triggered the deduction (e.g., 'parse-schedule', 'quick-add', 'reschedule').
 * @param {string} [requestText] - What the user asked. Stored ONLY for owner accounts
 *   (OWNER_EMAILS), so the owner can see what his own requests cost. Other users'
 *   request text is never stored in the ledger.
 * @returns {Promise<{remainingCredits: number|null, costInfo: Object|null}>}
 */
async function deductAICredit(userId, usage = null, modelName = 'claude-haiku-5-5', action = 'ai-call', requestText = null) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return { remainingCredits: null, costInfo: null };
  }

  if (!usage || typeof usage !== 'object') {
    // No usage means the AI call itself failed (e.g. OpenRouter/DeepSeek overloaded
    // with 429) and a local fallback answered. We never complete an unbilled
    // request, so tell the client the AI is busy and the request can be retried.
    console.warn(`[PAYG] No AI usage for ${action}: AI unavailable, refusing unbilled request.`);
    const error = new Error('ה-AI עמוס כרגע. הטקסט שלך נשמר, נסה שוב בעוד כמה שניות.');
    error.status = 503;
    error.retryable = true;
    throw error;
  }

  // Calculate cost from token usage
  const costInfo = calculateCost(usage, modelName);

  // Log the token usage and cost
  console.log(`[PAYG] User ${userId} | Action: ${action}`);
  console.log(formatCostBreakdown(costInfo));

  // Owner-only extras: the request text and OpenRouter's real cost for that call.
  let ownerExtras = {};
  if (typeof requestText === 'string' && requestText.trim()) {
    try {
      const owner = await User.findById(userId).select('email googleId').lean();
      if (isOwnerAccount(owner)) ownerExtras.requestText = requestText.trim().slice(0, 1000);
    } catch (err) {
      console.warn('[PAYG] Owner check failed:', err.message);
    }
  }
  if (Number.isFinite(usage.cost)) ownerExtras.providerCostUSD = usage.cost;

  const ledgerEntry = (charged) => ({
    timestamp: new Date().toISOString(),
    action,
    promptTokens: costInfo.promptTokens,
    completionTokens: costInfo.completionTokens,
    totalTokens: costInfo.totalTokens,
    costCredits: charged,
    rawCostUSD: costInfo.rawCostUSD,
    costUSD: costInfo.costUSD,
    modelName: costInfo.modelName,
    markupMultiplier: costInfo.markupMultiplier,
    pricingSource: costInfo.pricingSource,
    ...(charged < costInfo.costCredits ? { fullCostCredits: costInfo.costCredits } : {}),
    ...ownerExtras
  });

  try {
    let updated = await User.findOneAndUpdate(
      { _id: userId, aiCredits: { $gte: costInfo.costCredits } },
      {
        $inc: { aiCredits: -costInfo.costCredits },
        $push: { aiCreditsLedger: { $each: [ledgerEntry(costInfo.costCredits)], $position: 0 } } // newest first
      },
      { new: true }
    );
    // The AI call already happened and was paid for. If the balance is smaller than
    // its price, take what is left (down to 0) and still deliver the answer, rather
    // than throwing away a request we paid for. The next request is then refused
    // by checkAICredits. At most one request's price (~₪0.05) is ever written off.
    for (let attempt = 0; !updated && attempt < 3; attempt++) {
      const current = await User.findById(userId).select('aiCredits').lean();
      if (!current) break;
      const balance = Number(current.aiCredits);
      if (!Number.isFinite(balance) || balance <= 0) break;
      if (balance >= costInfo.costCredits) {
        // A concurrent top-up landed; retry the full charge.
        updated = await User.findOneAndUpdate(
          { _id: userId, aiCredits: { $gte: costInfo.costCredits } },
          {
            $inc: { aiCredits: -costInfo.costCredits },
            $push: { aiCreditsLedger: { $each: [ledgerEntry(costInfo.costCredits)], $position: 0 } }
          },
          { new: true }
        );
      } else {
        updated = await User.findOneAndUpdate(
          { _id: userId, aiCredits: current.aiCredits },
          {
            $set: { aiCredits: 0 },
            $push: { aiCreditsLedger: { $each: [ledgerEntry(balance)], $position: 0 } }
          },
          { new: true }
        );
      }
    }
    if (!updated) {
      const existing = await User.exists({ _id: userId });
      const error = new Error(existing ? 'Insufficient AI credits.' : 'User account not found.');
      error.status = existing ? 402 : 401;
      throw error;
    }
    // Fractional $inc leaves floating-point noise (14.999999999999998); store and return 2 decimals.
    // Conditioned on the value just read, so a concurrent deduction is never overwritten.
    let remaining = updated.aiCredits;
    const rounded = Math.round(remaining * 100) / 100;
    if (rounded !== remaining) {
      await User.updateOne({ _id: userId, aiCredits: remaining }, { $set: { aiCredits: rounded } });
      remaining = rounded;
    }
    console.log(`[PAYG] Credits deducted: ${costInfo.costCredits} | Remaining: ${remaining}`);
    return { remainingCredits: remaining, costInfo };
  } catch (err) {
    console.error('Failed to deduct AI credit:', err.message);
    throw err;
  }
}

function getUserSchedule(userId) {
  if (!userSchedules.has(userId)) {
    userSchedules.set(userId, getDefaultSchedule());
    saveSchedulesNow();
  }
  return userSchedules.get(userId);
}

// ──────────────────────────────────────────────
// Helper: Save schedule to MongoDB for logged-in users
// ──────────────────────────────────────────────
// Edits, moves and deletions also reach the Google Calendar and Outlook copies
// of the events (services/googleEventSync.js, services/outlookService.js). Pass { syncGoogle: false } where the
// save must not touch Google (clearing the schedule, storing new Google ids).
async function saveScheduleToMongo(userId, schedule, { syncGoogle = true } = {}) {
  if (!mongoose.Types.ObjectId.isValid(userId)) return;
  let previous = null;
  if (syncGoogle) {
    try {
      previous = await User.findById(userId).select('schedule googleAccessToken microsoftAccessToken microsoftRefreshToken').lean();
      if (previous && previous.schedule) {
        carryOverIds(previous.schedule, schedule, 'googleEventId');
        carryOverIds(previous.schedule, schedule, 'outlookEventId');
      }
    } catch (err) {
      console.error('[GCal sync] could not read the previous schedule:', err.message);
      previous = null;
    }
  }
  const result = await User.updateOne({ _id: userId }, { $set: { schedule }, $inc: { scheduleRevision: 1 } });
  if (!result.matchedCount) throw new Error('Could not save schedule: user not found.');
  if (previous && previous.schedule) {
    const after = JSON.parse(JSON.stringify(schedule));
    const timeZone = getCurrentRequestTimeZone();
    if (previous.googleAccessToken) googleEventSync.syncScheduleChange(userId, previous.schedule, after, { timeZone });
    if (outlookService.hasOutlook(previous)) outlookService.syncScheduleChangeToOutlook(userId, previous.schedule, after, { timeZone });
  }
}

// ──────────────────────────────────────────────
// Shabbat Service (accurate astronomical calculation)
// ──────────────────────────────────────────────
const googleEventSync = require('./services/googleEventSync');
const outlookService = require('./services/outlookService');
const { carryOverIds } = require('./services/scheduleSyncDiff');
const shabbatService = require('./services/shabbatService');

/**
 * Check if an event's startDate falls within Shabbat.
 * Parses a date string or Date object.
 * @param {string|Date} startDate - The start date/time of the event.
 * @returns {{ isBlocked: boolean, message: string }}
 */
function checkShabbatBlock(startDate) {
  const date = startDate instanceof Date ? startDate : new Date(startDate);
  if (isNaN(date.getTime())) return { isBlocked: false, message: '' };

  if (shabbatService.isShabbatTime(date).isShabbat) {
    return {
      isBlocked: true,
      message: 'האפליקציה אינה קובעת פגישות במהלך השבת. נשמח לתאם מועד לפני כניסת השבת או במוצאי השבת.'
    };
  }

  return { isBlocked: false, message: '' };
}

/**
 * Day-based Shabbat guard: checks if the event day name is Saturday (שבת).
 * This is a hard guard that works regardless of time-based checks.
 * @param {string} day - The day name (e.g., "Saturday", "שבת")
 * @returns {boolean} - True if the day is Shabbat/Saturday.
 */
function isShabbat(day) {
  return shabbatService.isShabbatDay(day);
}

/** Where the requesting user is, for Shabbat times (time zone → city coordinates). */
function currentShabbatLocation() {
  return buildLocation({ timeZone: getCurrentRequestTimeZone() });
}

/**
 * Time-aware Shabbat guard for a new event: Saturday is blocked until motzei
 * Shabbat (havdalah at the user's location), so "מוצ״ש 21:00" is allowed.
 * A Saturday event with no start time is still blocked.
 * @param {string} day - Weekday name ("Saturday", "שבת", ...)
 * @param {string} [startTime] - "HH:MM AM/PM" or "HH:MM"
 * @param {string} [date] - YYYY-MM-DD when the event has a specific date
 */
function isShabbatEvent(day, startTime, date) {
  const iso = isoDateOnly(date);
  if (!isShabbat(day) && !(iso && shabbatService.isShabbatDay(dayNameOfIso(iso)))) return false;
  return shabbatService.isShabbatSlot({
    date: iso || undefined,
    dayName: 'Saturday',
    startMin: timeToMinutes(startTime),
    location: currentShabbatLocation()
  });
}

function isoDateOnly(value) {
  const iso = value instanceof Date ? '' : String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : '';
}

function dayNameOfIso(iso) {
  if (!isoDateOnly(iso)) return '';
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(`${isoDateOnly(iso)}T12:00:00Z`).getUTCDay()];
}

/** Hebrew message for a blocked Saturday event, naming when motzei Shabbat starts. */
function shabbatBlockedMessage(date) {
  const clock = shabbatService.motzashStartClock(isoDateOnly(date) || undefined, currentShabbatLocation());
  return `שבת שלום 🕯️ המערכת אינה מאפשרת קביעת פעילויות בשבת. אפשר לקבוע במוצאי שבת, מ-${clock}.`;
}

// ──────────────────────────────────────────────
// 4. Event expansion helpers
// ──────────────────────────────────────────────

/**
 * Get the cutoff date for recurring event expansion.
 * Events beyond this date (30 days from today) are excluded.
 * @returns {Date} The cutoff date (30 days from now, at 23:59:59)
 */
function getRecurrenceCutoffDate() {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() + 30);
  cutoff.setHours(23, 59, 59, 999);
  return cutoff;
}

/**
 * Check if a given date (year, month, day) is within the recurrence cutoff (30 days from today).
 * @param {number} year
 * @param {number} month (0-based)
 * @param {number} day
 * @returns {boolean}
 */
function isWithinRecurrenceLimit(year, month, day) {
  const cutoff = getRecurrenceCutoffDate();
  const eventDate = new Date(year, month, day, 0, 0, 0, 0);
  return eventDate <= cutoff;
}

/**
 * Expand a recurring event into actual dates within a given month/year.
 * recurrence can be: "once", "daily", "weekly", "monthly", "yearly", "forever"
 * CRITICAL: All recurring events are STRICTLY limited to the next 30 days from today.
 */
function expandEventForMonth(event, year, month) {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const results = [];
  const dayMap = {
    Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3,
    Thursday: 4, Friday: 5, Saturday: 6
  };
  const targetDayOfWeek = dayMap[event.day];
  if (targetDayOfWeek === undefined) return results;

  // Parse targetDate as LOCAL date string (YYYY-MM-DD) to avoid UTC/timezone off-by-one bugs.
  // If targetDate is a Date object or ISO string, extract the local date components.
  let targetLocalDateStr = null;
  if (event.targetDate) {
    const d = event.targetDate instanceof Date ? event.targetDate : new Date(event.targetDate);
    if (!isNaN(d.getTime())) {
      // Use local timezone methods to get year/month/day — this is CRITICAL for timezone correctness.
      targetLocalDateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const date = new Date(year, month, d);
    const dow = date.getDay();

    if (dow !== targetDayOfWeek) continue;

    let include = false;

    switch (event.recurrence || 'weekly') {
      case 'once': {
        if (targetLocalDateStr) {
          const thisDateStr = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
          if (thisDateStr === targetLocalDateStr) {
            include = true;
          }
        } else {
          const today = new Date();
          const currentDayOfWeek = today.getDay();
          let daysUntilTarget = targetDayOfWeek - currentDayOfWeek;
          if (daysUntilTarget < 0) daysUntilTarget += 7;
          const nextDate = new Date(today);
          nextDate.setDate(today.getDate() + daysUntilTarget);
          const nextDateStr = `${nextDate.getFullYear()}-${String(nextDate.getMonth()+1).padStart(2,'0')}-${String(nextDate.getDate()).padStart(2,'0')}`;
          const thisDateStr = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
          if (thisDateStr === nextDateStr) {
            include = true;
          }
        }
        break;
      }
      case 'daily':
        include = true;
        break;
      case 'weekly':
        include = true;
        break;
      case 'monthly':
        if (d <= 7) {
          include = true;
        }
        break;
      case 'yearly':
        // Yearly events: only show in the SAME month as the event's createdMonth.
        if (event.createdMonth !== undefined && event.createdMonth === month) {
          include = true;
        } else if (event.createdMonth === undefined && month === new Date().getMonth()) {
          include = true;
        }
        break;
      case 'forever':
        include = true;
        break;
      default:
        include = true;
    }

    // CRITICAL: Apply 30-day recurrence limit — skip events beyond the cutoff date
    if (include && !isWithinRecurrenceLimit(year, month, d)) {
      include = false;
    }

    // Skipped just this once ("not this week").
    if (include && Array.isArray(event.skipDates) && event.skipDates.includes(`${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`)) {
      include = false;
    }

    if (include) {
      results.push({
        ...event,
        date: `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`,
        dayOfMonth: d,
        dayOfWeek: dow
      });
    }
  }

  return results;
}

/**
 * Expand a daily recurring event into ALL dates within a given month/year.
 * CRITICAL: All recurring events are STRICTLY limited to the next 30 days from today.
 */
function expandDailyEventForMonth(event, year, month) {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const results = [];

  for (let d = 1; d <= daysInMonth; d++) {
    // CRITICAL: Apply 30-day recurrence limit — skip events beyond the cutoff date
    if (!isWithinRecurrenceLimit(year, month, d)) continue;
    if (Array.isArray(event.skipDates) && event.skipDates.includes(`${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`)) continue;

    results.push({
      ...event,
      date: `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`,
      dayOfMonth: d,
      dayOfWeek: new Date(year, month, d).getDay()
    });
  }

  return results;
}

function getDailyEventKey(event) {
  return `${event.title}|${event.startTime}|${event.endTime}|${event.recurrence}`;
}

function expandEventsForYear(schedule, year) {
  const allEvents = [];
  const expandedDailyKeys = new Set();

  for (let month = 0; month < 12; month++) {
    for (const dayKey of Object.keys(schedule)) {
      if (dayKey === 'Today') continue;
      const dayEvents = schedule[dayKey] || [];
      for (const event of dayEvents) {
        let expanded;
        if (event.recurrence === 'daily') {
          const dailyKey = getDailyEventKey(event);
          if (expandedDailyKeys.has(dailyKey)) continue;
          expandedDailyKeys.add(dailyKey);
          expanded = expandDailyEventForMonth(event, year, month);
        } else {
          expanded = expandEventForMonth(event, year, month);
        }
        allEvents.push(...expanded);
      }
    }
  }
  return allEvents;
}

// ──────────────────────────────────────────────
// 5. AI & Parsing helpers
// ──────────────────────────────────────────────
// AI functions are now imported from ./services/aiService.js
// This includes: parseWithGemini, rescheduleWithGemini, cleanTitle

// ──────────────────────────────────────────────
// 9. AI Reschedule Engine
// ──────────────────────────────────────────────
// rescheduleWithGemini is now imported from ./services/aiService.js

// ──────────────────────────────────────────────
// 9b. Deterministic Schedule Helpers
// ──────────────────────────────────────────────

function timeToMinutes(timeStr) {
  if (!timeStr) return null;
  // Try to parse HH:MM AM/PM format first
  const ampmMatch = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (ampmMatch) {
    let hours = parseInt(ampmMatch[1], 10);
    const minutes = parseInt(ampmMatch[2], 10);
    if (hours < 1 || hours > 12 || minutes > 59) return null;
    const meridiem = ampmMatch[3].toUpperCase();
    if (meridiem === 'PM' && hours !== 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;
    return hours * 60 + minutes;
  }
  // Fallback to 24-hour format (e.g., "14:30" or "18:00")
  const h24Match = timeStr.match(/(\d{1,2}):(\d{2})/);
  if (h24Match) {
    let hours = parseInt(h24Match[1], 10);
    const minutes = parseInt(h24Match[2], 10);
    if (hours > 23 || minutes > 59) return null;
    // If hours are 0-7 with no AM/PM marker, treat as PM (per CalendAI rules)
    // But if the string is purely numeric (24h format), trust it as-is
    return hours * 60 + minutes;
  }
  return null;
}

function minutesToTime(totalMinutes) {
  // Normalize to 0-1439 range for midnight-crossing events (e.g., 23:30 + 1h = 24:30 → 00:30)
  const normalized = totalMinutes % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const displayH = h > 12 ? h - 12 : (h === 0 ? 12 : h);
  return `${String(displayH).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
}

// "Now" in the requesting user's time zone (see requestTimeZone below). The
// server itself runs in UTC, so Date#getHours/getDay would be wrong for users.
function getUserNowParts(timeZone = getCurrentRequestTimeZone()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  const get = type => parts.find(p => p.type === type)?.value;
  const dayIndex = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[get('weekday')];
  return { dayIndex: dayIndex ?? new Date().getDay(), minutes: (parseInt(get('hour'), 10) || 0) * 60 + (parseInt(get('minute'), 10) || 0) };
}

function getCurrentMinutes() {
  return getUserNowParts().minutes;
}

function findGapsInSchedule(schedule) {
  const todayName = getTodayDayName();
  const todayEvents = schedule[todayName] || [];
  
  if (todayEvents.length < 2) return [];
  
  const sorted = [...todayEvents]
    .map((e, idx) => ({ ...e, originalIndex: idx }))
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  
  const gaps = [];
  const currentMin = getCurrentMinutes();
  
  for (let i = 0; i < sorted.length - 1; i++) {
    const current = sorted[i];
    const next = sorted[i + 1];
    const currentEnd = timeToMinutes(current.endTime);
    const nextStart = timeToMinutes(next.startTime);
    
    if (currentEnd === null || nextStart === null) continue;
    
    if (currentEnd < currentMin) continue;
    
    const gapMinutes = nextStart - currentEnd;
    
    if (gapMinutes >= 15) {
      gaps.push({
        gapMinutes,
        startTime: current.endTime,
        endTime: next.startTime,
        beforeEvent: current.title,
        afterEvent: next.title
      });
    }
  }
  
  return gaps;
}

function shiftScheduleForward(schedule, delayMinutes) {
  const todayName = getTodayDayName();
  const newSchedule = JSON.parse(JSON.stringify(schedule));
  const todayEvents = newSchedule[todayName] || [];
  
  if (todayEvents.length === 0) {
    return { newSchedule, summary: 'אין אירועים להיום להזיז.' };
  }
  
  const currentMin = getCurrentMinutes();
  
  const sorted = todayEvents
    .map((e, idx) => ({ ...e, originalIndex: idx }))
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  
  let shiftStartIndex = -1;
  for (let i = 0; i < sorted.length; i++) {
    const eventEnd = timeToMinutes(sorted[i].endTime);
    if (eventEnd !== null && eventEnd > currentMin) {
      shiftStartIndex = i;
      break;
    }
  }
  
  if (shiftStartIndex === -1) {
    return { newSchedule, summary: 'כל האירועים להיום כבר עברו.' };
  }
  
  let accumulatedDelay = delayMinutes;
  for (let i = shiftStartIndex; i < sorted.length; i++) {
    const event = sorted[i];
    const oldStart = timeToMinutes(event.startTime);
    const oldEnd = timeToMinutes(event.endTime);
    if (oldStart === null || oldEnd === null) continue;
    
    const newStart = oldStart + accumulatedDelay;
    const newEnd = oldEnd + accumulatedDelay;
    
    event.startTime = minutesToTime(newStart);
    event.endTime = minutesToTime(newEnd);
  }
  
  newSchedule[todayName] = sorted.sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  
  syncTodayWithCurrentDay(newSchedule);
  
  const delayDisplay = delayMinutes >= 60 
    ? `${Math.floor(delayMinutes / 60)} שעה ו${delayMinutes % 60} דקות` 
    : `${delayMinutes} דקות`;
  
  return {
    newSchedule,
    summary: `הזזתי את כל האירועים להיום קדימה ב${delayDisplay}.`
  };
}

function mergeGaps(schedule) {
  const todayName = getTodayDayName();
  const newSchedule = JSON.parse(JSON.stringify(schedule));
  const todayEvents = newSchedule[todayName] || [];
  
  if (todayEvents.length < 2) {
    return { newSchedule, gaps: [], summary: 'אין מספיק אירועים למיזוג הפסקות.' };
  }
  
  const currentMin = getCurrentMinutes();
  const gaps = findGapsInSchedule(schedule);
  
  if (gaps.length === 0) {
    return { newSchedule, gaps: [], summary: 'לא נמצאו הפסקות למיזוג בין האירועים.' };
  }
  
  const sorted = todayEvents
    .map((e, idx) => ({ ...e, originalIndex: idx }))
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  
  let totalMerged = 0;
  for (const gap of gaps) {
    const gapStart = timeToMinutes(gap.startTime);
    if (gapStart === null || gapStart < currentMin) continue;
    
    for (let i = 0; i < sorted.length; i++) {
      const eventStart = timeToMinutes(sorted[i].startTime);
      if (eventStart !== null && eventStart >= gapStart + gap.gapMinutes) {
        for (let j = i; j < sorted.length; j++) {
          const oldStart = timeToMinutes(sorted[j].startTime);
          const oldEnd = timeToMinutes(sorted[j].endTime);
          if (oldStart === null || oldEnd === null) continue;
          sorted[j].startTime = minutesToTime(oldStart - gap.gapMinutes);
          sorted[j].endTime = minutesToTime(oldEnd - gap.gapMinutes);
        }
        totalMerged += gap.gapMinutes;
        break;
      }
    }
  }
  
  if (totalMerged === 0) {
    return { newSchedule, gaps, summary: 'לא ניתן למזג הפסקות כרגע.' };
  }
  
  newSchedule[todayName] = sorted.sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  
  syncTodayWithCurrentDay(newSchedule);
  
  return {
    newSchedule,
    gaps: gaps.filter(g => timeToMinutes(g.startTime) >= currentMin),
    summary: `מיזגתי ${gaps.length} הפסקות וחיסכתי ${totalMerged} דקות! האירועים צמודים יותר עכשיו.`,
    totalMergedMinutes: totalMerged
  };
}


// ──────────────────────────────────────────────
// 6. Auth routes
// ──────────────────────────────────────────────

const configuredOAuthScopes = process.env.OAUTH_SCOPES?.split(',').map(scope => scope.trim()).filter(Boolean);
const OAUTH_SCOPES = configuredOAuthScopes?.length
  ? configuredOAuthScopes
  // calendar.freebusy is required for the freebusy.query API used by mutual
  // scheduling — calendar.events alone (read/write events) does not grant it.
  : ['profile', 'email', 'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.freebusy'];

app.get('/api/auth/google',
  (req, res, next) => {
    if (!GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID === 'your_google_client_id_here') {
      return res.status(400).json({ error: 'Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env' });
    }
    const lang = req.query.lang || 'he';
    const hls = { en: 'en', he: 'he' };
    const hl = hls[lang] || 'he';
    // Pass the language preference to Google's OAuth screen via the `hl` parameter
    // by directly constructing the authorization URL with custom parameters.
    // Passport's authenticate does not natively support `hl`,
    // so we redirect manually to include the hl parameter.
    passport.authenticate('google', {
      scope: OAUTH_SCOPES,
      accessType: 'offline',
      prompt: 'consent',
      ...(oauthReturn.stateFor(req.query, req.get('referer')) ? { state: oauthReturn.stateFor(req.query, req.get('referer')) } : {}),
      // @ts-ignore - Passport supports custom params via this property
      customParams: { hl }
    })(req, res, next);
  }
);

app.get('/api/auth/google/callback',
  (req, res, next) => {
    const rawUrl = oauthReturnBase(req);
    passport.authenticate('google', {
      session: false,
      failureRedirect: `${rawUrl}/?error=auth_failed`,
      failWithError: true
    }, async (err, user, info) => {
      if (err) {
        console.error('=== GOOGLE CALLBACK AUTH ERROR ===');
        console.error('Error name:', err.name);
        console.error('Error message:', err.message);
        console.error('Stack trace:', err.stack);
        console.error('Info:', JSON.stringify(info || {}));
        console.error('==================================');
        return res.redirect(`${rawUrl}/?error=auth_failed`);
      }
      if (!user) {
        console.error('=== GOOGLE CALLBACK: NO USER ===');
        console.error('Info:', JSON.stringify(info || {}));
        console.error('==================================');
        return res.redirect(`${rawUrl}/?error=auth_failed`);
      }

      try {
        const code = await createOAuthHandoff(user._id || user.id);
        await createPwaPollHandoff(req.query.state, user._id || user.id);
        res.redirect(`${rawUrl}/?oauth_code=${encodeURIComponent(code)}&login=success`);
      } catch (jwtErr) {
        console.error('=== GOOGLE CALLBACK: JWT CREATION FAILED ===');
        console.error('Error:', jwtErr.message);
        console.error('Stack:', jwtErr.stack);
        console.error('JWT_SECRET available:', !!process.env.JWT_SECRET);
        console.error('user object:', JSON.stringify({ _id: user._id, id: user.id, displayName: user.displayName }));
        console.error('============================================');
        const errorRedirectUrl = `${rawUrl}/?error=${encodeURIComponent(jwtErr.message)}`;
        console.log("Redirecting to (error):", errorRedirectUrl);
        res.redirect(errorRedirectUrl);
      }
    })(req, res, next);
  }
);

// ──────────────────────────────────────────────
// Microsoft OAuth Routes (Outlook Calendar)
// ──────────────────────────────────────────────

const MICROSOFT_CLIENT_ID = process.env.MICROSOFT_CLIENT_ID?.trim();
const MICROSOFT_CLIENT_SECRET = process.env.MICROSOFT_CLIENT_SECRET?.trim();
const MICROSOFT_CALLBACK_URL = process.env.MICROSOFT_CALLBACK_URL?.trim() || `${BACKEND_URL}/api/auth/microsoft/callback`;

/**
 * GET /api/auth/microsoft
 * Redirects the user to Microsoft's OAuth2 consent page.
 * Scopes: openid, profile, email, offline_access, Calendars.ReadWrite
 */
app.get('/api/auth/microsoft', (req, res) => {
  if (!MICROSOFT_CLIENT_ID || MICROSOFT_CLIENT_ID === 'your_microsoft_client_id_here') {
    return res.status(400).json({ error: 'Microsoft OAuth is not configured. Set MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET in .env' });
  }

  const redirectUri = MICROSOFT_CALLBACK_URL;
  const scopes = [
    'openid',
    'profile',
    'email',
    'offline_access',
    'Calendars.ReadWrite'
  ].join(' ');

  const authorizeUrl = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize` +
    `?client_id=${encodeURIComponent(MICROSOFT_CLIENT_ID)}` +
    `&response_type=code` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${encodeURIComponent(scopes)}` +
    `&response_mode=query` +
    (oauthReturn.stateFor(req.query, req.get('referer')) ? `&state=${encodeURIComponent(oauthReturn.stateFor(req.query, req.get('referer')))}` : '');

  res.redirect(authorizeUrl);
});

// ── Connect an Outlook calendar to an account that signs in another way ──
// (e.g. with Google). The signed-in user asks for a link; Microsoft sends the
// person back to the same callback with state "l.<...>", and the tokens are
// stored on that account instead of signing anyone in.
const OUTLOOK_LINK_PREFIX = 'l.';

function outlookLinkState({ nonce, origin, native }) {
  return OUTLOOK_LINK_PREFIX + Buffer.from(JSON.stringify({ n: nonce, o: origin || undefined, x: native ? 1 : undefined })).toString('base64url');
}

function readOutlookLinkState(state) {
  if (typeof state !== 'string' || !state.startsWith(OUTLOOK_LINK_PREFIX)) return null;
  try {
    const data = JSON.parse(Buffer.from(state.slice(OUTLOOK_LINK_PREFIX.length), 'base64url').toString('utf8'));
    return data && typeof data.n === 'string' ? data : null;
  } catch (e) {
    return null;
  }
}

function outlookLinkReturn(link, status) {
  if (link && link.x) return `${NATIVE_APP_AUTH_URL}?outlook=${status}`;
  const origin = link && typeof link.o === 'string' && oauthReturn.allowedOrigins.includes(link.o) ? link.o : FRONTEND_URL.replace(/\/+$/, '');
  return `${origin}/?outlook=${status}`;
}

/**
 * POST /api/calendar/outlook/connect { returnTo, platform } → { url }
 * The Microsoft consent page that connects the signed-in user's Outlook calendar.
 */
app.post('/api/calendar/outlook/connect', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return res.status(401).json({ error: 'Sign in first.' });
  if (!MICROSOFT_CLIENT_ID || !MICROSOFT_CLIENT_SECRET || MICROSOFT_CLIENT_ID === 'your_microsoft_client_id_here') {
    return res.status(503).json({ error: 'outlook_not_configured' });
  }
  try {
    const nonce = crypto.randomBytes(24).toString('base64url');
    const codeHash = `mslink:${crypto.createHash('sha256').update(nonce).digest('hex')}`;
    await OAuthHandoff.create({ codeHash, userId, expiresAt: new Date(Date.now() + 15 * 60_000) });
    let origin = null;
    try { origin = new URL(String(req.body?.returnTo || '')).origin; } catch (e) { origin = null; }
    const state = outlookLinkState({ nonce, origin, native: req.body?.platform === 'native' });
    const url = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'
      + `?client_id=${encodeURIComponent(MICROSOFT_CLIENT_ID)}`
      + '&response_type=code'
      + `&redirect_uri=${encodeURIComponent(MICROSOFT_CALLBACK_URL)}`
      + `&scope=${encodeURIComponent(outlookService.OUTLOOK_SCOPES)}`
      + '&response_mode=query&prompt=select_account'
      + `&state=${encodeURIComponent(state)}`;
    res.json({ url });
  } catch (error) {
    console.error('Outlook connect link failed:', error.message);
    res.status(503).json({ error: 'Could not start the Outlook connection.' });
  }
});

/** GET /api/calendar/outlook → { connected, email } */
app.get('/api/calendar/outlook', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return res.status(401).json({ error: 'Sign in first.' });
  const user = await User.findById(userId).select('microsoftAccessToken microsoftRefreshToken outlookCalendarEmail microsoftId email').lean().catch(() => null);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  res.json({
    connected: outlookService.hasOutlook(user),
    email: user.outlookCalendarEmail || (user.microsoftId ? user.email : null) || null,
    available: Boolean(MICROSOFT_CLIENT_ID && MICROSOFT_CLIENT_SECRET)
  });
});

/** DELETE /api/calendar/outlook: stop syncing (the events already in Outlook stay). */
app.delete('/api/calendar/outlook', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return res.status(401).json({ error: 'Sign in first.' });
  await User.updateOne({ _id: userId }, { $unset: { microsoftAccessToken: 1, microsoftRefreshToken: 1, microsoftTokenExpiresAt: 1, outlookCalendarEmail: 1 } });
  res.json({ ok: true });
});

async function finishOutlookLink(req, res, link) {
  const { code, error } = req.query;
  if (error || !code) return res.redirect(outlookLinkReturn(link, 'failed'));
  try {
    const codeHash = `mslink:${crypto.createHash('sha256').update(link.n).digest('hex')}`;
    const handoff = await OAuthHandoff.findOneAndDelete({ codeHash, expiresAt: { $gt: new Date() } });
    if (!handoff) return res.redirect(outlookLinkReturn(link, 'expired'));
    const tokenResponse = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: MICROSOFT_CLIENT_ID,
        client_secret: MICROSOFT_CLIENT_SECRET,
        code,
        redirect_uri: MICROSOFT_CALLBACK_URL,
        grant_type: 'authorization_code'
      })
    });
    if (!tokenResponse.ok) {
      console.error('Outlook link token exchange failed:', await tokenResponse.text());
      return res.redirect(outlookLinkReturn(link, 'failed'));
    }
    const tokens = await tokenResponse.json();
    let email = '';
    try {
      const me = await fetch('https://graph.microsoft.com/v1.0/me', { headers: { Authorization: `Bearer ${tokens.access_token}` } });
      if (me.ok) {
        const profile = await me.json();
        email = profile.mail || profile.userPrincipalName || '';
      }
    } catch (e) { /* the address is only shown in settings */ }
    const set = {
      microsoftAccessToken: tokens.access_token,
      microsoftTokenExpiresAt: new Date(Date.now() + (Number(tokens.expires_in) || 3600) * 1000),
      outlookCalendarEmail: email
    };
    if (tokens.refresh_token) set.microsoftRefreshToken = tokens.refresh_token;
    await User.updateOne({ _id: handoff.userId }, { $set: set });
    console.log(`[Outlook] calendar connected for user ${handoff.userId}`);
    return res.redirect(outlookLinkReturn(link, 'connected'));
  } catch (err) {
    console.error('Outlook link callback error:', err);
    return res.redirect(outlookLinkReturn(link, 'failed'));
  }
}

/**
 * GET /api/auth/microsoft/callback
 * Handles the OAuth2 callback from Microsoft.
 * Exchanges the authorization code for tokens, finds/creates the user,
 * and redirects to the frontend with a JWT token.
 */
app.get('/api/auth/microsoft/callback', async (req, res) => {
  const outlookLink = readOutlookLinkState(req.query.state);
  if (outlookLink) return finishOutlookLink(req, res, outlookLink);
  const { code, error } = req.query;
  const returnBase = oauthReturnBase(req);

  if (error) {
    console.error('Microsoft OAuth error:', error);
    return res.redirect(`${returnBase}/?error=microsoft_auth_failed`);
  }

  if (!code) {
    return res.redirect(`${returnBase}/?error=microsoft_no_code`);
  }

  try {
    // Exchange authorization code for tokens
    const tokenResponse = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: MICROSOFT_CLIENT_ID,
        client_secret: MICROSOFT_CLIENT_SECRET,
        code,
        redirect_uri: MICROSOFT_CALLBACK_URL,
        grant_type: 'authorization_code'
      })
    });

    if (!tokenResponse.ok) {
      const tokenError = await tokenResponse.text();
      console.error('Microsoft token exchange failed:', tokenError);
      return res.redirect(`${returnBase}/?error=microsoft_token_exchange_failed`);
    }

    const tokens = await tokenResponse.json();
    const accessToken = tokens.access_token;
    const refreshToken = tokens.refresh_token;

    // Fetch user profile from Microsoft Graph API
    const profileResponse = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (!profileResponse.ok) {
      const profileError = await profileResponse.text();
      console.error('Microsoft profile fetch failed:', profileError);
      return res.redirect(`${returnBase}/?error=microsoft_profile_failed`);
    }

    const profile = await profileResponse.json();
    const microsoftId = profile.id;
    const email = profile.mail || profile.userPrincipalName || '';
    const displayName = profile.displayName || '';

    // Find or create user in MongoDB
    // Accounts are matched by Microsoft's stable id only. The email from Graph
    // (mail / userPrincipalName) can be set by any tenant admin without
    // verification, so linking by email would let a stranger log in to an
    // existing account that owns that address.
    let user = await User.findOne({ microsoftId });
    if (!user) {
      if (!email || await User.exists({ email: email.toLowerCase() })) {
        console.warn('Microsoft login refused: email missing or already registered to another account');
        return res.redirect(`${FRONTEND_URL}/?error=microsoft_email_in_use`);
      }
      user = await User.create({
        microsoftId,
        displayName,
        email: email.toLowerCase(),
        photo: ''
      });
    }

    // Save Microsoft tokens
    if (accessToken) {
      user.microsoftAccessToken = accessToken;
    }
    if (refreshToken) {
      user.microsoftRefreshToken = refreshToken;
    }
    if (tokens.expires_in) user.microsoftTokenExpiresAt = new Date(Date.now() + Number(tokens.expires_in) * 1000);
    await user.save();

    const codeValue = await createOAuthHandoff(user._id || user.id);
    await createPwaPollHandoff(req.query.state, user._id || user.id);
    res.redirect(`${returnBase}/?oauth_code=${encodeURIComponent(codeValue)}&login=success`);
  } catch (err) {
    console.error('Microsoft OAuth callback error:', err);
    res.redirect(`${returnBase}/?error=microsoft_auth_failed`);
  }
});

// The home-screen web app collects a login that finished in iOS's in-app browser.
// 204 = not there (yet); the app keeps asking for a few minutes.
app.post('/api/auth/oauth-poll', async (req, res) => {
  const secret = String(req.body?.secret || '');
  try {
    if (!/^[a-f0-9]{64}$/.test(secret)) return res.status(400).json({ error: 'Invalid secret.' });
    const pollHash = crypto.createHash('sha256').update(secret).digest('hex');
    const handoff = await OAuthHandoff.findOneAndDelete({ codeHash: `poll:${pollHash}`, expiresAt: { $gt: new Date() } });
    if (!handoff) return res.status(204).end();
    const token = jwt.sign({ id: handoff.userId.toString() }, JWT_SECRET, { expiresIn: '30d' });
    return res.json({ token });
  } catch (error) {
    console.error('Home-screen login pickup failed:', error.message);
    return res.status(503).json({ error: 'Could not complete sign-in.' });
  }
});

app.post('/api/auth/oauth-exchange', async (req, res) => {
  const code = String(req.body?.code || '');
  try {
    if (!code || code.length > 128) return res.status(401).json({ error: 'OAuth code is invalid or expired.' });
    const codeHash = crypto.createHash('sha256').update(code).digest('hex');
    const handoff = await OAuthHandoff.findOneAndDelete({ codeHash, expiresAt: { $gt: new Date() } });
    if (!handoff) return res.status(401).json({ error: 'OAuth code is invalid or expired.' });
    const token = jwt.sign({ id: handoff.userId.toString() }, JWT_SECRET, { expiresIn: '30d' });
    return res.json({ token });
  } catch (error) {
    console.error('OAuth code exchange failed:', error.message);
    return res.status(503).json({ error: 'Could not complete OAuth sign-in.' });
  }
});

app.get('/api/auth/me', async (req, res) => {
  // Prevent caching of auth state - forces browser to always check with server
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  // Support both session-based auth (passport) and JWT token auth (Authorization: Bearer)
  const authHeader = req.headers.authorization;
  let userId = null;
  let renewedToken = null;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    // JWT token-based authentication
    const token = authHeader.split(' ')[1];
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      userId = decoded.id;
      // Sliding expiry: a token older than a day is swapped for a fresh 30-day one,
      // so anyone who opens the app at least once a month stays signed in.
      if (userId && decoded.iat && Date.now() / 1000 - decoded.iat > 24 * 60 * 60) {
        renewedToken = jwt.sign({ id: String(userId) }, JWT_SECRET, { expiresIn: '30d' });
      }
    } catch (err) {
      // Return 401 Unauthorized for invalid/expired tokens so the frontend
      // can distinguish between "no user" and "invalid token" and clear storage accordingly.
      return res.status(401).json({ user: null, error: 'Invalid or expired token' });
    }
  } else if (req.isAuthenticated && req.isAuthenticated()) {
    // Session-based authentication (passport)
    const sessionUser = req.session.passport?.user;
    userId = sessionUser?._id || sessionUser?.id || sessionUser?.googleId;
  }

  if (!userId) {
    return res.json({ user: null });
  }

  // Fetch fresh user data from MongoDB
  let freshUser = null;
  try {
    let dbUser = null;
    if (mongoose.Types.ObjectId.isValid(userId)) {
      dbUser = await User.findById(userId).catch(() => null);
    }
    if (!dbUser) {
      dbUser = await User.findOne({ googleId: userId }).catch(() => null);
    }
    if (dbUser) {
      try {
        dbUser.aiCredits = await refillOwnerCredits(User, dbUser);
      } catch (refillErr) {
        console.error('Failed to refill owner credits:', refillErr.message);
      }
      freshUser = {
        _id: dbUser._id,
        id: dbUser._id,
        googleId: dbUser.googleId,
        email: dbUser.email,
        displayName: dbUser.displayName,
        photo: dbUser.photo,
        isPro: isProActive(dbUser),
        proSource: dbUser.proSource,
        proExpiresAt: dbUser.proExpiresAt,
        lemonCustomerPortalUrl: dbUser.lemonCustomerPortalUrl,
        customerPortalUrl: dbUser.proSource === 'paddle' ? require('./services/paddle').paddleManageLink() : (dbUser.lemonCustomerPortalUrl || null),
        stripeCustomerId: dbUser.stripeCustomerId,
        aiCredits: dbUser.aiCredits,
        createdAt: dbUser.createdAt,
        // Meeting links can add a Google Meet only through the host's own Google Calendar.
        hasGoogleCalendar: !!dbUser.googleAccessToken,
        // The app asks once to tick "I agree to the Terms" when these differ.
        termsVersion: dbUser.termsVersion || null,
        termsAcceptedAt: dbUser.termsAcceptedAt || null,
        currentTermsVersion: TERMS_VERSION,
        hasOutlookCalendar: outlookService.hasOutlook(dbUser),
        outlookCalendarEmail: dbUser.outlookCalendarEmail || (dbUser.microsoftId ? dbUser.email : null) || null
      };
    }
  } catch (err) {
    console.error('Failed to fetch fresh user data:', err.message);
  }

  res.json(freshUser && renewedToken ? { user: freshUser, token: renewedToken } : { user: freshUser });
});

app.post('/api/auth/logout', (req, res) => {
  req.logout(err => {
    if (err) return res.status(500).json({ error: 'Logout failed' });
    req.session.destroy(err => {
      if (err) return res.status(500).json({ error: 'Session destruction failed' });
      res.clearCookie('connect.sid').json({ ok: true });
    });
  });
});

// ── Email/Password Auth Endpoints ──

/**
 * POST /api/auth/register
 * Register a new user with email and password.
 */
app.post('/api/auth/register', registerLimiter, authLimiter, async (req, res) => {
  try {
    const { email, password, name, acceptTerms } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    // Current apps always send acceptTerms (true only after the tick). Older app builds
    // already in the stores send nothing and have no checkbox: let them register, but
    // record no acceptance, so the "I agree" screen asks once they update.
    if (acceptTerms !== undefined && acceptTerms !== true) {
      return res.status(400).json({ error: 'Please confirm that you have read and agree to the Terms of Service.', code: 'terms_required' });
    }
    const termsAccepted = acceptTerms === true;
    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    // Hash password and create user
    const hashedPassword = await bcrypt.hash(password, 12);
    const user = await User.create({
      email: email.toLowerCase(),
      password: hashedPassword,
      displayName: name || email.split('@')[0],
      // The email is unchecked, so the free gift is the smaller one.
      aiCredits: pricing.signupPointsEmail,
      ...(termsAccepted ? { termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION } : {})
    });

    // Generate JWT token
    const token = jwt.sign(
      {
        id: user._id.toString(),
        email: user.email,
        displayName: user.displayName
      },
      JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.status(201).json({
      ok: true,
      token,
      user: {
        id: user._id,
        email: user.email,
        displayName: user.displayName,
        aiCredits: user.aiCredits,
        termsVersion: user.termsVersion,
        termsAcceptedAt: user.termsAcceptedAt,
        currentTermsVersion: TERMS_VERSION
      }
    });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Registration failed.' });
  }
});

/**
 * POST /api/auth/login
 * Login with email and password.
 */
app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    // Find user by email
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    // Check if user has a password (might be Google-only account)
    if (!user.password) {
      return res.status(401).json({ error: user.appleId && !user.googleId ? 'This account uses Sign in with Apple.' : 'This account uses Google login. Please sign in with Google.' });
    }

    // Verify password
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    // Generate JWT token
    const token = jwt.sign(
      {
        id: user._id.toString(),
        email: user.email,
        displayName: user.displayName
      },
      JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({
      ok: true,
      token,
      user: {
        id: user._id,
        email: user.email,
        displayName: user.displayName,
        aiCredits: user.aiCredits
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed.' });
  }
});

/**
 * POST /api/auth/apple
 * Sign in with Apple from the iOS app. Body: { identityToken, givenName?, familyName? }.
 * Apple sends the name only on the very first sign-in, so the app passes it along.
 */
app.post('/api/auth/apple', authLimiter, async (req, res) => {
  let payload;
  try {
    payload = await verifyAppleIdentityToken(req.body?.identityToken);
  } catch (err) {
    console.warn('Apple sign-in token rejected:', err.message);
    return res.status(401).json({ error: 'Apple sign-in failed. Please try again.', code: 'apple_token_invalid' });
  }
  try {
    const appleId = payload.sub;
    const email = String(payload.email || '').toLowerCase();
    const nameParts = [req.body?.givenName, req.body?.familyName]
      .map((s) => (typeof s === 'string' ? s.trim().slice(0, 60) : ''))
      .filter(Boolean);
    const fullName = nameParts.join(' ');

    let user = await User.findOne({ appleId });
    if (!user) {
      if (!email) {
        return res.status(400).json({ error: 'Apple did not share an email address.', code: 'apple_no_email' });
      }
      const existing = await User.findOne({ email });
      if (existing) {
        // Same rules as Google: only link when Apple has verified the address,
        // and never hand a Microsoft-created account (unverified email) to it.
        if (!isAppleEmailVerified(payload) || (existing.microsoftId && !existing.googleId)) {
          return res.status(409).json({ error: 'This email is already registered. Sign in the way you signed up.', code: 'apple_email_in_use' });
        }
        existing.appleId = appleId;
        if (existing.password) {
          console.warn(`Apple login cleared the unverified password on account ${existing._id}`);
          existing.password = undefined;
        }
        if (!existing.displayName && fullName) existing.displayName = fullName;
        await existing.save();
        user = existing;
      } else {
        user = await User.create({
          appleId,
          email,
          displayName: fullName || email.split('@')[0],
          photo: ''
        });
      }
    }

    const token = jwt.sign(
      { id: user._id.toString(), email: user.email, displayName: user.displayName },
      JWT_SECRET,
      { expiresIn: '30d' }
    );
    res.json({
      ok: true,
      token,
      user: {
        id: user._id,
        email: user.email,
        displayName: user.displayName,
        aiCredits: user.aiCredits,
        isPro: isProActive(user)
      }
    });
  } catch (err) {
    console.error('Apple sign-in error:', err);
    res.status(500).json({ error: 'Apple sign-in failed.' });
  }
});

// ── JWT Token Endpoints (persistent auth across server restarts) ──

/**
 * POST /api/auth/token
 * Exchange the current session for a JWT token.
 * The frontend stores this token in localStorage and sends it as
 * Authorization: Bearer <token> for subsequent requests.
 */
app.post('/api/auth/token', (req, res) => {
  if (!req.isAuthenticated || !req.isAuthenticated()) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  const sessionUser = req.session?.passport?.user;
  if (!sessionUser) {
    return res.status(401).json({ error: 'No user in session' });
  }
  const token = jwt.sign(
    {
      id: sessionUser.id || sessionUser.googleId,
      googleId: sessionUser.googleId,
      displayName: sessionUser.displayName,
      email: sessionUser.email,
      photo: sessionUser.photo
    },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
  res.json({ token, user: sessionUser });
});

/**
 * GET /api/auth/verify
 * Verify a JWT token from the Authorization header.
 * Returns the user data if valid, or 401 if invalid/expired.
 */
app.get('/api/auth/verify', (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    res.json({ user: decoded });
  } catch (err) {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
});

// ──────────────────────────────────────────────
// 7. Booking invitation endpoint
// ──────────────────────────────────────────────

app.post('/api/booking/send-invitation', async (req, res) => {
  try {
    const { recipient, bookingId, shareLink, day, slots, duration } = req.body;
    if (!recipient || !bookingId || !day || !slots || !duration) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const invitationsDir = path.join(DATA_DIR, 'invitations');
    if (!fs.existsSync(invitationsDir)) {
      fs.mkdirSync(invitationsDir, { recursive: true });
    }

    const invitation = {
      id: bookingId,
      recipient,
      shareLink,
      day,
      slots,
      duration,
      createdAt: new Date().toISOString(),
      status: 'pending'
    };

    const inviteFile = path.join(invitationsDir, `${bookingId}.json`);
    fs.writeFileSync(inviteFile, JSON.stringify(invitation, null, 2));

    res.json({ ok: true, message: 'Invitation sent successfully' });
  } catch (err) {
    console.error('Send invitation error:', err);
    res.status(500).json({ error: 'Failed to send invitation' });
  }
});

// ──────────────────────────────────────────────
// 8. Slot availability check endpoint
// ──────────────────────────────────────────────

app.post('/api/schedule/check-slot', (req, res) => {
  try {
    const { day, startTime, endTime } = req.body;
    if (!day || !startTime || !endTime) {
      return res.status(400).json({ available: false, error: 'Missing required fields: day, startTime, endTime' });
    }

    const userId = getUserId(req);
    const schedule = JSON.parse(JSON.stringify(getUserSchedule(userId)));
    const dayEvents = schedule[day] || [];

    const newStart = timeToMinutes(startTime);
    const newEnd = timeToMinutes(endTime);
    if (newStart === null || newEnd === null || newEnd <= newStart) {
      return res.status(400).json({ available: false, error: 'Invalid time range. Use valid HH:MM or HH:MM AM/PM times.' });
    }

    for (const event of dayEvents) {
      const exStart = parseToMinutes(event.startTime);
      const exEnd = parseToMinutes(event.endTime);
      if (exStart === null || exEnd === null) continue;
      if (newStart < exEnd && newEnd > exStart) {
        return res.json({ available: false, conflictingEvent: event });
      }
    }

    return res.json({ available: true });
  } catch (err) {
    console.error('Check slot error:', err);
    return res.status(500).json({ available: false, error: 'Internal server error' });
  }
});

// ──────────────────────────────────────────────
// 8. Conflict detection helper
// ──────────────────────────────────────────────

function parseTimeToMinutes(timeStr) {
  if (!timeStr) return null;
  const match = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!match) return null;
  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const meridiem = match[3].toUpperCase();
  if (meridiem === 'PM' && hours !== 12) hours += 12;
  if (meridiem === 'AM' && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

function parseTimeToMinutes24(timeStr) {
  if (!timeStr) return null;
  const parts = timeStr.split(':');
  if (parts.length < 2) return null;
  const hours = parseInt(parts[0], 10);
  const minutes = parseInt(parts[1], 10);
  if (isNaN(hours) || isNaN(minutes)) return null;
  return hours * 60 + minutes;
}

function detectConflicts(newEvent, existingEvents, options = {}) {
  const newStart = timeToMinutes(newEvent.startTime);
  const newEnd = timeToMinutes(newEvent.endTime);
  
  const dayStart = options.dayStart ? parseTimeToMinutes24(options.dayStart) : 6 * 60;
  const dayEnd = options.dayEnd ? parseTimeToMinutes24(options.dayEnd) : 23 * 60;
  if (newStart === null || newEnd === null) return { hasConflict: false, conflicts: [], suggestions: [] };
  // A reminder (zero length) pings the user and takes no calendar time.
  if (newStart === newEnd || isZeroDurationEvent(newEvent)) return { hasConflict: false, conflicts: [], suggestions: [] };

  // FUTURE-ONLY SUGGESTIONS (CRITICAL): For events scheduled TODAY, never suggest
  // free hours that start in the past — only suggest windows from the current time onward.
  const todayName = getTodayDayName();
  const isToday = options.day === todayName || options.day === 'Today';
  const currentMin = getCurrentMinutes();

  const conflicts = [];
  for (const existing of existingEvents) {
    const exStart = timeToMinutes(existing.startTime);
    const exEnd = timeToMinutes(existing.endTime);
    if (exStart === null || exEnd === null) continue;

    if (newStart < exEnd && newEnd > exStart) {
      conflicts.push({
        title: existing.title,
        startTime: existing.startTime,
        endTime: existing.endTime
      });
    }
  }

  const suggestions = [];
  if (conflicts.length > 0) {
    const busySlots = existingEvents
      .map(e => ({
        start: timeToMinutes(e.startTime),
        end: timeToMinutes(e.endTime)
      }))
      .filter(s => s.start !== null && s.end !== null)
      // For today, ignore busy slots that have completely passed
      .filter(s => !isToday || s.end > currentMin)
      .sort((a, b) => a.start - b.start);

    const duration = newEnd - newStart;

    // ── Find the closest free slot BEFORE the requested time ──
    let beforeSlot = null;
    let cursor = isToday ? Math.max(dayStart, currentMin) : dayStart;
    for (const slot of busySlots) {
      if (slot.start >= newStart) break; // Stop once we pass the requested time
      if (cursor + duration <= slot.start) {
        beforeSlot = cursor;
      }
      cursor = Math.max(cursor, slot.end);
    }
    // Also check before the first busy slot
    if (busySlots.length > 0 && busySlots[0].start >= newStart) {
      // The requested time is before the first busy slot
      // Check if there's room before the first busy slot
      if (cursor + duration <= busySlots[0].start && cursor < newStart) {
        beforeSlot = cursor;
      }
    }
    // Check if there's room from cursor to the requested time
    if (beforeSlot === null && cursor + duration <= newStart && cursor < newStart) {
      beforeSlot = cursor;
    }

    if (beforeSlot !== null) {
      const hours = Math.floor(beforeSlot / 60);
      const mins = beforeSlot % 60;
      const endHours = Math.floor((beforeSlot + duration) / 60);
      const endMins = (beforeSlot + duration) % 60;
      const ampm = hours >= 12 ? 'PM' : 'AM';
      const endAmpm = endHours >= 12 ? 'PM' : 'AM';
      const displayH = hours > 12 ? hours - 12 : (hours === 0 ? 12 : hours);
      const displayEndH = endHours > 12 ? endHours - 12 : (endHours === 0 ? 12 : endHours);
      suggestions.push({
        startTime: `${String(displayH).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${ampm}`,
        endTime: `${String(displayEndH).padStart(2, '0')}:${String(endMins).padStart(2, '0')} ${endAmpm}`,
        label: 'לפני'
      });
    }

    // ── Find the closest free slot AFTER the requested time ──
    let afterSlot = null;
    cursor = isToday ? Math.max(dayStart, currentMin) : dayStart;
    for (const slot of busySlots) {
      if (cursor + duration <= slot.start && cursor >= newEnd) {
        afterSlot = cursor;
        break;
      }
      cursor = Math.max(cursor, slot.end);
    }
    if (afterSlot === null && cursor + duration <= dayEnd && cursor >= newEnd && (!isToday || cursor >= currentMin)) {
      afterSlot = cursor;
    }

    if (afterSlot !== null) {
      const hours = Math.floor(afterSlot / 60);
      const mins = afterSlot % 60;
      const endHours = Math.floor((afterSlot + duration) / 60);
      const endMins = (afterSlot + duration) % 60;
      const ampm = hours >= 12 ? 'PM' : 'AM';
      const endAmpm = endHours >= 12 ? 'PM' : 'AM';
      const displayH = hours > 12 ? hours - 12 : (hours === 0 ? 12 : hours);
      const displayEndH = endHours > 12 ? endHours - 12 : (endHours === 0 ? 12 : endHours);
      suggestions.push({
        startTime: `${String(displayH).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${ampm}`,
        endTime: `${String(displayEndH).padStart(2, '0')}:${String(endMins).padStart(2, '0')} ${endAmpm}`,
        label: 'אחרי'
      });
    }
  }

  return {
    hasConflict: conflicts.length > 0,
    conflicts,
    suggestions
  };
}

// ──────────────────────────────────────────────
// 8. Schedule routes
// ──────────────────────────────────────────────

function getTodayDayName() {
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return dayNames[getUserNowParts().dayIndex];
}

/** Today's date (YYYY-MM-DD) in the requesting user's time zone. */
function getTodayIso() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: getCurrentRequestTimeZone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/**
 * The events a new event can clash with: only those that really take time on
 * the date it lands on (a one-off from another week, a monthly/yearly event
 * on another date or a zero-length reminder does not), plus daily events.
 */
function conflictCandidatesFor(schedule, event, todayIso) {
  const date = occurrenceDateOf(event, todayIso);
  if (date) return getScheduleEventsForDate(schedule, date, todayIso);
  return (schedule[event.day] || []).filter(e => !isZeroDurationEvent(e));
}

/**
 * Busy slots for the AI prompt: what really takes time on each of the next
 * 7 days, labelled with the weekday and date.
 */
function buildUpcomingBusySlots(schedule, todayIso = getTodayIso()) {
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const start = new Date(`${todayIso}T00:00:00Z`);
  const slots = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    for (const ev of getScheduleEventsForDate(schedule, iso, todayIso)) {
      if (!ev.startTime || !ev.endTime) continue;
      slots.push({ day: `${dayNames[d.getUTCDay()]} ${iso}`, startTime: ev.startTime, endTime: ev.endTime, title: ev.title || '' });
    }
  }
  return slots;
}

function syncTodayWithCurrentDay(schedule) {
  const todayName = getTodayDayName();
  schedule['Today'] = [...(schedule[todayName] || [])];
  return schedule;
}

// ──────────────────────────────────────────────
// 8b. Find Free Slots
// ──────────────────────────────────────────────

/**
 * The part of a day that can be offered at all, before any event is looked at:
 * the location's usual day (or the whole 24 hours with fullDay), Shabbat and
 * the Friday cutoff, and for today nothing earlier than now.
 */
function slotWindowForDay(dayName, locationId, dateISO = null, { fullDay = false } = {}) {
  const locData = resolveUserLocation(locationId);
  let dayStart = fullDay ? 0 : (locData ? parseTimeToMinutes24(locData.defaultDayStart) : 6 * 60);
  let dayEnd = fullDay ? 1440 : (locData ? parseTimeToMinutes24(locData.defaultDayEnd) : 23 * 60);
  if (dayStart === null || dayEnd === null) return null;

  // Shabbat: Saturday opens at motzei Shabbat (havdalah at the user's
  // location); Friday closes at the usual 16:00 cutoff.
  const slotDayName = dateISO ? dayNameOfIso(dateISO) : (dayName === 'Today' ? getTodayDayName() : dayName);
  if (shabbatService.isShabbatDay(slotDayName)) {
    dayStart = Math.max(dayStart, shabbatService.motzashStartMinutes(dateISO || undefined, currentShabbatLocation()));
  } else if (slotDayName === 'Friday') {
    dayEnd = Math.min(dayEnd, shabbatService.FRIDAY_SHABBAT_CUTOFF_MIN);
  }
  if (dayEnd <= dayStart) return null;
  
  // FUTURE-ONLY SLOTS (CRITICAL): For today, never offer free windows in the past —
  // only suggest slots from the current time onward.
  const todayName = getTodayDayName();
  const timeZone = locData?.timezone || 'Asia/Jerusalem';
  const nowParts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const part = type => nowParts.find(item => item.type === type).value;
  const localTodayISO = `${part('year')}-${part('month')}-${part('day')}`;
  const isToday = dateISO ? dateISO === localTodayISO : dayName === todayName || dayName === 'Today';
  const currentMin = dateISO ? Number(part('hour')) * 60 + Number(part('minute')) : getCurrentMinutes();
  return { dayStart, dayEnd, isToday, currentMin, openFrom: isToday ? Math.max(dayStart, currentMin) : dayStart };
}

function findFreeSlotsForDay(schedule, dayName, locationId, dayEventsOverride = null, dateISO = null, options = {}) {
  const dayEvents = dayEventsOverride || schedule[dayName] || [];
  const window = slotWindowForDay(dayName, locationId, dateISO, options);
  if (!window) return [];

  // Minute-precise: an event at 17:15 frees the time from 17:15, never
  // rounded to 17:00 or 18:00 (see services/freeGaps.js and its tests).
  const busy = dayEvents
    // Reminders are stored with endTime === startTime; the midnight-crossing
    // rule would otherwise turn them into a 24h block.
    .filter(e => !isZeroDurationEvent(e))
    .map(e => ({ start: timeToMinutes(e.startTime), end: timeToMinutes(e.endTime) }))
    .filter(s => s.start !== null && s.end !== null);

  return computeFreeGaps(busy, { openFrom: window.openFrom, dayEnd: window.dayEnd }).map(gap => ({
    startTime: minutesToTime(gap.start),
    endTime: minutesToTime(gap.end),
    // "12:00 AM" can't say end-of-day; the minutes can (1440).
    startMinutes: gap.start,
    endMinutes: gap.end,
    durationMinutes: gap.end - gap.start
  }));
}

app.get('/api/schedule/free-slots', async (req, res) => {
  try {
    const userId = getUserId(req);
    const schedule = JSON.parse(JSON.stringify(getUserSchedule(userId)));
    
    const day = req.query.day || getTodayDayName();
    const durationMinutes = parseInt(req.query.duration) || 30;
    const locationId = req.query.location || DEFAULT_LOCATION_ID;
    
    const dateISO = req.query.date;
    const actualDay = dateISO ? ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(`${dateISO}T00:00:00Z`).getUTCDay()] : day === 'Today' ? getTodayDayName() : day;
    const freeSlotsTimeZone = resolveUserLocation(locationId)?.timezone || 'Asia/Jerusalem';
    const todayISO = new Intl.DateTimeFormat('en-CA', { timeZone: freeSlotsTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const dayEvents = dateISO
      ? getScheduleEventsForDate(schedule, dateISO, todayISO)
      : (schedule[actualDay] || []).filter(event => !isZeroDurationEvent(event));
    // fullDay=1 (the meeting wizard) offers the whole 24 hours, not only the
    // location's usual 06:00-23:00 day.
    const fullDay = req.query.fullDay === '1' || req.query.fullDay === 'true';
    if (dateISO && fullDay) {
      // Last night's event that runs past midnight (e.g. sleep 23:00-07:00)
      // still takes the early hours of this date.
      const prevDate = new Date(Date.parse(`${dateISO}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
      for (const event of getScheduleEventsForDate(schedule, prevDate, todayISO)) {
        const s = timeToMinutes(event.startTime);
        const e = timeToMinutes(event.endTime);
        if (s !== null && e !== null && e < s && e > 0) dayEvents.push({ ...event, startTime: '00:00', endTime: event.endTime });
      }
    }
    let googleCalendarConnected = false;
    if (dateISO && mongoose.Types.ObjectId.isValid(userId)) {
      try {
        const user = await User.findById(userId);
        if (user?.googleAccessToken) {
          const location = resolveUserLocation(locationId);
          const timeZone = location?.timezone || 'Asia/Jerusalem';
          const zonedMidnight = isoDate => {
            const [year, month, datePart] = isoDate.split('-').map(Number);
            const target = Date.UTC(year, month - 1, datePart);
            let guess = target;
            for (let i = 0; i < 3; i++) {
              const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess));
              const value = type => Number(parts.find(part => part.type === type).value);
              const observed = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second'));
              guess += target - observed;
            }
            return new Date(guess);
          };
          const [year, month, dayOfMonth] = dateISO.split('-').map(Number);
          const nextDate = new Date(Date.UTC(year, month - 1, dayOfMonth + 1)).toISOString().slice(0, 10);
          const start = zonedMidnight(dateISO);
          const end = zonedMidnight(nextDate);
          const oauth2Client = await createOAuth2ClientWithRefresh(user);
          const calendar = google.calendar({ version: 'v3', auth: oauth2Client });
          const result = await calendar.events.list({ calendarId: 'primary', timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 2500, timeZone });
          const toClock = value => {
            const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(value));
            return `${parts.find(p => p.type === 'hour').value}:${parts.find(p => p.type === 'minute').value}`;
          };
          for (const event of result.data.items || []) {
            if (event.status === 'cancelled' || event.transparency === 'transparent' || !event.start || !event.end) continue;
            if (event.start.date && event.end.date) {
              if (event.start.date <= dateISO && event.end.date > dateISO) dayEvents.push({ startTime: '00:00', endTime: '23:59', title: event.summary || 'Google Calendar event', source: 'google' });
            } else if (event.start.dateTime && event.end.dateTime) {
              const eventStart = new Date(event.start.dateTime);
              const eventEnd = new Date(event.end.dateTime);
              const clippedStart = new Date(Math.max(eventStart.getTime(), start.getTime()));
              const clippedEnd = new Date(Math.min(eventEnd.getTime(), end.getTime()));
              if (clippedEnd > clippedStart) dayEvents.push({ startTime: toClock(clippedStart), endTime: toClock(clippedEnd), title: event.summary || 'Google Calendar event', source: 'google' });
            }
          }
          googleCalendarConnected = true;
        }
      } catch (calendarError) {
        console.error('[Google Calendar] Availability fetch failed:', calendarError.message);
        return res.status(502).json({ error: 'Could not check Google Calendar availability. Please try again.' });
      }
    }
    const allFreeSlots = findFreeSlotsForDay(schedule, actualDay, locationId, dayEvents, dateISO, { fullDay });
    // What can be offered at all (Shabbat, the Friday cutoff and, for today,
    // nothing in the past). A busy time inside it may still be offered on
    // purpose; anything outside it may not.
    const slotWindow = slotWindowForDay(actualDay, locationId, dateISO, { fullDay });
    
    const suitableSlots = allFreeSlots.filter(slot => slot.durationMinutes >= durationMinutes);

    // What fills the day, so the meeting wizard can say why a time is taken
    // (e.g. a Google Calendar event the CalendAI day view doesn't show).
    const busy = dayEvents
      .filter(event => !isZeroDurationEvent(event))
      .map(event => {
        const startMinutes = timeToMinutes(event.startTime);
        let endMinutes = timeToMinutes(event.endTime);
        if (startMinutes === null || endMinutes === null) return null;
        if (endMinutes <= startMinutes) endMinutes += 1440;
        return { startMinutes, endMinutes, title: String(event.title || event.summary || ''), source: event.source === 'google' ? 'google' : 'calendai' };
      })
      .filter(Boolean);
    // Times a friend already marked on one of the host's open meeting links.
    if (dateISO && mongoose.Types.ObjectId.isValid(userId)) {
      for (const h of await loadHeldTimes(userId)) {
        if (h.date !== dateISO) continue;
        busy.push({ startMinutes: h.start, endMinutes: h.end, title: `${h.subject}${h.names.length ? ` · ${h.names.join(', ')}` : ''}`, source: 'held' });
      }
    }
    busy.sort((a, b) => a.startMinutes - b.startMinutes);

    res.json({
      busy,
      window: slotWindow ? { startMinutes: slotWindow.openFrom, endMinutes: slotWindow.dayEnd } : null,
      day: actualDay,
      date: dateISO || null,
      googleCalendarConnected,
      requestedDurationMinutes: durationMinutes,
      freeSlots: suitableSlots,
      totalFreeSlots: suitableSlots.length
    });
  } catch (error) {
    console.error('Failed to find free slots:', error);
    res.status(500).json({ error: 'Failed to find free slots.' });
  }
});

app.post('/api/schedule/add-to-free-slot', async (req, res) => {
  try {
    const { day, startTime, endTime, title, recurrence, location } = req.body;
    if (!day || !startTime || !endTime || !title) {
      return res.status(400).json({ error: 'day, startTime, endTime, and title are required.' });
    }
    
    const userId = getUserId(req);
    const schedule = getUserSchedule(userId);
    const todayName = getTodayDayName();
    const locationId = location || DEFAULT_LOCATION_ID;
    
    const actualDay = day === 'Today' ? todayName : day;
    
    // ── HARD SHABBAT GUARD: Saturday only from motzei Shabbat ──
    if (isShabbatEvent(actualDay, startTime, req.body.targetDate || req.body.date)) {
      return res.status(400).json({
        isBlocked: true,
        blockedMessage: shabbatBlockedMessage(req.body.targetDate || req.body.date)
      });
    }
    
    const newEvent = {
      title,
      day: actualDay,
      startTime,
      endTime,
      recurrence: recurrence || 'once',
      location: locationId
    };
    // A one-off without a date would come back every week.
    if (newEvent.recurrence === 'once') {
      const targetDate = nextDateForDay(actualDay, getTodayIso());
      if (targetDate) newEvent.targetDate = targetDate;
    }
    
    if (schedule[actualDay]) {
      schedule[actualDay].push(newEvent);
    } else {
      schedule['Today'].push(newEvent);
    }
    
    syncTodayWithCurrentDay(schedule);
    saveSchedulesNow();
    
    // Save to MongoDB for logged-in users
    if (mongoose.Types.ObjectId.isValid(userId)) {
      await saveScheduleToMongo(userId, schedule);
    }
    
    res.json({ ok: true, event: newEvent });
  } catch (error) {
    console.error('Failed to add event to free slot:', error);
    res.status(500).json({ error: 'Failed to add event.' });
  }
});

/**
 * After an event became a task, give it its ping; after a task became a plain
 * event, drop the ping (unless another task with the same title still needs it).
 */
async function syncTaskPing(userId, schedule, event, day) {
  const Reminder = require('./models/Reminder');
  const title = String(event.title || event.summary || '').trim();
  if (!title) return;
  if (event.isTask === true) {
    const existing = await Reminder.findOne({ userId, kind: 'task', title }).lean();
    if (existing) return;
    const timeZone = getCurrentRequestTimeZone();
    const { reminders: specs } = reminderSpecsFromEvents(
      taskPingEvents([{ ...event, title, summary: title, day }]),
      { timeZone, todayName: getTodayDayName() }
    );
    if (specs.length) await createReminders(userId, specs, { timeZone, source: 'manual', kind: 'task' });
  } else if (!scheduleHasTask(schedule, title)) {
    await Reminder.deleteMany({ userId, kind: 'task', title });
  }
}

app.put('/api/schedule/event', async (req, res) => {
  const { day, index, updates } = req.body;
  if (!day || index === undefined || !updates) {
    return res.status(400).json({ error: 'day, index, and updates are required.' });
  }
  
  try {
    const userId = getUserId(req);
    const schedule = getUserSchedule(userId);
    const actualDay = day === 'Today' ? getTodayDayName() : day;
    
    if (schedule[actualDay] && schedule[actualDay][index]) {
      const before = schedule[actualDay][index];
      const next = { ...before, ...updates };
      // Turning an event into a task (or back) from the long-press menu.
      const kindChanged = typeof updates.isTask === 'boolean' && Boolean(before.isTask) !== updates.isTask;
      if (updates.isTask === true) next.isReminder = false;
      if (updates.isTask === false) delete next.isTask;
      schedule[actualDay][index] = next;
      syncTodayWithCurrentDay(schedule);
      saveSchedulesNow();
      
      // Save to MongoDB for logged-in users
      if (mongoose.Types.ObjectId.isValid(userId)) {
        await saveScheduleToMongo(userId, schedule);
        if (kindChanged) {
          await syncTaskPing(userId, schedule, next, actualDay).catch(err =>
            console.error('Failed to sync task ping:', err.message));
        }
        // A task moved to a new time (drag in the day view, edit): its ping moves too.
        if (!kindChanged && next.isTask === true && (before.startTime !== next.startTime || before.title !== next.title)) {
          try {
            const Reminder = require('./models/Reminder');
            await Reminder.deleteMany({ userId, kind: 'task', title: String(before.title || before.summary || '').trim() });
            await syncTaskPing(userId, schedule, next, actualDay);
          } catch (err) {
            console.error('Failed to move task ping:', err.message);
          }
        }
      }
      
      res.json({ ok: true, event: schedule[actualDay][index] });
    } else {
      res.status(404).json({ error: 'Event not found.' });
    }
  } catch (error) {
    console.error('Failed to update event:', error);
    res.status(500).json({ error: 'Failed to update event.' });
  }
});

// ──────────────────────────────────────────────
// 8c. Original parse-schedule route (unchanged)
// ──────────────────────────────────────────────

// ──────────────────────────────────────────────
// Parse → preview → confirm helpers
// ──────────────────────────────────────────────

function locationDayOptions(locationId) {
  const locData = resolveUserLocation(locationId);
  return locData ? { dayStart: locData.defaultDayStart, dayEnd: locData.defaultDayEnd } : {};
}

/**
 * What /api/parse-schedule would save, without saving it: each event in its
 * stored shape plus the existing activities it overlaps. Shabbat events are
 * left out, as the save would drop them too.
 */
function buildParsePreview(parsedEvents, schedule, { remindersAsPings, sourceText, ...prepareOptions }) {
  const workingSchedule = JSON.parse(JSON.stringify(schedule));
  const locationOptions = locationDayOptions(prepareOptions.locationId);
  const todayIso = getTodayIso();
  const previewEvents = [];
  for (const event of parsedEvents) {
    const prepared = prepareParsedEvent(event, { ...prepareOptions, todayIso });
    if (isShabbatEvent(prepared.day, prepared.startTime, prepared.targetDate)) continue;
    // Reminders become pings, not calendar blocks, so they never clash.
    if (remindersAsPings && prepared.isReminder === true) {
      // "התראה" = one ping; "תזכורת" = repeats until "done". The card shows which.
      previewEvents.push({ ...prepared, nag: !isSinglePingText(sourceText), conflicts: [] });
      continue;
    }
    const candidates = conflictCandidatesFor(workingSchedule, prepared, todayIso);
    const { conflicts } = detectConflicts(prepared, candidates, { ...locationOptions, day: prepared.day });
    const dayEvents = workingSchedule[prepared.day] || [];
    dayEvents.push(prepared);
    workingSchedule[prepared.day] = dayEvents;
    previewEvents.push({ ...prepared, conflicts });
  }
  return previewEvents;
}

/**
 * Save parsed events for a user: reminders become Reminder pings, the rest go
 * into the schedule, then Google Calendar sync, undo history and expense
 * suggestions. Returns the /api/parse-schedule response body (minus credits).
 */
async function commitParsedEvents(req, userId, schedule, parsedEvents, { text, todayName, recurrence, locationId, eventType, duration, replyMessage, datesFromText = true }) {
  // ── REMINDERS: "remind me every day at 8 to take a pill" becomes a Reminder
  // that pings the user (see routes/reminderRoutes), not a calendar block.
  // Guests have nowhere to receive pings, so they keep the calendar event.
  let eventsToSchedule = Array.isArray(parsedEvents) ? parsedEvents : [];
  let createdReminders = [];
  if (mongoose.Types.ObjectId.isValid(userId)) {
    const timeZone = getCurrentRequestTimeZone();
    // An edited preview may have moved a reminder, so the text's relative date
    // ("in 3 days") no longer applies to it.
    const { reminders: reminderSpecs, remainingEvents } = reminderSpecsFromEvents(eventsToSchedule, { timeZone, todayName, text: datesFromText ? text : '' });
    if (reminderSpecs.length) {
      createdReminders = await createReminders(userId, reminderSpecs, { timeZone, source: 'ai', sourceText: text });
      if (createdReminders.length) eventsToSchedule = remainingEvents;
    }
    // ── TASKS: stay in the calendar (for the done mark) and also ping at their start time.
    const { reminders: taskPingSpecs } = reminderSpecsFromEvents(taskPingEvents(eventsToSchedule), { timeZone, todayName, text: datesFromText ? text : '' });
    if (taskPingSpecs.length) {
      const taskPings = await createReminders(userId, taskPingSpecs, { timeZone, source: 'ai', sourceText: text, kind: 'task' });
      createdReminders = createdReminders.concat(taskPings);
    }
  }

  const locationOptions = locationDayOptions(locationId);

  const addedEvents = [];
  const conflictWarnings = [];
  const todayIso = getTodayIso();

  for (const event of eventsToSchedule) {
    const eventWithRecurrence = prepareParsedEvent(event, { todayName, todayIso, recurrence, locationId, eventType, duration });
    const { day } = eventWithRecurrence;

    // ── HARD SHABBAT GUARD: Saturday only from motzei Shabbat ──
    if (isShabbatEvent(day, eventWithRecurrence.startTime, eventWithRecurrence.targetDate)) {
      console.warn(`[Shabbat Guard] Blocked event "${event.title}" with day "${day}" from being saved.`);
      continue;
    }

    if (schedule[day]) {
      const candidates = conflictCandidatesFor(schedule, eventWithRecurrence, todayIso);
      const { hasConflict, conflicts, suggestions } = detectConflicts(eventWithRecurrence, candidates, { ...locationOptions, day });
      if (hasConflict) {
        conflictWarnings.push({
          day: day,
          event: eventWithRecurrence,
          conflicts: conflicts,
          suggestions: suggestions
        });
      }
      schedule[day].push(eventWithRecurrence);
      addedEvents.push(eventWithRecurrence);
    } else {
      schedule['Today'].push(eventWithRecurrence);
      addedEvents.push({ ...eventWithRecurrence, day: 'Today' });
    }
  }

  syncTodayWithCurrentDay(schedule);
  // Save to MongoDB for logged-in users
  if (mongoose.Types.ObjectId.isValid(userId)) {
    await saveScheduleToMongo(userId, schedule);
  }
  userSchedules.set(userId, schedule);
  saveSchedulesNow();

  // ── GOOGLE CALENDAR SYNC: Automatically sync each added event to Google Calendar ──
  // This is non-blocking — failures are logged but never crash the response.
  const googleSyncResults = await Promise.allSettled(
    addedEvents.map(ev => syncEventToGoogleCalendar(userId, ev, locationId))
  );
  // Outlook calendar too, when the user connected one (services/outlookService.js).
  const outlookSyncResults = mongoose.Types.ObjectId.isValid(userId)
    ? await Promise.allSettled(addedEvents.map(ev => outlookService.syncEventToOutlook(userId, ev, getCurrentRequestTimeZone())))
    : [];
  // The sync put each Google / Outlook id on its event (googleEventId,
  // outlookEventId): save them, so a later edit or delete reaches them too.
  if (mongoose.Types.ObjectId.isValid(userId) && [...googleSyncResults, ...outlookSyncResults].some(r => r.status === 'fulfilled' && r.value.success && r.value.eventId)) {
    syncTodayWithCurrentDay(schedule);
    saveSchedulesNow();
    await saveScheduleToMongo(userId, schedule, { syncGoogle: false }).catch(err =>
      console.error('[GCal sync] could not store Google ids:', err.message));
  }
  const googleSyncSuccessCount = googleSyncResults.filter(r => r.status === 'fulfilled' && r.value.success).length;
  const googleSyncFailedCount = googleSyncResults.filter(r => r.status === 'fulfilled' && !r.value.success).length;

  // ── LOG ACTION HISTORY: Record this parse action for undo ──
  const googleEventIds = googleSyncResults
    .filter(r => r.status === 'fulfilled' && r.value.success && r.value.eventId)
    .map(r => r.value.eventId);
  const authedUserId = getAuthenticatedUserId(req);
  if (authedUserId) {
    // Fire-and-forget: don't block the response
    logActionHistory(authedUserId, text, googleEventIds, addedEvents, 'parse').catch(() => {});
  }

  // ── Suggest tracking an "expected expense" for cost-bearing life events ──
  // (wedding, trip, bar mitzvah, ...). Suggestion only — nothing is saved
  // until the user confirms it from the Expected Expenses screen.
  const suggestedExpenses = [];
  for (const ev of addedEvents) {
    const match = detectExpenseSuggestion(ev.title);
    if (match) {
      suggestedExpenses.push({
        title: ev.title,
        category: match.category,
        day: ev.day,
        targetDate: ev.targetDate || null,
        sourceEventTitle: ev.title
      });
    }
  }

  return {
    events: addedEvents,
    reminders: createdReminders.length ? createdReminders : undefined,
    replyMessage: replyMessage || (createdReminders.length ? `נוספו ${createdReminders.length} תזכורות.` : `נוספו ${addedEvents.length} אירועים.`),
    totalEvents: Object.values(schedule).reduce((sum, arr) => sum + arr.length, 0),
    conflicts: conflictWarnings.length > 0 ? conflictWarnings : undefined,
    suggestedExpenses: suggestedExpenses.length > 0 ? suggestedExpenses : undefined,
    googleCalendar: {
      synced: googleSyncSuccessCount,
      failed: googleSyncFailedCount,
      total: addedEvents.length,
      link: googleSyncSuccessCount > 0 ? 'https://calendar.google.com' : undefined
    }
  };
}

/**
 * POST /api/parse-schedule/confirm
 * Saves the events the user approved (and possibly edited) on the preview card
 * returned by /api/parse-schedule with { preview: true }. No AI call, no credit.
 * Body: { events: [...], text?: string, edited?: boolean, location?: string }
 */
// ──────────────────────────────────────────────
// Cancel / skip from the chat box (services/chatCancel)
// ──────────────────────────────────────────────
const chatCancel = require('./services/chatCancel');
const reminderScheduleLib = require('./services/reminderSchedule');
const ReminderModel = require('./models/Reminder');
const { createMeetingPings } = require('./services/meetingPings');

/** The date (YYYY-MM-DD, reminder's zone) of a reminder's next ping on or after `fromIso`. */
function reminderDateFrom(reminder, fromIso) {
  try {
    const tz = reminder.timezone || getCurrentRequestTimeZone();
    let after = new Date();
    if (fromIso && fromIso !== getTodayIso()) {
      const [y, m, d] = fromIso.split('-').map(Number);
      after = new Date(reminderScheduleLib.zonedTimeToInstant(y, m, d, 0, 0, tz).getTime() - 1);
    }
    const next = reminderScheduleLib.computeNextFire(reminder, after, {
      isBlocked: instant => reminderRoutes.isShabbatAt(instant, tz)
    });
    if (!next) return null;
    const p = reminderScheduleLib.localParts(next, tz);
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  } catch (e) {
    return null;
  }
}

/** The confirm-card body for a cancel/skip request, or null to let the AI handle the text. */
async function buildCancelPreview(userId, text) {
  const intent = chatCancel.parseCancelIntent(text);
  if (!intent) return null;
  // Without a name and without "all" there is nothing to look for.
  if (!intent.words.length && !intent.all) return null;
  const schedule = getUserSchedule(userId);
  const reminders = mongoose.Types.ObjectId.isValid(userId)
    ? await ReminderModel.find({ userId, active: true }).lean()
    : [];
  const items = chatCancel.findCancelTargets({
    intent, schedule, reminders, todayIso: getTodayIso(), nowMinutes: getCurrentMinutes(), reminderDateOf: reminderDateFrom
  });
  if (!items.length) return null;
  console.log(`[Cancel] ${intent.mode}/${intent.scope}: ${items.length} match(es) for user ${userId}`);
  return { cancelPreview: true, mode: intent.mode, scope: intent.scope, items };
}

/**
 * POST /api/schedule/cancel-items { mode: 'delete' | 'skip', items }
 * Deletes the whole series (or a one-off), or skips one occurrence, of the
 * items the user confirmed on the cancel card. A task's ping goes with it.
 */
app.post('/api/schedule/cancel-items', async (req, res) => {
  const userId = getUserId(req);
  const mode = req.body?.mode === 'skip' ? 'skip' : 'delete';
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 50) : [];
  if (!items.length) return res.status(400).json({ error: 'items are required.' });
  try {
    const schedule = getUserSchedule(userId);
    const { changed, taskTitles } = chatCancel.applyToSchedule(schedule, items, mode);
    if (changed) {
      if (schedule.Today) schedule.Today = schedule[getTodayDayName()] || [];
      saveSchedulesNow();
      if (mongoose.Types.ObjectId.isValid(userId)) await saveScheduleToMongo(userId, schedule);
    }

    let reminderChanges = 0;
    if (mongoose.Types.ObjectId.isValid(userId)) {
      const reminderIds = items.filter(i => i && i.type === 'reminder' && mongoose.Types.ObjectId.isValid(i.id)).map(i => i.id);
      const docs = reminderIds.length ? await ReminderModel.find({ _id: { $in: reminderIds }, userId }) : [];
      const byTitle = t => String(t || '').trim().toLowerCase();
      // Task pings follow their task event.
      const deletedTasks = new Set(taskTitles.deleted.map(byTitle));
      const skippedTasks = new Map(taskTitles.skipped.map(s => [byTitle(s.title), s.date]));
      const skipDateById = new Map();
      if (deletedTasks.size || skippedTasks.size) {
        const taskDocs = await ReminderModel.find({ userId, kind: 'task' });
        for (const d of taskDocs) {
          const key = byTitle(d.title);
          if (deletedTasks.has(key) && !scheduleHasTask(schedule, d.title)) {
            await ReminderModel.deleteOne({ _id: d._id });
            reminderChanges++;
          } else if (skippedTasks.has(key)) {
            skipDateById.set(String(d._id), skippedTasks.get(key));
            docs.push(d);
          }
        }
      }
      for (const doc of docs) {
        const item = items.find(i => i && i.id === String(doc._id));
        const date = skipDateById.get(String(doc._id)) || (item && item.date) || reminderDateFrom(doc, getTodayIso());
        if (mode === 'skip' && doc.frequency !== 'once' && date) {
          doc.skipDates = [...new Set([...(doc.skipDates || []), date])].slice(-50);
          doc.nextFireAt = reminderScheduleLib.computeNextFire(doc, new Date(), {
            isBlocked: instant => reminderRoutes.isShabbatAt(instant, doc.timezone)
          });
          if (!doc.nextFireAt) doc.active = false;
          doc.nextNagAt = null;
          await doc.save();
        } else {
          await ReminderModel.deleteOne({ _id: doc._id });
        }
        reminderChanges++;
      }
    }
    res.json({ ok: true, mode, changed: changed + reminderChanges, schedule: getUserSchedule(userId) });
  } catch (error) {
    console.error('[Cancel] failed:', error);
    res.status(500).json({ error: error.message || 'Failed to cancel.' });
  }
});

/**
 * POST /api/parse-schedule/revert { events, reminderIds }
 * The "fix" button on the "I scheduled ..." card: removes what a just-made save
 * added (the events it returned and its reminders), so the user can edit the
 * proposal and save it again. Google / Outlook copies go with them.
 */
app.post('/api/parse-schedule/revert', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return res.status(401).json({ error: 'Login required.' });
  const events = Array.isArray(req.body?.events) ? req.body.events.slice(0, 50) : [];
  const reminderIds = (Array.isArray(req.body?.reminderIds) ? req.body.reminderIds : [])
    .filter(id => mongoose.Types.ObjectId.isValid(id)).slice(0, 50);
  if (!events.length && !reminderIds.length) return res.status(400).json({ error: 'Nothing to revert.' });
  try {
    const schedule = getUserSchedule(userId);
    const items = events
      .filter(ev => ev && typeof ev.title === 'string')
      .map(ev => ({ type: 'event', day: ev.day, title: ev.title, startTime: ev.startTime || '' }));
    const { changed } = chatCancel.applyToSchedule(schedule, items, 'delete');
    if (changed) {
      syncTodayWithCurrentDay(schedule);
      saveSchedulesNow();
      await saveScheduleToMongo(userId, schedule);
    }
    let removedReminders = 0;
    if (reminderIds.length) {
      const result = await ReminderModel.deleteMany({ _id: { $in: reminderIds }, userId });
      removedReminders = result.deletedCount || 0;
    }
    parsePreviewCache.clearUser(userId);
    res.json({ ok: true, removed: changed + removedReminders });
  } catch (error) {
    console.error('[Revert] failed:', error);
    res.status(500).json({ error: error.message || 'Failed to revert.' });
  }
});

app.post('/api/parse-schedule/confirm', aiLimiter, async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(401).json({ error: 'Login required.' });
  }
  const events = sanitizeConfirmedEvents(req.body?.events);
  if (!events) {
    return res.status(400).json({ error: 'Invalid events.' });
  }
  const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 2000) : '';
  parsePreviewCache.clearUser(userId);
  backgroundParse.back(userId); // the user approved it themselves

  try {
    const schedule = JSON.parse(JSON.stringify(getUserSchedule(userId)));
    const result = await commitParsedEvents(req, userId, schedule, events, {
      text,
      todayName: getTodayDayName(),
      locationId: req.body?.location || DEFAULT_LOCATION_ID,
      datesFromText: req.body?.edited !== true
    });
    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to save events.' });
  }
});

/**
 * POST /api/parse-schedule/background
 * The app went to the background with an AI request pending or its card open.
 * Body: the request fields (text, location, eventType, duration, recurrence),
 * plus `events` (the card, when it is showing), `edited`, `lang`.
 * No AI call, no credit. Only additions are saved; see services/backgroundParse.
 */
app.post('/api/parse-schedule/background', aiLimiter, (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return res.status(401).json({ error: 'Login required.' });
  const { text, recurrence, location, eventType, duration, edited, hasConflicts, lang } = req.body || {};
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Text input is required.' });
  const timeZone = getCurrentRequestTimeZone();
  const cacheRequest = { text, recurrence, location, eventType, duration, timeZone };
  let events = null;
  let overlaps = hasConflicts === true;
  const hasOverlap = list => list.some(ev => ev && Array.isArray(ev.conflicts) && ev.conflicts.length > 0);
  if (Array.isArray(req.body?.events) && req.body.events.length) {
    overlaps = overlaps || hasOverlap(req.body.events);
    events = sanitizeConfirmedEvents(req.body.events);
    if (!events) return res.status(400).json({ error: 'Invalid events.' });
  } else {
    const cached = parsePreviewCache.get(userId, cacheRequest);
    if (cached && Array.isArray(cached.events) && cached.events.length) {
      overlaps = overlaps || hasOverlap(cached.events);
      events = sanitizeConfirmedEvents(cached.events);
    }
  }
  const status = backgroundParse.leave(userId, {
    key: parsePreviewCache.keyFor(userId, cacheRequest),
    events,
    ctx: {
      req, timeZone, text: text.slice(0, 2000), location, edited: edited === true,
      hasConflicts: overlaps, lang: lang === 'en' ? 'en' : 'he'
    }
  });
  res.json({ status });
});

/** POST /api/parse-schedule/background/back — the user returned: stop the countdown, report what was saved. */
app.post('/api/parse-schedule/background/back', (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return res.status(401).json({ error: 'Login required.' });
  const { saved } = backgroundParse.back(userId);
  res.json({
    saved: saved ? {
      message: saved.message, replyMessage: saved.replyMessage, count: (saved.events || []).length,
      // What the "fix" button needs: the proposal as it was, and what to remove again.
      input: saved.input, savedEvents: saved.events, reminderIds: saved.reminderIds
    } : null
  });
});

app.post('/api/parse-schedule', aiLimiter, async (req, res) => {

  const { text, recurrence, location, eventType, duration, preview } = req.body;
  if (!text || !text.trim()) {
    return res.status(400).json({ error: 'Text input is required.' });
  }

  try {
    const userId = getUserId(req);

    // A business owner opening or closing booking hours ("פתח לי את מחר 16-19"):
    // read by rules (services/businessHoursCommand), no AI call and no points.
    // The client shows a card and saves via POST /api/providers/me/hours-change.
    if (preview === true && mongoose.Types.ObjectId.isValid(userId)) {
      try {
        const hours = await businessHoursCommand.previewForUser(userId, text, {
          User, getLocationTimeZone: mutualAvailabilityHelpers.getLocationTimeZone, todayIsoInTimeZone: mutualAvailabilityHelpers.todayIsoInTimeZone
        });
        if (hours) return res.json({ preview: true, events: [], ...hours });
      } catch (hoursErr) {
        console.error('[Parse] Business hours check failed, using AI:', hoursErr.message);
      }
    }

    // ── CANCEL / SKIP: "בטל את התזכורת על המקרר", "דלג השבוע על חוג". Matched
    // by title without the AI (and without a charge); the app shows the matches
    // to confirm (POST /api/schedule/cancel-items). Nothing matching → the AI.
    if (preview === true && req.body.noCancel !== true) {
      const cancelPreview = await buildCancelPreview(userId, text);
      if (cancelPreview) return res.json(cancelPreview);
    }
    
    // ── PAYG CREDIT CHECK: Block if user has no AI credits left ──
    const creditCheck = await checkAICredits(userId);
    if (!creditCheck.allowed) {
      return res.status(creditCheck.status || 402).json({ error: creditCheck.error });
    }
    
    // The same text again within a few minutes (the "try again" button after
    // the phone lost the answer): send the preview already paid for.
    const cacheRequest = { text, recurrence, location, eventType, duration, timeZone: getCurrentRequestTimeZone() };
    if (preview === true && mongoose.Types.ObjectId.isValid(userId)) {
      const cached = parsePreviewCache.get(userId, cacheRequest);
      if (cached) {
        console.log(`[Parse] Preview for user ${userId} resent from cache (no AI call, no charge)`);
        return res.json({ ...cached, aiCredits: creditCheck.credits ?? cached.aiCredits, fromCache: true });
      }
    }

    const schedule = JSON.parse(JSON.stringify(getUserSchedule(userId)));
    const todayName = getTodayDayName();

    // Busy slots for conflict-aware AI: what really takes time in the next 7 days
    // (not one-offs from past weeks or zero-length reminders).
    const busySlots = buildUpcomingBusySlots(schedule);

    // ── SEMANTIC ROUTING: Classify the request as Fast Track or Smart Track ──
    const classification = classifyRequest(text);
    console.log(`[Semantic Router] Route: ${classification.route} | Reason: ${classification.reason} | Text: "${text.slice(0, 60)}..."`);

    let parsedResult;
    if (classification.route === 'fast') {
      // FAST TRACK: User specified a specific time → no need to fetch busy slots,
      // just parse and schedule immediately (speed is the priority).
      parsedResult = await parseWithGemini(text, { eventType, duration, timeZone: getCurrentRequestTimeZone() });
    } else {
      // SMART TRACK: User made a general request → inject busy slots into the AI
      // prompt with the 15-minute buffer instruction.
      parsedResult = await parseWithGeminiSmart(text, { eventType, duration, busySlots, timeZone: getCurrentRequestTimeZone() });
    }
    
    // Handle Shabbat block response from AI
    if (parsedResult.isBlocked === true) {
      return res.status(400).json({
        isBlocked: true,
        blockedMessage: parsedResult.blockedMessage || 'האפליקציה אינה קובעת פגישות במהלך השבת. נשמח לתאם מועד לפני כניסת השבת או במוצאי השבת.',
        replyMessage: parsedResult.blockedMessage || 'האפליקציה אינה קובעת פגישות במהלך השבת. נשמח לתאם מועד לפני כניסת השבת או במוצאי השבת.',
        events: []
      });
    }

    // Handle CONFLICT response: user requested a time that is already taken.
    // The server MUST NOT save any event and MUST NOT deduct an AI credit.
    if (parsedResult.hasConflict === true) {
      return res.status(409).json({
        hasConflict: true,
        conflictMessage: parsedResult.conflictMessage || 'יש כבר פעילות בזמן הזה. האם להוסיף בכל זאת או לקבוע לזמן אחר?',
        replyMessage: parsedResult.replyMessage || 'יש כבר פעילות בזמן הזה. האם להוסיף בכל זאת או לקבוע לזמן אחר?',
        events: []
      });
    }

    // "משימה כל יום ראשון ב-11" must come back as a task (ping + done mark), even
    // when the AI answered with a plain event or a bare reminder.
    // Events said without a time go to a real free window (see services/autoPlace).
    const parsedEvents = placeUntimedEvents(
      applyRelativeTime(applyTaskIntent(Array.isArray(parsedResult.events) ? parsedResult.events : [], text), text, { todayName, todayIso: getTodayIso(), nowMinutes: getCurrentMinutes() }),
      schedule, { todayName, todayIso: getTodayIso(), nowMinutes: getCurrentMinutes(), location: currentShabbatLocation() });
    const { replyMessage } = parsedResult;
    const locationId = location || DEFAULT_LOCATION_ID;

    // Charge for the AI call before anything is saved, so a refused charge
    // never leaves half-saved reminders or events behind.
    const { remainingCredits } = await deductAICredit(userId, parsedResult.usage, parsedResult.modelName || 'claude-haiku-5-5', 'parse-schedule', text);

    // ── PREVIEW: return what the AI understood without saving anything. The
    // client shows it for confirmation and saves it via /api/parse-schedule/confirm.
    if (preview === true) {
      const previewEvents = buildParsePreview(parsedEvents, schedule, {
        todayName, recurrence, locationId, eventType, duration, sourceText: text,
        remindersAsPings: mongoose.Types.ObjectId.isValid(userId)
      });
      const body = { preview: true, events: previewEvents, replyMessage, aiCredits: remainingCredits };
      if (mongoose.Types.ObjectId.isValid(userId)) parsePreviewCache.set(userId, cacheRequest, body);
      // The user left the app while the AI worked: start the countdown to save it.
      if (mongoose.Types.ObjectId.isValid(userId)) backgroundParse.previewReady(userId, parsePreviewCache.keyFor(userId, cacheRequest), previewEvents);
      console.log(`[Parse] Preview sent: ${previewEvents.length} event(s) ${previewEvents.map(e => `${e.day || '?'} ${e.startTime || '?'}-${e.endTime || '?'}`).join(', ')}`);
      return res.json(body);
    }

    const result = await commitParsedEvents(req, userId, schedule, parsedEvents, {
      text, todayName, recurrence, locationId, eventType, duration, replyMessage
    });
    res.json({ ...result, aiCredits: remainingCredits });
  } catch (error) {
    console.error(error);
    res.status(error.status || 500).json({
      error: error.message || 'Failed to parse schedule.',
      ...(error.retryable === true && { retryable: true })
    });
  }
});

// ──────────────────────────────────────────────
// 8d. Quick Add endpoint for Siri / Apple Shortcuts / voice integrations
// ──────────────────────────────────────────────

/**
 * POST /api/events/quick-add
 * Accepts free-text input (voice or typed) and uses AI to parse, schedule,
 * and return a structured JSON response. Designed for Siri Shortcuts integration.
 * Body: { text: "string" }
 * Auth: Bearer Token (required)
 * Response: { success: true, message: "string", event: eventData }
 */
// ──────────────────────────────────────────────
// 8e. Parse Image (Vision / OCR) endpoint
// ──────────────────────────────────────────────

/**
 * POST /api/parse-image
 * Accepts up to MAX_PARSE_IMAGES images (screenshot, class schedule, calendar image)
 * plus an optional text note, sends them together in ONE request to a vision-capable
 * AI model, and returns parsed events that can be added to the schedule.
 * Body: multipart/form-data with field "images" (repeatable; legacy single "image"
 * still works) and optional field "note".
 * Response: { success, events, replyMessage, aiCredits }
 */
const MAX_PARSE_IMAGES = 10;
const VISION_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
const parseImageUpload = upload.fields([
  { name: 'images', maxCount: MAX_PARSE_IMAGES },
  { name: 'image', maxCount: 1 },
]);
app.post('/api/parse-image', aiLimiter, (req, res, next) => {
  parseImageUpload(req, res, (err) => {
    if (!err) return next();
    const tooMany = err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT';
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    return res.status(400).json({
      success: false,
      error: tooMany
        ? `אפשר לשלוח עד ${MAX_PARSE_IMAGES} תמונות בבת אחת.`
        : tooBig ? 'אחת התמונות גדולה מדי (עד 10MB לתמונה).' : 'העלאת התמונות נכשלה.',
    });
  });
}, async (req, res) => {
  try {
    const uploaded = [...(req.files?.images || []), ...(req.files?.image || [])]
      .filter((f) => f && f.buffer && f.buffer.length)
      .slice(0, MAX_PARSE_IMAGES);
    if (uploaded.length === 0) {
      return res.status(400).json({ success: false, error: 'No image file uploaded.' });
    }
    // The vision model takes JPEG/PNG/WebP/GIF only (the app converts others,
    // e.g. HEIC, before upload when the browser can decode them).
    const files = uploaded.filter((f) => VISION_IMAGE_TYPES.has(String(f.mimetype || '').toLowerCase()));
    if (files.length === 0) {
      return res.status(400).json({ success: false, error: 'פורמט התמונה לא נתמך. נסו צילום מסך או תמונה בפורמט JPG/PNG.' });
    }
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 2000) : '';

    const userId = getUserId(req);

    // ── PAYG CREDIT CHECK: Block if user has no AI credits left ──
    const creditCheck = await checkAICredits(userId);
    if (!creditCheck.allowed) {
      return res.status(creditCheck.status || 402).json({ success: false, error: creditCheck.error });
    }

    // All images (and the note) go to the model in one call; billing below
    // charges that call's real token cost.
    const images = files.map((f) => {
      const mime = String(f.mimetype).toLowerCase();
      return { data: f.buffer.toString('base64'), mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime };
    });
    const parsedResult = await parseImageWithVision(images, { note });

    // Handle errors from the vision model
    if (parsedResult.error) {
      return res.status(400).json({
        success: false,
        error: parsedResult.error,
        replyMessage: parsedResult.replyMessage || parsedResult.error,
        events: []
      });
    }

    const { events: parsedEvents, replyMessage } = parsedResult;

    if (!parsedEvents || parsedEvents.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'לא זוהו אירועים בתמונה.',
        events: []
      });
    }

    // Add parsed events to a detached copy so failed billing cannot mutate memory state.
    const schedule = JSON.parse(JSON.stringify(getUserSchedule(userId)));
    const todayName = getTodayDayName();
    const addedEvents = [];
    const shabbatFilteredEvents = [];

    for (const event of parsedEvents) {
      let day = event.day || todayName;
      if (day === 'Today') {
        day = todayName;
      }

      // ── HARD SHABBAT GUARD: Saturday only from motzei Shabbat ──
      if (isShabbatEvent(day, event.startTime, event.targetDate || event.date)) {
        console.warn(`[Vision Shabbat Guard] Blocked event "${event.title}" with day "${day}".`);
        shabbatFilteredEvents.push(event);
        continue;
      }

      const eventRecurrence = event.recurrence || 'once';
      const eventWithRecurrence = {
        ...event,
        day,
        recurrence: eventRecurrence,
        location: DEFAULT_LOCATION_ID
      };
      // A one-off without a date would come back every week.
      if (eventRecurrence === 'once' && !eventWithRecurrence.targetDate) {
        const targetDate = nextDateForDay(day, getTodayIso());
        if (targetDate) eventWithRecurrence.targetDate = targetDate;
      }

      if (schedule[day]) {
        schedule[day].push(eventWithRecurrence);
      } else {
        schedule['Today'].push(eventWithRecurrence);
      }
      addedEvents.push(eventWithRecurrence);
    }

    // If ALL events were filtered out for Shabbat, return an error
    if (addedEvents.length === 0 && shabbatFilteredEvents.length > 0) {
      return res.status(400).json({
        success: false,
        isBlocked: true,
        blockedMessage: 'שבת שלום 🕯️ המערכת אינה מאפשרת קביעת פעילויות בשבת.',
        events: []
      });
    }

    const { remainingCredits } = await deductAICredit(userId, parsedResult.usage, parsedResult.modelName || 'claude-haiku-5-5', 'parse-image', `📷 (${images.length > 1 ? `${images.length} תמונות` : 'תמונה'})${note ? ` ${note.slice(0, 80)}` : ''}`);
    syncTodayWithCurrentDay(schedule);
    // Save to MongoDB for logged-in users
    if (mongoose.Types.ObjectId.isValid(userId)) {
      await saveScheduleToMongo(userId, schedule);
    }
    userSchedules.set(userId, schedule);
    saveSchedulesNow();

    res.json({
      success: true,
      events: addedEvents,
      replyMessage: replyMessage || `זוהו ${addedEvents.length} אירועים מהתמונה.`,
      aiCredits: remainingCredits,
      count: addedEvents.length
    });

  } catch (error) {
    console.error('Parse image error:', error);
    res.status(error.status || 500).json({ success: false, error: error.message || 'Failed to process image.' });
  }
});

/**
 * Shared AI quick-add pipeline used by /api/events/quick-add and the Siri endpoint.
 * Parses free text, applies Shabbat/conflict guards, charges an AI credit,
 * persists the schedule (MongoDB + cache) and syncs to Google Calendar.
 * @returns {Promise<{status: number, body: object}>}
 */
async function runQuickAdd(userId, userData, text, source = 'quick-add') {
  const reply = (status, body) => ({ status, body });
  // ── PAYG CREDIT CHECK: Block if user has no AI credits left ──
  const creditCheck = await checkAICredits(userId);
  if (!creditCheck.allowed) {
    return reply(creditCheck.status || 402, { success: false, error: creditCheck.error });
  }

  // Get the user's schedule for context-aware AI.
  // Load from MongoDB first: after a server restart the in-memory cache is empty,
  // and saving on top of an empty default would wipe the user's real schedule.
  // This matters most for Siri, which often wakes a cold server.
  const effectiveUserId = userId || 'anonymous';
  if (mongoose.Types.ObjectId.isValid(effectiveUserId)) {
    try {
      const dbUser = await User.findById(effectiveUserId).select('schedule').lean();
      if (dbUser && dbUser.schedule) userSchedules.set(effectiveUserId, dbUser.schedule);
    } catch (err) {
      console.error(`[${source}] Failed to load schedule from MongoDB:`, err.message);
    }
  }
  const schedule = JSON.parse(JSON.stringify(getUserSchedule(effectiveUserId)));
  const todayName = getTodayDayName();

  // Busy slots for conflict-aware AI: what really takes time in the next 7 days
  // (not one-offs from past weeks or zero-length reminders).
  const busySlots = buildUpcomingBusySlots(schedule);

  // ── SEMANTIC ROUTING: Classify the request as Fast Track or Smart Track ──
  const classification = classifyRequest(text);
  console.log(`[Semantic Router][${source}] Route: ${classification.route} | Reason: ${classification.reason} | Text: "${text.slice(0, 60)}..."`);

  let parsedResult;
  if (classification.route === 'fast') {
    // FAST TRACK: User specified a specific time → no need to fetch busy slots
    parsedResult = await parseWithGemini(text, { busySlots: [], schedule: {}, timeZone: getCurrentRequestTimeZone() });
  } else {
    // SMART TRACK: User made a general request → inject busy slots with 15-min buffer
    parsedResult = await parseWithGeminiSmart(text, { busySlots, timeZone: getCurrentRequestTimeZone() });
  }
  
  // Handle Shabbat block response from AI
  if (parsedResult.isBlocked === true) {
    return reply(400, { 
      success: false, 
      isBlocked: true,
      blockedMessage: parsedResult.blockedMessage || 'האפליקציה אינה קובעת פגישות במהלך השבת. נשמח לתאם מועד לפני כניסת השבת או במוצאי השבת.',
      message: parsedResult.blockedMessage || 'האפליקציה אינה קובעת פגישות במהלך השבת. נשמח לתאם מועד לפני כניסת השבת או במוצאי השבת.',
      events: []
    });
  }

  // Handle CONFLICT response: user requested a time that is already taken.
  // The server MUST NOT save any event and MUST NOT deduct an AI credit.
  if (parsedResult.hasConflict === true) {
    return reply(409, {
      success: false,
      hasConflict: true,
      conflictMessage: parsedResult.conflictMessage || 'יש כבר פעילות בזמן הזה. האם להוסיף בכל זאת או לקבוע לזמן אחר?',
      message: parsedResult.replyMessage || 'יש כבר פעילות בזמן הזה. האם להוסיף בכל זאת או לקבוע לזמן אחר?',
      events: []
    });
  }

  const { replyMessage } = parsedResult;
  // "תזכיר לי" / "משימה" must ping here too, as in /api/parse-schedule.
  const parsedEvents = Array.isArray(parsedResult.events)
    ? placeUntimedEvents(applyRelativeTime(applyTaskIntent(parsedResult.events, text), text, { todayName, todayIso: getTodayIso(), nowMinutes: getCurrentMinutes() }), schedule, { todayName, todayIso: getTodayIso(), nowMinutes: getCurrentMinutes(), location: currentShabbatLocation() })
    : parsedResult.events;

  if (!parsedEvents || parsedEvents.length === 0) {
    return reply(400, { success: false, error: 'Could not parse any events from the provided text.' });
  }

  // ── REMINDERS: a reminder becomes a Reminder ping, not a calendar block
  // (same as commitParsedEvents). Guests keep the calendar event.
  const isUser = Boolean(userId) && mongoose.Types.ObjectId.isValid(userId);
  const timeZone = getCurrentRequestTimeZone();
  let eventsToSchedule = parsedEvents;
  let reminderSpecs = [];
  if (isUser) {
    const split = reminderSpecsFromEvents(parsedEvents, { timeZone, todayName, text });
    reminderSpecs = split.reminders;
    if (reminderSpecs.length) eventsToSchedule = split.remainingEvents;
  }

  // (schedule already loaded above)

  const addedEvents = [];
  const shabbatFilteredEvents = [];

  for (const event of eventsToSchedule) {
    let day = event.day || todayName;
    if (day === 'Today') {
      day = todayName;
    }

    // ── HARD SHABBAT GUARD: Saturday only from motzei Shabbat ──
    if (isShabbatEvent(day, event.startTime, event.targetDate || event.date)) {
      console.warn(`[Shabbat Guard] Quick-add blocked event "${event.title}" with day "${day}".`);
      shabbatFilteredEvents.push(event);
      continue;
    }

    const eventRecurrence = event.recurrence || 'once';

    // Auto-set createdMonth for yearly events
    const createdMonth = new Date().getMonth();

    const eventWithRecurrence = {
      ...event,
      day,
      recurrence: eventRecurrence,
      location: DEFAULT_LOCATION_ID,
      ...(eventRecurrence === 'yearly' && { createdMonth })
    };
    // A one-off without a date would come back every week.
    if (eventRecurrence === 'once' && !eventWithRecurrence.targetDate) {
      const targetDate = nextDateForDay(day, getTodayIso());
      if (targetDate) eventWithRecurrence.targetDate = targetDate;
    }

    // Add to schedule
    if (schedule[day]) {
      schedule[day].push(eventWithRecurrence);
    } else {
      schedule['Today'].push(eventWithRecurrence);
    }

    addedEvents.push(eventWithRecurrence);
  }

  // If ALL events were filtered out for Shabbat, return an error
  if (addedEvents.length === 0 && reminderSpecs.length === 0 && shabbatFilteredEvents.length > 0) {
    return reply(400, {
      success: false,
      isBlocked: true,
      blockedMessage: 'שבת שלום 🕯️ המערכת אינה מאפשרת קביעת פעילויות בשבת. נשמח לתאם למוצאי השבת או ליום חול.',
      events: []
    });
  }

  const { remainingCredits } = await deductAICredit(userId, parsedResult.usage, parsedResult.modelName || 'claude-haiku-5-5', source, text);

  // Charged first, so a refused charge never leaves pings behind.
  let createdReminders = [];
  if (isUser) {
    if (reminderSpecs.length) {
      createdReminders = await createReminders(userId, reminderSpecs, { timeZone, source: 'ai', sourceText: text });
    }
    // ── TASKS: stay in the calendar (done mark) and also ping at their start time.
    const { reminders: taskPingSpecs } = reminderSpecsFromEvents(taskPingEvents(addedEvents), { timeZone, todayName, text });
    if (taskPingSpecs.length) {
      const taskPings = await createReminders(userId, taskPingSpecs, { timeZone, source: 'ai', sourceText: text, kind: 'task' });
      createdReminders = createdReminders.concat(taskPings);
    }
    if (createdReminders.length) console.log(`[${source}] Created ${createdReminders.length} ping(s) for user ${userId}`);
  }
  syncTodayWithCurrentDay(schedule);
  // Save to MongoDB for logged-in users
  if (userId && mongoose.Types.ObjectId.isValid(userId)) {
    await saveScheduleToMongo(userId, schedule);
  }
  userSchedules.set(userId, schedule);
  saveSchedulesNow();

  // Build a friendly message for the response
  const firstEvent = addedEvents[0];
  const eventCount = addedEvents.length;
  const displayName = userData?.displayName || userData?.email || '';

  let message;
  if (eventCount === 0 && createdReminders.length) {
    message = replyMessage || `נוספו ${createdReminders.length} תזכורות.`;
  } else if (eventCount === 1) {
    message = replyMessage || `האירוע "${firstEvent.title}" נקבע בהצלחה ליום ${firstEvent.day} בשעה ${firstEvent.startTime}.`;
  } else {
    message = replyMessage || `${eventCount} אירועים נוספו בהצלחה.`;
  }

  // ── GOOGLE CALENDAR SYNC: Automatically sync each added event to Google Calendar ──
  // This is non-blocking — failures are logged but never crash the response.
  const googleSyncResults = await Promise.allSettled(
    addedEvents.map(ev => syncEventToGoogleCalendar(userId, ev, DEFAULT_LOCATION_ID))
  );
  // Outlook calendar too, when the user connected one (services/outlookService.js).
  const outlookSyncResults = mongoose.Types.ObjectId.isValid(userId)
    ? await Promise.allSettled(addedEvents.map(ev => outlookService.syncEventToOutlook(userId, ev, getCurrentRequestTimeZone())))
    : [];
  // The sync put each Google / Outlook id on its event (googleEventId,
  // outlookEventId): save them, so a later edit or delete reaches them too.
  if (mongoose.Types.ObjectId.isValid(userId) && [...googleSyncResults, ...outlookSyncResults].some(r => r.status === 'fulfilled' && r.value.success && r.value.eventId)) {
    syncTodayWithCurrentDay(schedule);
    saveSchedulesNow();
    await saveScheduleToMongo(userId, schedule, { syncGoogle: false }).catch(err =>
      console.error('[GCal sync] could not store Google ids:', err.message));
  }
  const googleSyncSuccessCount = googleSyncResults.filter(r => r.status === 'fulfilled' && r.value.success).length;
  const googleSyncFailedCount = googleSyncResults.filter(r => r.status === 'fulfilled' && !r.value.success).length;

  // ── LOG ACTION HISTORY: Record this quick-add action for undo ──
  const googleEventIds = googleSyncResults
    .filter(r => r.status === 'fulfilled' && r.value.success && r.value.eventId)
    .map(r => r.value.eventId);
  if (userId && mongoose.Types.ObjectId.isValid(userId)) {
    // Fire-and-forget: don't block the response
    logActionHistory(userId, text, googleEventIds, addedEvents, source).catch(() => {});
  }

  return reply(200, {
    success: true,
    message,
    events: addedEvents,
    reminders: createdReminders.length ? createdReminders : undefined,
    count: eventCount,
    aiCredits: remainingCredits,
    googleCalendar: {
      synced: googleSyncSuccessCount,
      failed: googleSyncFailedCount,
      total: addedEvents.length,
      link: googleSyncSuccessCount > 0 ? 'https://calendar.google.com' : undefined
    }
  });

}

app.post('/api/events/quick-add', aiLimiter, async (req, res) => {
  try {
    const { text } = req.body;
    if (!text || !text.trim()) {
      return res.status(400).json({ success: false, error: 'Text input is required.' });
    }

    // Authenticate via Bearer token (same logic as /api/auth/me)
    const authHeader = req.headers.authorization;
    let userId = null;
    let userData = null;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        userId = decoded.id;
        // Fetch fresh user data for display name
        if (mongoose.Types.ObjectId.isValid(userId)) {
          const dbUser = await User.findById(userId).lean().catch(() => null);
          if (dbUser) {
            userData = dbUser;
          }
        }
      } catch (err) {
        return res.status(401).json({ success: false, error: 'Invalid or expired token.' });
      }
    } else if (req.isAuthenticated && req.isAuthenticated()) {
      const sessionUser = req.session?.passport?.user;
      userId = sessionUser?._id || sessionUser?.id || sessionUser?.googleId || 'anonymous';
      userData = sessionUser;
    } else {
      return res.status(401).json({ success: false, error: 'Authentication required. Provide a Bearer token.' });
    }

    const result = await runQuickAdd(userId, userData, text, 'quick-add');
    res.status(result.status).json(result.body);

  } catch (error) {
    console.error('Quick-add endpoint error:', error);
    res.status(error.status || 500).json({ success: false, error: error.message || 'Failed to process quick-add request.' });
  }
});

// ──────────────────────────────────────────────
// 8f. Siri / Apple Shortcuts
// ──────────────────────────────────────────────
// A Shortcut cannot hold a short-lived login JWT, so each user gets a personal,
// revocable Siri key. Only its SHA-256 hash is stored; the plain key is shown once.

const SIRI_KEY_PREFIX = 'cai_';
const SIRI_ENDPOINT_PATH = '/api/events/siri';

function hashSiriKey(key) {
  return crypto.createHash('sha256').update(key).digest('hex');
}

function getSiriEndpointUrl() {
  return `${BACKEND_URL}${SIRI_ENDPOINT_PATH}`;
}

function extractSiriKey(req) {
  const headerKey = req.headers['x-calendai-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) return headerKey.trim();
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith(`Bearer ${SIRI_KEY_PREFIX}`)) return authHeader.slice(7).trim();
  if (typeof req.body?.key === 'string' && req.body.key.trim()) return req.body.key.trim();
  return null;
}

/**
 * GET /api/siri/key — does the logged-in user have a Siri key? Returns the endpoint URL.
 * POST /api/siri/key — create (or rotate) the user's Siri key. The plain key is returned once.
 * DELETE /api/siri/key — revoke the key; existing Shortcuts stop working.
 */
app.get('/api/siri/key', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  try {
    const user = await User.findById(userId).select('siriKeyHash siriKeyCreatedAt').lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    res.json({
      hasKey: Boolean(user.siriKeyHash),
      createdAt: user.siriKeyCreatedAt || null,
      endpoint: getSiriEndpointUrl()
    });
  } catch (error) {
    console.error('[Siri] Failed to read key status:', error.message);
    res.status(500).json({ error: 'Failed to load Siri settings.' });
  }
});

app.post('/api/siri/key', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  try {
    const key = SIRI_KEY_PREFIX + crypto.randomBytes(24).toString('hex');
    const createdAt = new Date();
    const result = await User.updateOne(
      { _id: userId },
      { $set: { siriKeyHash: hashSiriKey(key), siriKeyCreatedAt: createdAt } }
    );
    if (!result.matchedCount) return res.status(404).json({ error: 'User not found.' });
    res.json({ key, createdAt, endpoint: getSiriEndpointUrl() });
  } catch (error) {
    console.error('[Siri] Failed to create key:', error.message);
    res.status(500).json({ error: 'Failed to create Siri key.' });
  }
});

app.delete('/api/siri/key', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  try {
    await User.updateOne({ _id: userId }, { $unset: { siriKeyHash: 1, siriKeyCreatedAt: 1 } });
    res.json({ ok: true });
  } catch (error) {
    console.error('[Siri] Failed to revoke key:', error.message);
    res.status(500).json({ error: 'Failed to revoke Siri key.' });
  }
});

/**
 * The iPhone app's built-in Siri command ("Hey Siri, add an event in CalendAI")
 * keeps its own key on the device, separate from the Shortcut key above, so
 * turning it on never breaks a Shortcut the user already set up.
 * POST /api/siri/app-key — create a key for this device. Up to 5 devices stay valid.
 * DELETE /api/siri/app-key — body { key }: forget one device's key (sign-out).
 */
const MAX_SIRI_APP_KEYS = 5;

app.post('/api/siri/app-key', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  try {
    const key = SIRI_KEY_PREFIX + crypto.randomBytes(24).toString('hex');
    const result = await User.updateOne(
      { _id: userId },
      { $push: { siriAppKeyHashes: { $each: [hashSiriKey(key)], $slice: -MAX_SIRI_APP_KEYS } } }
    );
    if (!result.matchedCount) return res.status(404).json({ error: 'User not found.' });
    res.json({ key, userId: String(userId), endpoint: getSiriEndpointUrl() });
  } catch (error) {
    console.error('[Siri] Failed to create app key:', error.message);
    res.status(500).json({ error: 'Failed to create Siri key.' });
  }
});

app.delete('/api/siri/app-key', async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
  if (!key.startsWith(SIRI_KEY_PREFIX)) return res.status(400).json({ error: 'Missing key.' });
  try {
    await User.updateOne({ _id: userId }, { $pull: { siriAppKeyHashes: hashSiriKey(key) } });
    res.json({ ok: true });
  } catch (error) {
    console.error('[Siri] Failed to remove app key:', error.message);
    res.status(500).json({ error: 'Failed to remove Siri key.' });
  }
});

/**
 * POST /api/events/siri
 * Called by the user's Apple Shortcut ("Hey Siri, <shortcut name>") or by the
 * iPhone app's built-in Siri command (AddEventIntent.swift).
 * Auth: personal Siri key in the X-CalendAI-Key header (or Bearer / body.key).
 * Body: { text: "פגישה עם דני מחר בשלוש" }
 * Response: plain text for Siri to speak. Add ?format=json for { success, response, ... }.
 * Always HTTP 200 so the Shortcut reaches its "Speak" step and the user hears what happened.
 */
app.post(SIRI_ENDPOINT_PATH, aiLimiter, async (req, res) => {
  const wantsJson = req.query.format === 'json';
  const speak = (success, response, extra = {}) => {
    if (wantsJson) return res.json({ success, response, ...extra });
    res.type('text/plain; charset=utf-8').send(response);
  };

  try {
    const key = extractSiriKey(req);
    if (!key || !key.startsWith(SIRI_KEY_PREFIX)) {
      return speak(false, 'קיצור הדרך לא מחובר לחשבון. פתחו את CalendAI, תפריט, "חיבור לסירי", וצרו מפתח חדש.');
    }

    const keyHash = hashSiriKey(key);
    const user = await User.findOne({ $or: [{ siriKeyHash: keyHash }, { siriAppKeyHashes: keyHash }] }).lean();
    if (!user) {
      return speak(false, 'מפתח הסירי אינו תקף או שבוטל. צרו מפתח חדש באפליקציה ועדכנו את קיצור הדרך.');
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text : (typeof req.query.text === 'string' ? req.query.text : '');
    const text = rawText.trim().slice(0, 1000);
    if (!text) {
      return speak(false, 'לא שמעתי מה לקבוע. נסו שוב.');
    }

    const result = await runQuickAdd(user._id.toString(), user, text, 'siri');
    const body = result.body || {};

    if (result.status === 200 && body.success) {
      return speak(true, body.message, { events: body.events, count: body.count });
    }
    if (body.hasConflict) {
      return speak(false, body.conflictMessage, { hasConflict: true });
    }
    if (body.isBlocked) {
      return speak(false, body.blockedMessage, { isBlocked: true });
    }
    if (result.status === 402) {
      return speak(false, 'נגמרו קרדיטי ה-AI בחשבון.');
    }
    if (result.status === 400) {
      return speak(false, 'לא הצלחתי להבין איזה אירוע לקבוע. נסו לומר למשל: פגישה עם דני מחר בשלוש.');
    }
    return speak(false, body.error || 'אירעה שגיאה. נסו שוב בעוד רגע.');
  } catch (error) {
    console.error('[Siri] Endpoint error:', error);
    speak(false, 'אירעה שגיאה בשרת. נסו שוב בעוד רגע.');
  }
});

// ──────────────────────────────────────────────
// 9. Google Calendar Integration
// ──────────────────────────────────────────────

// formatDateTimeWithTimezone / createOAuth2ClientWithRefresh / buildGcalEventBody
// now live in ./services/googleCalendar.js (shared with the mutual-scheduling routes).

// timeZoneOverride: the calendar owner's zone when the request comes from
// someone else (a guest confirming a booking); otherwise the requester's zone.
async function syncEventToGoogleCalendar(userId, event, locationId, timeZoneOverride = null, { addMeet = false, meetWithoutAttendees = false } = {}) {
  // Only sync for logged-in users with valid ObjectId
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return { success: false, error: 'Not a logged-in user', eventId: null };
  }
  try {
    const user = await User.findById(userId);
    if (!user || !user.googleAccessToken) {
      console.warn(`[GCal sync] skipped for user ${userId}: no Google token stored`);
      return { success: false, error: 'No Google token stored', eventId: null };
    }

    const timeZone = isValidTimeZone(timeZoneOverride)
      ? timeZoneOverride
      : resolveUserLocation(locationId).timezone;

    // Create OAuth2 client with auto-refresh capability
    const oauth2Client = await createOAuth2ClientWithRefresh(user);
    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

    // Parse the event's day and time into a Date object
    const dayMap = { Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6 };
    const targetDay = dayMap[event.day];
    if (targetDay === undefined) {
      return { success: false, error: 'Invalid day for Google Calendar event.', eventId: null };
    }

    // CRITICAL TIMEZONE FIX: If the event has a targetDate (e.g., "2026-09-07"),
    // use that exact date instead of calculating the "next occurrence" of the day.
    // This prevents future-dated events from being scheduled on today's date.
    let eventDate;
    if (event.targetDate) {
      const td = event.targetDate instanceof Date ? event.targetDate : new Date(event.targetDate);
      if (!isNaN(td.getTime())) {
        // Use local date components to avoid UTC off-by-one errors
        eventDate = new Date(td.getFullYear(), td.getMonth(), td.getDate());
      } else {
        eventDate = new Date();
      }
    } else {
      const today = new Date();
      eventDate = new Date(today);
      // Calculate the next occurrence of the target day
      eventDate.setDate(today.getDate() + ((targetDay + 7 - today.getDay()) % 7));
    }

    // Times come as "HH:MM AM/PM" (older events, manual add) or as 24-hour
    // "HH:MM" (AI preview card since Nov 2026), so accept both.
    const startMinutes = timeToMinutes(event.startTime);
    const endMinutes = event.endTime ? timeToMinutes(event.endTime) : null;
    if (startMinutes === null) {
      console.warn(`[GCal sync] skipped "${event.title}": unreadable startTime ${JSON.stringify(event.startTime)}`);
      return { success: false, error: 'Invalid startTime format', eventId: null };
    }

    const startHour = Math.floor(startMinutes / 60);
    const startMinute = startMinutes % 60;

    let endHour, endMinute;
    if (endMinutes !== null) {
      endHour = Math.floor(endMinutes / 60);
      endMinute = endMinutes % 60;
    } else {
      // Default to 1 hour after start
      const totalEndMinutes = (startHour * 60 + startMinute + 60) % 1440;
      endHour = Math.floor(totalEndMinutes / 60);
      endMinute = totalEndMinutes % 60;
    }

    // Build request body
    const isReminderEvent = event.isReminder === true || event.eventType === 'reminder' || event.eventType === 'notification';

    // Build RRULE for recurring events
    let recurrenceRuleStr = null;
    if (event.recurrence) {
      let freq = null;
      switch (event.recurrence) {
        case 'daily': freq = 'DAILY'; break;
        case 'weekly': freq = 'WEEKLY'; break;
        case 'monthly': freq = 'MONTHLY'; break;
        case 'yearly': freq = 'YEARLY'; break;
        case 'forever': freq = 'DAILY'; break;
      }
      if (freq) recurrenceRuleStr = `RRULE:FREQ=${freq}`;
    }

    // A guest's email on the event (set when this came from a booking-link
    // confirmation) is added as an attendee so Google emails BOTH the host
    // (organizer) and the guest a calendar invite/confirmation automatically —
    // no separate email service needed.
    const guestEmail = typeof event.guestEmail === 'string' ? event.guestEmail.trim() : '';
    const guestEmails = [guestEmail, ...(Array.isArray(event.guestEmails) ? event.guestEmails : [])]
      .filter(e => typeof e === 'string' && e.trim())
      .map(e => e.trim());
    const attendees = [...new Set(guestEmails)].map(email => ({ email }));

    const requestBody = buildGcalEventBody({
      title: event.title,
      description: event.description || `Created by CalendAI for ${event.day}`,
      eventDate, startHour, startMinute, endHour, endMinute, timeZone,
      // Force popup reminders for notification/reminder events so the user gets a ping
      reminders: isReminderEvent
        ? { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] } // pops exactly at event start time
        : null,
      recurrenceRule: recurrenceRuleStr,
      attendees,
      // Callers opt in (personal booking links) — provider bookings such as
      // in-person appointments shouldn't carry a video link.
      // A booking whose guest left only a phone still gets one when the host
      // asked for it: the guest sees the link on the confirmation screen.
      addMeet: addMeet && (attendees.length > 0 || meetWithoutAttendees)
    });

    const { event: gcalEvent, meetLink } = await insertEventWithOptionalMeet(calendar, {
      requestBody,
      sendUpdates: attendees.length ? 'all' : 'none',
    });

    const gcalEventId = gcalEvent.id || null;
    // Remembered on the CalendAI event, so later edits, moves and deletions
    // reach this Google event too (services/googleEventSync.js).
    if (gcalEventId) event.googleEventId = gcalEventId;
    return { success: true, eventId: gcalEventId, meetLink };
  } catch (error) {
    // Log but never crash - event is already saved locally
    console.error('Google Calendar sync failed (non-fatal):', error.message);
    if (error.code === 401 || error.code === 403) {
      console.warn('Google token may be expired for user:', userId);
    }
    return { success: false, error: error.message, eventId: null };
  }
}

// POST /api/add-to-google-calendar - Add an event to the user's Google Calendar
app.post('/api/add-to-google-calendar', async (req, res) => {
  // Support both session-based auth (Google OAuth) and JWT token auth (email/password)
  let accessToken = null;

  // 1. Try JWT Bearer token auth first
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      if (decoded && decoded.id) {
        // Look up the user's Google access token from MongoDB
        const user = await User.findById(decoded.id).catch(() => null);
        if (user && user.googleAccessToken) {
          accessToken = user.googleAccessToken;
        }
      }
    } catch (err) {
      // Invalid token - fall through to session check
    }
  }

  // 2. Fall back to session-based auth (passport / Google OAuth)
  if (!accessToken) {
    if (req.isAuthenticated && req.isAuthenticated() && req.session.passport?.user?.accessToken) {
      accessToken = req.session.passport.user.accessToken;
    }
  }

  if (!accessToken) {
    return res.status(401).json({ error: 'User not authenticated or Google Calendar token missing.' });
  }

  const { event, location } = req.body;
  if (!event || !event.title || !event.startTime || !event.day) {
    return res.status(400).json({ error: 'Invalid event data provided.' });
  }

  const locationId = location || DEFAULT_LOCATION_ID;
  const locData = resolveUserLocation(locationId);
  const timeZone = locData.timezone;

  // Look up the full user from MongoDB to get refresh_token for auto-refresh
  let user = null;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      if (decoded && decoded.id) {
        user = await User.findById(decoded.id).catch(() => null);
      }
    } catch (err) {
      // fall through
    }
  }
  if (!user && req.isAuthenticated && req.isAuthenticated()) {
    const sessionUser = req.session?.passport?.user;
    if (sessionUser?._id) {
      user = await User.findById(sessionUser._id).catch(() => null);
    }
  }

  if (!user) {
    // Fallback: create a plain OAuth2 client with just the access token
    const oauth2Client = new google.auth.OAuth2();
    oauth2Client.setCredentials({ access_token: accessToken });
    const calendar = google.calendar({ version: 'v3', auth: oauth2Client });
    // ... rest of the logic would use this fallback
    return res.status(401).json({ error: 'User not found in database. Cannot sync to Google Calendar.' });
  }

  // Use the same createOAuth2ClientWithRefresh function that handles auto-refresh
  const oauth2Client = await createOAuth2ClientWithRefresh(user);
  const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

  const dayMap = { Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6 };
  const targetDay = dayMap[event.day];
  if (targetDay === undefined) {
    return res.status(400).json({ error: 'Invalid day for Google Calendar event.' });
  }

  // CRITICAL TIMEZONE FIX: If the event has a targetDate, use that exact date
  // instead of calculating the "next occurrence" of the day.
  let eventDate;
  if (event.targetDate) {
    const td = event.targetDate instanceof Date ? event.targetDate : new Date(event.targetDate);
    if (!isNaN(td.getTime())) {
      eventDate = new Date(td.getFullYear(), td.getMonth(), td.getDate());
    } else {
      const today = new Date();
      eventDate = new Date(today);
      eventDate.setDate(today.getDate() + (targetDay + 7 - today.getDay()) % 7);
    }
  } else {
    const today = new Date();
    eventDate = new Date(today);
    eventDate.setDate(today.getDate() + (targetDay + 7 - today.getDay()) % 7);
  }

  const [startHour, startMinute] = event.startTime.match(/\d+/g).map(Number);
  const [endHour, endMinute] = event.endTime.match(/\d+/g).map(Number);
  const startIsPM = event.startTime.includes('PM');
  const endIsPM = event.endTime.includes('PM');

  // Convert to 24-hour format (CRITICAL: formatDateTimeWithTimezone expects hours in 0-23, not 12-hour)
  const startHour24 = (startIsPM && startHour !== 12) ? startHour + 12 : (startHour === 12 && !startIsPM ? 0 : startHour);
  const endHour24 = (endIsPM && endHour !== 12) ? endHour + 12 : (endHour === 12 && !endIsPM ? 0 : endHour);

  const startDateTime = new Date(eventDate.setHours(startHour24, startMinute, 0, 0));
  const endDateTime = new Date(eventDate.setHours(endHour24, endMinute, 0, 0));

  // Build RRULE for recurring events
  let recurrenceRule = null;
  if (event.recurrence) {
    switch (event.recurrence) {
      case 'daily':
        recurrenceRule = 'RRULE:FREQ=DAILY';
        break;
      case 'weekly':
        recurrenceRule = 'RRULE:FREQ=WEEKLY';
        break;
      case 'monthly':
        recurrenceRule = 'RRULE:FREQ=MONTHLY';
        break;
      case 'yearly':
        recurrenceRule = 'RRULE:FREQ=YEARLY';
        break;
      case 'forever':
        recurrenceRule = 'RRULE:FREQ=DAILY';
        break;
    }
  }

  try {
    const isReminderEvent = event.isReminder === true || event.eventType === 'reminder' || event.eventType === 'notification';
    const requestBody = buildGcalEventBody({
      title: event.title,
      eventDate, startHour: startHour24, startMinute, endHour: endHour24, endMinute, timeZone,
      // Force popup reminders for notification/reminder events so the user gets a ping
      reminders: isReminderEvent
        ? { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] } // pops exactly at event start time
        : null,
      // Attach RRULE to recurring events
      recurrenceRule
    });

    const gcalEvent = await calendar.events.insert({
      calendarId: 'primary',
      requestBody,
    });
    res.json({ ok: true, message: 'Event added to Google Calendar!', link: gcalEvent.data.htmlLink });
  } catch (error) {
    console.error('Error adding event to Google Calendar:', error);
    res.status(500).json({ error: 'Failed to add event to Google Calendar.' });
  }
});

// POST /api/reschedule
app.post('/api/reschedule', aiLimiter, async (req, res) => {

  const { reason, customText } = req.body;
  const effectiveReason = reason || customText || '';
  if (!effectiveReason.trim()) {
    return res.status(400).json({ error: 'Reason or customText is required.' });
  }

  try {
    const userId = getUserId(req);
    
    // ── PAYG CREDIT CHECK: Block if user has no AI credits left ──
    const creditCheck = await checkAICredits(userId);
    if (!creditCheck.allowed) {
      return res.status(creditCheck.status || 402).json({ error: creditCheck.error });
    }
    
    const currentSchedule = getUserSchedule(userId);
    const result = await rescheduleWithGemini(currentSchedule, effectiveReason);

    const { remainingCredits } = await deductAICredit(userId, result.usage, result.modelName || 'claude-haiku-5-5', 'reschedule', effectiveReason);
    // Save to MongoDB for logged-in users
    if (mongoose.Types.ObjectId.isValid(userId)) {
      await saveScheduleToMongo(userId, result.newSchedule);
    }
    userSchedules.set(userId, result.newSchedule);
    saveSchedulesNow();

    res.json({
      summary: result.summary,
      newSchedule: result.newSchedule,
      aiCredits: remainingCredits
    });
  } catch (error) {
    console.error('Gemini reschedule failed, using fallback:', error.message);
    if (error.status) return res.status(error.status).json({ error: error.message });
    // Fallback: extract delay minutes from text and use mathematical shift
    try {
      const userId = getUserId(req);
      const currentSchedule = getUserSchedule(userId);

      // Try to extract delay minutes from the reason text
      const delayMatch = effectiveReason.match(/(\d+)\s*(דקות|דקה|minutes|minute|min)/i);
      const delayMinutes = delayMatch ? parseInt(delayMatch[1], 10) : 30;

      const result = shiftScheduleForward(currentSchedule, delayMinutes);

      // Save to MongoDB for logged-in users
      if (mongoose.Types.ObjectId.isValid(userId)) {
        await saveScheduleToMongo(userId, result.newSchedule);
      }
      userSchedules.set(userId, result.newSchedule);
      saveSchedulesNow();

      res.json({
        summary: result.summary,
        newSchedule: result.newSchedule,
        fallback: true
      });
    } catch (fallbackError) {
      console.error('Fallback also failed:', fallbackError.message);
      res.status(500).json({ error: 'Failed to reschedule. Please try again.' });
    }
  }
});

app.post('/api/reschedule/shift', async (req, res) => {
  const { delayMinutes } = req.body;
  if (!delayMinutes || delayMinutes < 1) {
    return res.status(400).json({ error: 'delayMinutes is required and must be positive.' });
  }

  try {
    const userId = getUserId(req);
    const currentSchedule = getUserSchedule(userId);
    const result = shiftScheduleForward(currentSchedule, delayMinutes);

    userSchedules.set(userId, result.newSchedule);
    saveSchedulesNow();
    
    // Save to MongoDB for logged-in users
    if (mongoose.Types.ObjectId.isValid(userId)) {
      await saveScheduleToMongo(userId, result.newSchedule);
    }

    res.json({
      summary: result.summary,
      newSchedule: result.newSchedule
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to shift schedule.' });
  }
});

app.post('/api/reschedule/merge-gaps', async (req, res) => {
  try {
    const userId = getUserId(req);
    const currentSchedule = getUserSchedule(userId);
    const result = mergeGaps(currentSchedule);

    if (result.totalMergedMinutes > 0) {
      userSchedules.set(userId, result.newSchedule);
      saveSchedulesNow();
      
      // Save to MongoDB for logged-in users
      if (mongoose.Types.ObjectId.isValid(userId)) {
        await saveScheduleToMongo(userId, result.newSchedule);
      }
    }

    res.json({
      summary: result.summary,
      newSchedule: result.totalMergedMinutes > 0 ? result.newSchedule : currentSchedule,
      gaps: result.gaps || [],
      totalMergedMinutes: result.totalMergedMinutes || 0
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to merge gaps.' });
  }
});

function addBreaksBetweenEvents(schedule) {
  const todayName = getTodayDayName();
  const newSchedule = JSON.parse(JSON.stringify(schedule));
  const todayEvents = newSchedule[todayName] || [];
  
  if (todayEvents.length < 2) {
    return { newSchedule, summary: 'אין מספיק אירועים להוספת הפסקות.' };
  }
  
  const currentMin = getCurrentMinutes();
  
  const sorted = todayEvents
    .map((e, idx) => ({ ...e, originalIndex: idx }))
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  
  let shiftAccumulated = 0;
  let breaksAdded = 0;
  
  for (let i = 0; i < sorted.length - 1; i++) {
    const current = sorted[i];
    const next = sorted[i + 1];
    
    const currentEnd = timeToMinutes(current.endTime);
    const nextStart = timeToMinutes(next.startTime);
    
    if (currentEnd === null || nextStart === null) continue;
    
    // Apply any accumulated shift from previous iterations
    const adjustedCurrentEnd = currentEnd + shiftAccumulated;
    const adjustedNextStart = nextStart + shiftAccumulated;
    
    // Only process future events
    if (adjustedCurrentEnd < currentMin) continue;
    
    const gap = adjustedNextStart - adjustedCurrentEnd;
    
    if (gap < 10) {
      // Need to push the next event forward to create a 10-minute break
      const neededShift = 10 - gap;
      shiftAccumulated += neededShift;
      breaksAdded++;
    }
  }
  
  if (shiftAccumulated === 0) {
    return { newSchedule, summary: 'כל האירועים כבר עם הפסקה של 10 דקות לפחות.' };
  }
  
  // Apply the accumulated shift to all events from the first shifted one onward
  let appliedShift = 0;
  for (let i = 0; i < sorted.length; i++) {
    const event = sorted[i];
    const oldStart = timeToMinutes(event.startTime);
    const oldEnd = timeToMinutes(event.endTime);
    if (oldStart === null || oldEnd === null) continue;
    
    if (i > 0) {
      const prevEnd = timeToMinutes(sorted[i - 1].endTime);
      if (prevEnd !== null && oldStart < prevEnd + 10) {
        // This event needs to be shifted
        const gap = oldStart - prevEnd;
        const neededShift = 10 - gap;
        appliedShift += neededShift;
      }
    }
    
    if (appliedShift > 0) {
      event.startTime = minutesToTime(oldStart + appliedShift);
      event.endTime = minutesToTime(oldEnd + appliedShift);
    }
  }
  
  newSchedule[todayName] = sorted.sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  syncTodayWithCurrentDay(newSchedule);
  
  return {
    newSchedule,
    summary: `הוספתי ${breaksAdded} הפסקות של 10 דקות בין האירועים להיום.`,
    breaksAdded
  };
}

function postponeUncompletedToTomorrow(schedule) {
  const todayName = getTodayDayName();
  const newSchedule = JSON.parse(JSON.stringify(schedule));
  const todayEvents = newSchedule[todayName] || [];
  
  if (todayEvents.length === 0) {
    return { newSchedule, summary: 'אין אירועים להיום לדחות.' };
  }
  
  const currentMin = getCurrentMinutes();
  
  // Find tomorrow's day name
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const todayIndex = dayNames.indexOf(todayName);
  const tomorrowName = dayNames[(todayIndex + 1) % 7];
  
  // Find events that are past their start time or currently happening
  const uncompletedEvents = todayEvents.filter(event => {
    const eventStart = timeToMinutes(event.startTime);
    return eventStart !== null && eventStart <= currentMin;
  });
  
  if (uncompletedEvents.length === 0) {
    return { newSchedule, summary: 'אין משימות שלא בוצעו לדחות למחר.' };
  }
  
  // Remove uncompleted events from today
  newSchedule[todayName] = todayEvents.filter(event => {
    const eventStart = timeToMinutes(event.startTime);
    return eventStart === null || eventStart > currentMin;
  });
  
  // Schedule them tomorrow starting at 09:00 AM
  let cursor = 9 * 60; // 09:00 AM
  const tomorrowEvents = newSchedule[tomorrowName] || [];
  
  // Find the latest end time of existing tomorrow events
  for (const ev of tomorrowEvents) {
    const evEnd = timeToMinutes(ev.endTime);
    if (evEnd !== null && evEnd > cursor) {
      cursor = evEnd;
    }
  }
  
  const postponedEvents = [];
  for (const event of uncompletedEvents) {
    const duration = timeToMinutes(event.endTime) - timeToMinutes(event.startTime);
    const eventDuration = duration > 0 ? duration : 60;
    
    const newStart = cursor;
    const newEnd = cursor + eventDuration;
    
    const postponedEvent = {
      ...event,
      day: tomorrowName,
      startTime: minutesToTime(newStart),
      endTime: minutesToTime(newEnd)
    };
    
    tomorrowEvents.push(postponedEvent);
    postponedEvents.push(postponedEvent);
    cursor = newEnd + 10; // Add 10 min gap between postponed events
  }
  
  newSchedule[tomorrowName] = tomorrowEvents;
  syncTodayWithCurrentDay(newSchedule);
  
  return {
    newSchedule,
    summary: `דחיתי ${postponedEvents.length} משימות שלא בוצעו למחר (${tomorrowName}) החל מ-09:00.`,
    postponedCount: postponedEvents.length,
    tomorrowName
  };
}

app.post('/api/reschedule/add-breaks', async (req, res) => {
  try {
    const userId = getUserId(req);
    const currentSchedule = getUserSchedule(userId);
    const result = addBreaksBetweenEvents(currentSchedule);

    if (result.breaksAdded > 0) {
      userSchedules.set(userId, result.newSchedule);
      saveSchedulesNow();
      if (mongoose.Types.ObjectId.isValid(userId)) {
        await saveScheduleToMongo(userId, result.newSchedule);
      }
    }

    res.json({
      summary: result.summary,
      newSchedule: result.breaksAdded > 0 ? result.newSchedule : currentSchedule,
      breaksAdded: result.breaksAdded || 0
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to add breaks.' });
  }
});

app.post('/api/reschedule/postpone-tomorrow', async (req, res) => {
  try {
    const userId = getUserId(req);
    const currentSchedule = getUserSchedule(userId);
    const result = postponeUncompletedToTomorrow(currentSchedule);

    if (result.postponedCount > 0) {
      userSchedules.set(userId, result.newSchedule);
      saveSchedulesNow();
      if (mongoose.Types.ObjectId.isValid(userId)) {
        await saveScheduleToMongo(userId, result.newSchedule);
      }
    }

    res.json({
      summary: result.summary,
      newSchedule: result.postponedCount > 0 ? result.newSchedule : currentSchedule,
      postponedCount: result.postponedCount || 0,
      tomorrowName: result.tomorrowName
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to postpone tasks.' });
  }
});

app.get('/api/reschedule/gaps', (req, res) => {
  try {
    const userId = getUserId(req);
    const currentSchedule = getUserSchedule(userId);
    const gaps = findGapsInSchedule(currentSchedule);

    res.json({
      gaps,
      gapCount: gaps.length,
      hasGaps: gaps.length > 0
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to check gaps.' });
  }
});

app.put('/api/schedule', async (req, res) => {
  const { schedule } = req.body;
  if (!schedule) {
    return res.status(400).json({ error: 'schedule is required.' });
  }
  const userId = getUserId(req);
  if (mongoose.Types.ObjectId.isValid(userId)) {
    try {
      await saveScheduleToMongo(userId, schedule);
    } catch (error) {
      return res.status(503).json({ error: 'Could not persist the schedule.' });
    }
  }
  userSchedules.set(userId, schedule);
  saveSchedulesNow();
  
  res.json({ ok: true, message: 'Schedule restored.' });
});

app.get('/api/schedule', async (req, res) => {
  const userId = getUserId(req);
  
  // For logged-in users, try to load schedule from MongoDB first
  if (mongoose.Types.ObjectId.isValid(userId)) {
    try {
      const user = await User.findById(userId);
      if (user && user.schedule) {
        const schedule = JSON.parse(JSON.stringify(user.schedule));
        // Older one-off events saved without a date repeated every week; pin
        // each to its date once and save, so every reader sees the fix.
        const pinned = pinUndatedOneOffs(schedule, getTodayIso());
        syncTodayWithCurrentDay(schedule);
        if (pinned > 0) {
          try {
            await User.updateOne(
              { _id: userId, scheduleRevision: user.scheduleRevision },
              { $set: { schedule }, $inc: { scheduleRevision: 1 } }
            );
          } catch (saveErr) {
            console.error('Failed to save dated one-off events:', saveErr.message);
          }
        }
        // Update the in-memory cache with MongoDB data
        userSchedules.set(userId, schedule);
        return res.json({ schedule });
      }
    } catch (err) {
      console.error('Failed to load schedule from MongoDB:', err.message);
    }
  }
  
  const schedule = getUserSchedule(userId);
  syncTodayWithCurrentDay(schedule);
  res.json({ schedule });
});

app.get('/api/schedule/expanded', (req, res) => {
  const userId = getUserId(req);
  const schedule = getUserSchedule(userId);
  
  const year = parseInt(req.query.year) || new Date().getFullYear();
  const view = req.query.view || 'month';
  
  if (view === 'year') {
    const allEvents = expandEventsForYear(schedule, year);
    return res.json({ events: allEvents, year, view: 'year' });
  }
  
  const month = parseInt(req.query.month) !== undefined ? parseInt(req.query.month) : new Date().getMonth();
  const monthEvents = [];
  const expandedDailyKeys = new Set();
  
  for (const dayKey of Object.keys(schedule)) {
    if (dayKey === 'Today') continue;
    const dayEvents = schedule[dayKey] || [];
    for (const event of dayEvents) {
      let expanded;
      if (event.recurrence === 'daily') {
        const dailyKey = getDailyEventKey(event);
        if (expandedDailyKeys.has(dailyKey)) continue;
        expandedDailyKeys.add(dailyKey);
        expanded = expandDailyEventForMonth(event, year, month);
      } else {
        expanded = expandEventForMonth(event, year, month);
      }
      monthEvents.push(...expanded);
    }
  }
  
  res.json({ events: monthEvents, year, month, view: 'month' });
});

app.delete('/api/schedule/clear', async (req, res) => {
  const userId = getUserId(req);
  userSchedules.set(userId, getDefaultSchedule());
  saveSchedulesNow();
  
  // Save to MongoDB for logged-in users
  if (mongoose.Types.ObjectId.isValid(userId)) {
    // Clearing CalendAI never empties the user's Google calendar.
    await saveScheduleToMongo(userId, getDefaultSchedule(), { syncGoogle: false });
  }
  
  res.json({ ok: true, message: 'Schedule cleared.' });
});

app.delete('/api/schedule/event', async (req, res) => {
  const { day, index } = req.body;
  if (!day || index === undefined) {
    return res.status(400).json({ error: 'day and index are required.' });
  }
  const userId = getUserId(req);
  const schedule = getUserSchedule(userId);
  if (schedule[day] && schedule[day][index]) {
    schedule[day].splice(index, 1);
    saveSchedulesNow();
    
    // Save to MongoDB for logged-in users
    if (mongoose.Types.ObjectId.isValid(userId)) {
      await saveScheduleToMongo(userId, schedule);
    }
    
    res.json({ ok: true });
  } else {
    res.status(404).json({ error: 'Event not found.' });
  }
});

// ──────────────────────────────────────────────
// 9c. AI Booking Smart Finder
// ──────────────────────────────────────────────

/**
 * POST /api/booking/ai-find-slot
 * Uses AI to analyze the host's schedule, find gaps, suggest merging tasks,
 * or propose alternative times for a guest booking.
 */
app.post('/api/booking/ai-find-slot', aiLimiter, async (req, res) => {
  try {
    const { day, durationMinutes, guestName, preferences } = req.body;
    if (!day || !durationMinutes) {
      return res.status(400).json({ error: 'day and durationMinutes are required.' });
    }

    const userId = getUserId(req);
    const schedule = getUserSchedule(userId);
    const todayName = getTodayDayName();
    const actualDay = day === 'Today' ? todayName : day;
    const dayEvents = schedule[actualDay] || [];

    const freeSlots = findFreeSlotsForDay(schedule, actualDay, DEFAULT_LOCATION_ID);
    const suitableSlots = freeSlots.filter(s => s.durationMinutes >= durationMinutes);

    res.json({
      hasSuggestion: suitableSlots.length > 0,
      freeSlots: suitableSlots,
      suggestion: suitableSlots.length > 0
        ? null
        : { type: 'no_free_slot', message: 'No free slots available. Try another day.' },
      aiMessage: suitableSlots.length > 0
        ? `מצאתי ${suitableSlots.length} חלונות פנויים ביום ${actualDay}.`
        : `לא מצאתי חלונות פנויים ביום ${actualDay}. נסה יום אחר.`
    });

  } catch (error) {
    console.error('AI booking finder failed:', error);
    try {
      const userId = getUserId(req);
      const schedule = getUserSchedule(userId);
      const todayName = getTodayDayName();
      const actualDay = (req.body.day === 'Today' ? todayName : req.body.day) || todayName;
      const freeSlots = findFreeSlotsForDay(schedule, actualDay, DEFAULT_LOCATION_ID);
      const duration = parseInt(req.body.durationMinutes) || 30;
      const suitableSlots = freeSlots.filter(s => s.durationMinutes >= duration);
      return res.json({
        hasSuggestion: suitableSlots.length > 0,
        freeSlots: suitableSlots,
        suggestion: null,
        aiMessage: suitableSlots.length > 0
          ? `מצאתי ${suitableSlots.length} חלונות פנויים ביום ${actualDay}.`
          : `לא מצאתי חלונות פנויים ביום ${actualDay}. נסה יום אחר.`
      });
    } catch (fallbackErr) {
      res.status(500).json({ error: 'Failed to analyze schedule for booking.' });
    }
  }
});

// ──────────────────────────────────────────────
// 9d. Dynamic Booking Link Endpoints
// ──────────────────────────────────────────────

/**
 * POST /api/booking/create-link
 * Creates a dynamic booking link with specific time slots and duration.
 * Returns a unique ID that can be used in the URL for guest booking.
 * Supports two modes:
 *   1. Multi-slot (legacy): { slots: [{hour,minute}], day, duration }
 *   2. Locked time (new):   { startTime, endTime, meetingType, day, duration }
 */
app.post('/api/booking/create-link', async (req, res) => {
  try {
    const { subject, duration, slots, day, hostName, startTime, endTime, meetingType, guestTimezone, locationId, inviteeContact, groupSize, addMeet, note, friendUserIds } = req.body;
    let { date } = req.body;
    
    // Determine if this is a locked (single exact time) or multi-slot booking
    const isLocked = !!(startTime && endTime);
    
    if (!isLocked && (!slots || !Array.isArray(slots) || slots.length === 0)) {
      return res.status(400).json({ error: 'Either slots array or startTime/endTime are required.' });
    }
    if (!isLocked && slots.length > 30) {
      return res.status(400).json({ error: 'Offer at most 30 time slots.' });
    }
    // Slots may each carry their own date, so one link can offer times on
    // several days. Every dated slot must be a real, non-Shabbat ISO date.
    const isIsoDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    const slotDates = !isLocked ? slots.map(s => (s && s.date != null ? s.date : null)) : [];
    if (slotDates.some(d => d !== null && !isIsoDate(d))) {
      return res.status(400).json({ error: 'Each slot date must be a valid ISO date (YYYY-MM-DD).' });
    }
    if (!date && slotDates.some(Boolean)) date = slotDates.filter(Boolean).sort()[0];
    const contact = detectContact(typeof inviteeContact === 'string' ? inviteeContact.slice(0, 200) : '');
    if (!Number.isInteger(Number(duration)) || Number(duration) < 1 || Number(duration) > 1440 || (!date && !day)) {
      return res.status(400).json({ error: 'duration and an ISO date are required.' });
    }
    const hostId = getAuthenticatedUserId(req);
    if (!hostId || !mongoose.Types.ObjectId.isValid(hostId)) {
      return res.status(401).json({ error: 'Sign in to create a booking link.' });
    }
    if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date)) {
      return res.status(400).json({ error: 'date must be a valid ISO date (YYYY-MM-DD).' });
    }

    const host = await User.findById(hostId).select('displayName email googleAccessToken').lean();
    if (!host) return res.status(401).json({ error: 'Host account not found.' });
    const bookingId = `dyn_${crypto.randomBytes(18).toString('hex')}`;
    const validDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const bookingDay = date ? ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(`${date}T00:00:00Z`).getUTCDay()] : day;
    if (!validDays.includes(bookingDay)) return res.status(400).json({ error: 'A valid day is required.' });
    // Shabbat: a Saturday time must start at motzei Shabbat or later.
    const shabbatLocation = currentShabbatLocation();
    const offeredStarts = isLocked
      ? [{ day: bookingDay, date: date || null, startMin: timeToMinutes(startTime) }]
      : slots.map(s => {
          const slotDate = s.date || date || null;
          return { day: slotDate ? dayNameOfIso(slotDate) : bookingDay, date: slotDate, startMin: Number(s.hour) * 60 + Number(s.minute) };
        });
    if (offeredStarts.some(o => shabbatService.isShabbatDay(o.day) && shabbatService.isShabbatSlot({ date: o.date || undefined, dayName: o.day, startMin: o.startMin, location: shabbatLocation }))) {
      const satDate = (offeredStarts.find(o => shabbatService.isShabbatDay(o.day)) || {}).date;
      return res.status(400).json({ error: `On Saturday only times from motzei Shabbat (${shabbatService.motzashStartClock(satDate || undefined, shabbatLocation)}) can be offered.`, code: 'shabbat' });
    }
    if (isLocked && (timeToMinutes(startTime) === null || timeToMinutes(endTime) === null || timeToMinutes(endTime) <= timeToMinutes(startTime))) {
      return res.status(400).json({ error: 'Invalid locked booking time range.' });
    }
    if (!isLocked && (!slots.every(s => Number.isInteger(Number(s.hour)) && Number(s.hour) >= 0 && Number(s.hour) <= 23 && Number.isInteger(Number(s.minute)) && Number(s.minute) >= 0 && Number(s.minute) <= 59))) {
      return res.status(400).json({ error: 'Invalid booking slot.' });
    }

    const bookingData = {
      bookingId,
      hostId,
      hostName: hostName || host.displayName || host.email || 'Host',
      subject: subject || 'Meeting',
      note: typeof note === 'string' ? note.trim().slice(0, 300) : '',
      meetingType: meetingType || null,
      duration,
      day: bookingDay,
      date: date || null,
      isLocked,
      startTime: isLocked ? startTime : null,
      endTime: isLocked ? endTime : null,
      guestTimezone: guestTimezone || null,
      locationId: locationId || DEFAULT_LOCATION_ID,
      // Slot hours are wall-clock times in the host's zone; guests convert from it.
      hostTimezone: getRequestTimeZone(req) || resolveLocation(locationId || DEFAULT_LOCATION_ID).timezone,
      slots: isLocked 
        ? [] 
        : slots.map((s, i) => ({ hour: s.hour, minute: s.minute, ...(slotDates[i] ? { date: slotDates[i] } : {}), ...(s.busy === true ? { offeredBusy: true } : {}), booked: false })),
      inviteeContact: contact.type ? contact.value : null,
      inviteeContactType: contact.type,
      // A locked (single exact time) link has nothing for a group to choose between.
      groupSize: isLocked ? 1 : normalizeGroupSize(groupSize),
      // Google Meet on the confirmed meeting: on unless the host turned it off.
      addMeet: addMeet !== false,
      status: 'active'
    };
    const booking = await Booking.create(bookingData);

    const link = `${CLIENT_URL}/book/${bookingId}`;

    // Friends the host ticked from the friends list get the link as a push.
    if (Array.isArray(friendUserIds) && friendUserIds.length) {
      await require('./services/friendMeetingPing').pingFriendsAboutMeeting({
        Friendship: require('./models/Friendship'), notifyUser: require('./services/userNotify').notifyUser,
        hostId, hostName: bookingData.hostName, friendUserIds, subject: bookingData.subject, bookingId
      });
    }

    res.json({
      ok: true, bookingId, link, booking: booking.toObject(),
      // A Meet link is made through the host's Google Calendar when the time is set.
      meet: { requested: bookingData.addMeet, available: !!host.googleAccessToken }
    });
  } catch (err) {
    console.error('Create booking link error:', err);
    res.status(500).json({ error: 'Failed to create booking link.' });
  }
});

/**
 * GET /api/booking-links/awaiting-choice
 * The host's one-on-one links where the friend marked several times and the
 * host still has to choose one. Only times still open are listed.
 */
app.get('/api/booking-links/awaiting-choice', async (req, res) => {
  try {
    const hostId = getAuthenticatedUserId(req);
    if (!hostId || !mongoose.Types.ObjectId.isValid(hostId)) return res.status(401).json({ error: 'Sign in first.' });
    const bookings = await Booking.find({ hostId, status: 'active', isLocked: { $ne: true }, groupSize: { $lte: 1 }, 'responses.0': { $exists: true } })
      .sort({ updatedAt: -1 }).limit(20).lean();
    const host = bookings.length ? await User.findById(hostId).select('schedule').lean().catch(() => null) : null;
    const items = bookings.map(b => {
      const answer = b.responses[0];
      const marked = new Set((answer.slotIndexes || []).map(Number));
      const times = openSlots(b, { schedule: host && host.schedule })
        .filter(s => marked.has(s.index))
        .map(s => ({ index: s.index, date: s.date || b.date || null, hour: s.hour, minute: s.minute }));
      return { bookingId: b.bookingId, subject: b.subject, duration: b.duration, guestName: answer.name, times };
    });
    res.json({ ok: true, items });
  } catch (err) {
    console.error('Awaiting-choice error:', err);
    res.status(500).json({ error: 'Failed to load answers.' });
  }
});

/**
 * GET /api/booking-links/pending
 * The host's "open meetings": links they sent that are still waiting, one-on-one
 * and group. For each, who answered and every time still ahead with how many
 * people marked it. The host can set one now (POST /choose) or close the link.
 */
app.get('/api/booking-links/pending', async (req, res) => {
  try {
    const hostId = getAuthenticatedUserId(req);
    if (!hostId || !mongoose.Types.ObjectId.isValid(hostId)) return res.status(401).json({ error: 'Sign in first.' });
    const bookings = await Booking.find({ hostId, status: 'active', isLocked: { $ne: true } })
      .sort({ createdAt: -1 }).limit(30).lean();
    const host = bookings.length ? await User.findById(hostId).select('schedule').lean().catch(() => null) : null;
    // Each link's times say when a friend marked them on another open link.
    const held = heldTimes(bookings);
    const items = bookings
      .map(b => ({
        bookingId: b.bookingId,
        link: `${CLIENT_URL}/book/${b.bookingId}`,
        subject: b.subject,
        duration: b.duration,
        createdAt: b.createdAt,
        ...pendingSummary(b, { schedule: host && host.schedule, held })
      }))
      // A link whose times all passed, with nobody answering, is just stale.
      .filter(item => item.times.length > 0 || item.responded > 0 || item.declines.length > 0);
    res.json({ ok: true, items });
  } catch (err) {
    console.error('Pending links error:', err);
    res.status(500).json({ error: 'Failed to load open meetings.' });
  }
});

/**
 * GET /api/booking-links/upcoming
 * Meetings already set through the host's links (shown under "open meetings",
 * so a meeting doesn't just vanish from the meet screen once it is set).
 * Read from the host's calendar: each event that came from a link, today or
 * later and not over yet, with who it is with, who got an email invite and
 * its Google Meet link. A meeting the host deleted from the calendar is gone.
 */
app.get('/api/booking-links/upcoming', async (req, res) => {
  try {
    const hostId = getAuthenticatedUserId(req);
    if (!hostId || !mongoose.Types.ObjectId.isValid(hostId)) return res.status(401).json({ error: 'Sign in first.' });
    const host = await User.findById(hostId).select('schedule').lean().catch(() => null);
    const schedule = host && host.schedule && typeof host.schedule === 'object' ? host.schedule : {};
    const timeZone = 'Asia/Jerusalem';
    const now = new Date();
    const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const hm = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now).split(':').map(Number);
    const nowMin = hm[0] * 60 + hm[1];
    const seen = new Set();
    const items = [];
    for (const [day, events] of Object.entries(schedule)) {
      if (day === 'Today' || !Array.isArray(events)) continue;
      for (const ev of events) {
        if (!ev || !ev.bookingId || !ev.targetDate || seen.has(ev.bookingId)) continue;
        const date = (ev.targetDate instanceof Date ? ev.targetDate.toISOString() : String(ev.targetDate)).slice(0, 10);
        const start = timeToMinutes(ev.startTime);
        const end = timeToMinutes(ev.endTime);
        if (start === null || date < todayIso) continue;
        if (date === todayIso && (end !== null ? end : start) <= nowMin) continue;
        seen.add(ev.bookingId);
        const emails = [ev.guestEmail, ...(Array.isArray(ev.guestEmails) ? ev.guestEmails : [])]
          .filter(e => typeof e === 'string' && e.trim());
        items.push({
          bookingId: ev.bookingId,
          title: ev.title,
          guestName: ev.guestName || '',
          date,
          start,
          end,
          meetLink: typeof ev.meetLink === 'string' && /^https:\/\//.test(ev.meetLink) ? ev.meetLink : null,
          invitedByEmail: [...new Set(emails.map(e => e.trim()))]
        });
      }
    }
    items.sort((a, b) => (a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1));
    res.json({ ok: true, items: items.slice(0, 20) });
  } catch (err) {
    console.error('Upcoming links error:', err);
    res.status(500).json({ error: 'Failed to load set meetings.' });
  }
});

/**
 * POST /api/booking-links/:id/choose  { slotIndex, allowBusy? }
 * The host sets the meeting now, even if not everyone answered: one-on-one,
 * one of the times the friend marked; group, any time still ahead (everyone
 * who answered is invited). Booked like a normal confirm (calendar, Google
 * invite, Meet link). A time that clashes with the host's schedule needs
 * allowBusy (the app asks first): without it the answer is 409 code 'busy'.
 */
app.post('/api/booking-links/:id/choose', async (req, res) => {
  let claimed = false;
  const state = {};
  try {
    const { id } = req.params;
    const hostId = getAuthenticatedUserId(req);
    if (!hostId || !mongoose.Types.ObjectId.isValid(hostId)) return res.status(401).json({ error: 'Sign in first.' });
    const slotIndex = Number(req.body && req.body.slotIndex);
    const allowBusy = !!(req.body && req.body.allowBusy === true);
    const booking = await Booking.findOne({ bookingId: id }).lean();
    if (!booking || String(booking.hostId) !== String(hostId)) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.status !== 'active') return res.status(409).json({ error: 'This meeting is already set.' });
    if (booking.isLocked) return res.status(400).json({ error: 'This link has one fixed time.' });
    const responses = Array.isArray(booking.responses) ? booking.responses : [];
    if (!responses.length) return res.status(400).json({ error: 'Nobody answered this link yet.' });
    const oneOnOne = normalizeGroupSize(booking.groupSize) <= 1;
    if (oneOnOne && (!Number.isInteger(slotIndex) || !(responses[0].slotIndexes || []).map(Number).includes(slotIndex))) {
      return res.status(400).json({ error: 'Pick one of the times your friend marked.' });
    }
    const host = await User.findById(hostId).select('schedule').lean().catch(() => null);
    const time = pendingSummary(booking, { schedule: host && host.schedule }).times.find(t => t.index === slotIndex);
    if (!time) return res.status(400).json({ error: 'This time has passed or was already booked.' });
    if (time.busy && !time.offeredBusy && !allowBusy) {
      return res.status(409).json({ error: 'This time is busy in your calendar.', code: 'busy' });
    }
    const claimedBooking = await Booking.findOneAndUpdate(
      { bookingId: id, status: 'active' },
      { $set: { status: 'processing' } },
      { new: true }
    ).lean();
    if (!claimedBooking) return res.status(409).json({ error: 'This booking has already been claimed.' });
    claimed = true;
    const members = claimedBooking.responses || [];
    const guest = oneOnOne
      ? { name: members[0].name, email: members[0].email || '', phone: members[0].phone || '', notes: members[0].notes || '' }
      : {
          name: members.map(m => m.name).join(', ').slice(0, 300),
          email: '',
          attendeeEmails: members.map(m => m.email).filter(Boolean),
          phone: members.map(m => m.phone).filter(Boolean).join(', ').slice(0, 200),
          notes: ''
        };
    const result = await finalizeClaimedBooking(id, claimedBooking, slotIndex, guest, state, { allowBusy });
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('Host choose time error:', err);
    await rollbackClaimedBooking(req.params.id, state, claimed);
    res.status(err.status || 500).json({ error: err.message || 'Failed to book this time.' });
  }
});

/**
 * POST /api/booking-links/:id/group-size  { groupSize }
 * The host changes how many people the link is for, right after creating it
 * (so they need not start over). Only while nobody has answered yet.
 */
app.post('/api/booking-links/:id/group-size', async (req, res) => {
  try {
    const hostId = getAuthenticatedUserId(req);
    if (!hostId || !mongoose.Types.ObjectId.isValid(hostId)) return res.status(401).json({ error: 'Sign in first.' });
    const size = Number(req.body && req.body.groupSize);
    if (!Number.isInteger(size) || size < 1 || size > 20) return res.status(400).json({ error: 'groupSize must be 1 to 20.' });
    const updated = await Booking.findOneAndUpdate(
      { bookingId: req.params.id, hostId, status: 'active', isLocked: { $ne: true }, 'responses.0': { $exists: false } },
      { $set: { groupSize: size } },
      { new: true }
    ).lean();
    if (!updated) return res.status(409).json({ error: 'Someone already answered, or the link is closed.' });
    res.json({ ok: true, groupSize: normalizeGroupSize(updated.groupSize) });
  } catch (err) {
    console.error('Group size error:', err);
    res.status(500).json({ error: 'Failed to change the group size.' });
  }
});

/**
 * POST /api/booking-links/:id/cancel
 * The host closes a link that is still waiting. Friends who open it later
 * are told it was closed.
 */
app.post('/api/booking-links/:id/cancel', async (req, res) => {
  try {
    const hostId = getAuthenticatedUserId(req);
    if (!hostId || !mongoose.Types.ObjectId.isValid(hostId)) return res.status(401).json({ error: 'Sign in first.' });
    const closed = await Booking.findOneAndUpdate(
      { bookingId: req.params.id, hostId, status: 'active' },
      { $set: { status: 'cancelled' } },
      { new: true }
    ).lean();
    if (!closed) return res.status(404).json({ error: 'No open link found.' });
    res.json({ ok: true });
  } catch (err) {
    console.error('Cancel link error:', err);
    res.status(500).json({ error: 'Failed to close the link.' });
  }
});

/**
 * GET /api/booking/:id
 * Returns the booking data for a given dynamic booking ID.
 * Used by the guest view. Supports two modes:
 *   1. Locked time: returns isLocked=true + startTime/endTime/meetingType
 *   2. Multi-slot: returns slots array for guest to choose
 */
app.get('/api/booking/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const booking = await Booking.findOne({ bookingId: id }).lean();
    if (!booking) {
      return res.status(404).json({ error: 'Booking not found.' });
    }
    if (booking.status !== 'active') {
      // Say why, so the friend isn't left at a dead end: a one-on-one link
      // closes once someone picked a time (e.g. the first person in a group chat).
      const code = booking.status === 'processing' ? 'processing' : booking.status === 'cancelled' ? 'cancelled' : 'already-booked';
      return res.status(410).json({
        error: code === 'processing' ? 'This booking is being confirmed.' : code === 'cancelled' ? 'This link was closed by its sender.' : 'This meeting was already set.',
        code,
        hostName: booking.hostName || null,
        subject: booking.subject || null,
        groupSize: normalizeGroupSize(booking.groupSize)
      });
    }

    // Only times still open: not past, not clashing with something the host
    // added since, and (group links) still possible for everyone who answered.
    // Each keeps its index into booking.slots, which confirm/respond take.
    const host = booking.isLocked ? null : await User.findById(booking.hostId).select('schedule').lean().catch(() => null);
    // Times another friend already marked on the host's other open links are
    // left out too, so two people never get the same hour.
    const held = booking.isLocked ? [] : await loadHeldTimes(booking.hostId, booking.bookingId);
    // offeredBusy is the host's own business: the friend just sees a time.
    const availableSlots = booking.isLocked ? [] : openSlots(booking, { schedule: host && host.schedule, held }).map(({ offeredBusy, ...slot }) => slot);
    const group = normalizeGroupSize(booking.groupSize) > 1
      ? { ...groupStatus(booking, { schedule: host && host.schedule, held }), names: (booking.responses || []).map(r => r.name) }
      : null;
    // One-on-one link where the friend marked several times: the host picks one.
    const firstAnswer = normalizeGroupSize(booking.groupSize) <= 1 && Array.isArray(booking.responses) ? booking.responses[0] : null;
    const pendingHost = firstAnswer ? { count: (firstAnswer.slotIndexes || []).length } : null;

    res.json({
      ok: true,
      pendingHost,
      booking: {
        id: booking.bookingId,
        hostName: booking.hostName,
        subject: booking.subject,
        note: booking.note || '',
        meetingType: booking.meetingType || null,
        duration: booking.duration,
        day: booking.day,
        date: booking.date || null,
        isLocked: booking.isLocked || false,
        startTime: booking.isLocked ? booking.startTime : null,
        endTime: booking.isLocked ? booking.endTime : null,
        guestTimezone: booking.guestTimezone || null,
        locationId: booking.locationId || DEFAULT_LOCATION_ID,
        hostTimezone: booking.hostTimezone || resolveLocation(booking.locationId || DEFAULT_LOCATION_ID).timezone,
        createdAt: booking.createdAt,
        groupSize: normalizeGroupSize(booking.groupSize),
        addMeet: booking.addMeet !== false
      },
      group,
      slots: availableSlots
    });
  } catch (err) {
    console.error('Get booking error:', err);
    res.status(500).json({ error: 'Failed to get booking.' });
  }
});

/**
 * POST /api/booking/:id/confirm
 * Confirms a booking by a guest. Supports two modes:
 *   1. Locked time (isLocked=true): uses booking.startTime/endTime directly
 *   2. Multi-slot (isLocked=false): uses slotIndex to pick which slot
 */
const DAY_NAMES_FOR_BOOKING = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const formatTime12 = (h, m) => {
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
};

/**
 * Puts a claimed booking (status 'processing') on the host's calendar and
 * marks it completed. `guest` is { name, email, phone, notes } for a single
 * guest; group links pass every member's email in `attendeeEmails`.
 * `state` collects what was written so the caller can roll it back.
 */
async function finalizeClaimedBooking(id, bookingData, slotIndex, guest, state, { allowBusy = false } = {}) {
  const hostId = bookingData.hostId.toString();
  state.hostId = hostId;
  let startTimeStr, endTimeStr;
  if (bookingData.isLocked) {
    startTimeStr = bookingData.startTime;
    endTimeStr = bookingData.endTime;
  } else {
    const slot = bookingData.slots[Number(slotIndex)];
    if (!slot || slot.booked) throw Object.assign(new Error('This slot is already booked.'), { status: 409 });
    const endMinTotal = slot.hour * 60 + slot.minute + bookingData.duration;
    if (endMinTotal > 1440) throw Object.assign(new Error('Booking must end on the same day.'), { status: 400 });
    startTimeStr = formatTime12(slot.hour, slot.minute);
    endTimeStr = formatTime12(Math.floor(endMinTotal / 60), endMinTotal % 60);
  }

  const host = await User.findById(hostId);
  if (!host) throw Object.assign(new Error('Host account not found.'), { status: 404 });
  // A slot with its own date (multi-day links) decides the day; older links use the booking's.
  const chosenDate = (!bookingData.isLocked && bookingData.slots[Number(slotIndex)]?.date) || bookingData.date || null;
  const dayName = chosenDate ? DAY_NAMES_FOR_BOOKING[new Date(`${chosenDate}T00:00:00Z`).getUTCDay()] : bookingData.day;
  const startMinValue = timeToMinutes(startTimeStr);
  const endMinValue = timeToMinutes(endTimeStr);
  if (startMinValue === null || endMinValue === null || endMinValue <= startMinValue) throw Object.assign(new Error('Invalid booking time.'), { status: 400 });
  const schedule = host.schedule && typeof host.schedule === 'object' ? host.schedule : getDefaultSchedule();
  const observedRevision = Number(host.scheduleRevision || 0);
  const conflicts = (schedule[dayName] || []).filter(event => {
    if (chosenDate && event.targetDate && String(event.targetDate).slice(0, 10) !== chosenDate) return false;
    const existingStart = timeToMinutes(event.startTime);
    const existingEnd = timeToMinutes(event.endTime);
    return existingStart !== null && existingEnd !== null && startMinValue < existingEnd && endMinValue > existingStart;
  });
  // A time the host offered knowing it was busy, or chose anyway after a
  // warning, is booked on top of what is there.
  const offeredBusy = !bookingData.isLocked && !!bookingData.slots[Number(slotIndex)]?.offeredBusy;
  if (conflicts.length && !allowBusy && !offeredBusy) throw Object.assign(new Error('This time is no longer available.'), { status: 409 });

  const eventToPersist = {
    title: `${bookingData.subject} - ${guest.name}`,
    day: dayName,
    startTime: startTimeStr,
    endTime: endTimeStr,
    recurrence: 'once',
    location: bookingData.locationId || DEFAULT_LOCATION_ID,
    guestName: guest.name,
    guestEmail: guest.email || '',
    ...(guest.attendeeEmails && guest.attendeeEmails.length ? { guestEmails: guest.attendeeEmails } : {}),
    guestPhone: guest.phone || '',
    guestNotes: guest.notes || '',
    meetingType: bookingData.meetingType || null,
    bookingId: id,
    ...(chosenDate ? { targetDate: chosenDate } : {})
  };
  // Goes into the Google event, so the invite email Google sends everyone
  // says the meeting is set and where it came from.
  eventToPersist.description = bookingConfirmedDescription({
    subject: bookingData.subject, hostName: bookingData.hostName, guestName: guest.name,
    date: chosenDate, startTime: startTimeStr, endTime: endTimeStr
  });
  state.eventToPersist = eventToPersist;
  const wantsMeet = bookingData.addMeet !== false;
  let googleCalendar = { success: false, reason: 'Host has no connected Google Calendar' };
  if (host.googleAccessToken) {
    const syncResult = await syncEventToGoogleCalendar(hostId, eventToPersist, bookingData.locationId || DEFAULT_LOCATION_ID, bookingData.hostTimezone || resolveLocation(bookingData.locationId || DEFAULT_LOCATION_ID).timezone, { addMeet: wantsMeet, meetWithoutAttendees: wantsMeet });
    if (!syncResult.success) throw Object.assign(new Error(`Google Calendar insertion failed: ${syncResult.error || 'unknown error'}`), { status: 502 });
    state.syncedEventId = syncResult.eventId;
    googleCalendar = { success: true, eventId: syncResult.eventId, meetLink: syncResult.meetLink || null };
    // Kept on the CalendAI event too, so the host sees a "join" button on it.
    if (syncResult.meetLink) eventToPersist.meetLink = syncResult.meetLink;
  }
  // The host's Outlook calendar too, when connected (best effort, never blocks the booking).
  if (outlookService.hasOutlook(host)) {
    await outlookService.syncEventToOutlook(hostId, eventToPersist, bookingData.hostTimezone || resolveLocation(bookingData.locationId || DEFAULT_LOCATION_ID).timezone);
  }

  const schedulePath = `schedule.${dayName}`;
  const update = { $push: { [schedulePath]: eventToPersist } };
  if (dayName === getTodayDayName()) update.$push['schedule.Today'] = eventToPersist;
  const saveResult = await User.updateOne({
    _id: hostId,
    $or: [
      { scheduleRevision: observedRevision },
      ...(observedRevision === 0 ? [{ scheduleRevision: { $exists: false } }] : [])
    ]
  }, { ...update, $inc: { scheduleRevision: 1 } });
  if (!saveResult.matchedCount) throw Object.assign(new Error('The host schedule changed during confirmation. Please try again.'), { status: 409 });
  state.persisted = true;
  const completed = await Booking.findOneAndUpdate(
    { bookingId: id, status: 'processing' },
    { $set: { status: 'completed', confirmedBy: guest.name, confirmedAt: new Date(), ...(googleCalendar.meetLink ? { meetLink: googleCalendar.meetLink } : {}) } },
    { new: true }
  ).lean();
  if (!completed) throw Object.assign(new Error('Could not finalize this booking.'), { status: 503 });

  const cachedSchedule = JSON.parse(JSON.stringify(schedule));
  cachedSchedule[dayName] = [...(cachedSchedule[dayName] || []), eventToPersist];
  if (dayName === getTodayDayName()) cachedSchedule.Today = [...(cachedSchedule.Today || []), eventToPersist];
  userSchedules.set(hostId, cachedSchedule);
  saveSchedulesNow();

  // Pings for the host a day before and 30 minutes before (never on Shabbat).
  if (chosenDate) {
    const pingZone = bookingData.hostTimezone || resolveLocation(bookingData.locationId || DEFAULT_LOCATION_ID).timezone;
    await createMeetingPings({
      Reminder: ReminderModel, userId: hostId, title: eventToPersist.title, date: chosenDate, startMin: startMinValue,
      timeZone: pingZone, isBlocked: instant => reminderRoutes.isShabbatAt(instant, pingZone), hasMeet: !!googleCalendar.meetLink
    });
  }

  // The guests with an email also get a "tomorrow" email (needs RESEND_API_KEY).
  if (chosenDate) {
    const mailZone = bookingData.hostTimezone || resolveLocation(bookingData.locationId || DEFAULT_LOCATION_ID).timezone;
    await require('./services/guestReminders').scheduleGuestReminders({
      GuestReminder: require('./models/GuestReminder'),
      emails: [guest.email, ...(guest.attendeeEmails || [])], hostName: host.displayName || '',
      title: eventToPersist.title, date: chosenDate, startMin: startMinValue, timeZone: mailZone,
      meetLink: googleCalendar.meetLink || undefined, isBlocked: instant => reminderRoutes.isShabbatAt(instant, mailZone)
    });
  }

  // Tell the host right away (best-effort; the event is already on their calendar).
  notifyUser(hostId, {
    title: `📅 ${guest.name} picked a time`,
    body: `${bookingData.subject} · ${chosenDate || dayName} ${startTimeStr}–${endTimeStr}${googleCalendar.meetLink ? ' · 🎥 Google Meet' : ''}`,
    url: '/',
    tag: `booking-${id}`
  });

  return { event: eventToPersist, googleCalendar, booking: completed };
}

// Undo whatever finalizeClaimedBooking wrote, and free the link again.
async function rollbackClaimedBooking(id, state, claimed) {
  const { persisted, hostId, eventToPersist, syncedEventId } = state;
  if (persisted && hostId && eventToPersist) {
    const pull = { [`schedule.${eventToPersist.day}`]: { bookingId: id } };
    if (eventToPersist.day === getTodayDayName()) pull['schedule.Today'] = { bookingId: id };
    await User.updateOne({ _id: hostId }, { $pull: pull }).catch(() => {});
  }
  if (syncedEventId && hostId) {
    try {
      const host = await User.findById(hostId);
      if (host) {
        const oauth = await createOAuth2ClientWithRefresh(host);
        await google.calendar({ version: 'v3', auth: oauth }).events.delete({ calendarId: 'primary', eventId: syncedEventId });
      }
    } catch (cleanupError) { console.error('Failed to roll back Google Calendar event:', cleanupError.message); }
  }
  if (claimed) await Booking.updateOne({ bookingId: id, status: 'processing' }, { $set: { status: 'active' } }).catch(() => {});
}

// Email / phone the guest left: at least one, both validated.
function readGuestContact(body) {
  const { guestName, guestEmail, guestPhone } = body || {};
  if (typeof guestName !== 'string' || !guestName.trim() || guestName.length > 200) {
    return { error: 'guestName is required.' };
  }
  const emailOk = typeof guestEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail.trim());
  const phoneOk = typeof guestPhone === 'string' && detectContact(guestPhone).type === 'phone';
  if (typeof guestEmail === 'string' && guestEmail.trim() && !emailOk) {
    return { error: 'guestEmail is not a valid email address.' };
  }
  if (!emailOk && !phoneOk) {
    return { error: 'An email or phone number is required to send the meeting confirmation.' };
  }
  return {
    name: guestName.trim(),
    email: emailOk ? guestEmail.trim() : '',
    phone: typeof guestPhone === 'string' ? guestPhone.trim().slice(0, 40) : ''
  };
}

// The other times a friend picked when none of the offered ones suit:
// [{ date: 'YYYY-MM-DD', hour, minute }], up to 12, not past, within 60 days,
// ending the same day.
function readProposedTimes(raw, booking) {
  if (raw === undefined || raw === null) return { times: [] };
  if (!Array.isArray(raw)) return { error: 'proposedTimes must be a list.' };
  if (raw.length > 12) return { error: 'Pick up to 12 times.' };
  const latest = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  const seen = new Set();
  const times = [];
  for (const t of raw) {
    const date = t && typeof t.date === 'string' ? t.date : '';
    const hour = Number(t && t.hour);
    const minute = Number(t && t.minute);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return { error: 'Invalid proposed date.' };
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) return { error: 'Invalid proposed time.' };
    if (hour * 60 + minute + Number(booking.duration || 0) > 1440) return { error: 'A proposed time must end the same day.' };
    if (date > latest || slotIsPast(booking, { date, hour, minute })) return { error: 'A proposed time has passed or is too far ahead.' };
    if (isShabbatEvent(dayNameOfIso(date), `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, date)) return { error: 'No meetings on Shabbat.' };
    const k = `${date}|${hour}|${minute}`;
    if (seen.has(k)) continue;
    seen.add(k);
    times.push({ date, hour, minute });
  }
  times.sort((a, b) => (a.date === b.date ? (a.hour * 60 + a.minute) - (b.hour * 60 + b.minute) : a.date < b.date ? -1 : 1));
  return { times };
}

/**
 * POST /api/booking-links/:id/accept-proposal  { declineKey, date, hour, minute, allowBusy? }
 * A friend said none of the times suit and picked other times instead: the
 * host sets the meeting on one of those. The time is added to the link and
 * booked like a normal choose (calendar, Google invite, Meet link), with that
 * friend as the guest (group links: plus everyone who already answered).
 */
app.post('/api/booking-links/:id/accept-proposal', async (req, res) => {
  let claimed = false;
  let addedSlot = null;
  const state = {};
  const { id } = req.params;
  try {
    const hostId = getAuthenticatedUserId(req);
    if (!hostId || !mongoose.Types.ObjectId.isValid(hostId)) return res.status(401).json({ error: 'Sign in first.' });
    const body = req.body || {};
    const allowBusy = body.allowBusy === true;
    const booking = await Booking.findOne({ bookingId: id }).lean();
    if (!booking || String(booking.hostId) !== String(hostId)) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.status !== 'active') return res.status(409).json({ error: 'This meeting is already set.' });
    if (booking.isLocked) return res.status(400).json({ error: 'This link has one fixed time.' });
    const decline = (booking.declines || []).find(d => d.key === body.declineKey);
    if (!decline) return res.status(404).json({ error: 'That answer was not found.' });
    const hour = Number(body.hour);
    const minute = Number(body.minute);
    const proposal = (decline.proposals || []).find(p => p.date === body.date && p.hour === hour && p.minute === minute);
    if (!proposal) return res.status(400).json({ error: 'Pick one of the times your friend suggested.' });
    if (slotIsPast(booking, proposal)) return res.status(400).json({ error: 'This time has passed.' });
    const host = await User.findById(hostId).select('schedule').lean().catch(() => null);
    const busy = slotClashesSchedule(booking, proposal, host && host.schedule)
      || !!slotHeldBy(booking, proposal, await loadHeldTimes(hostId, id));
    if (busy && !allowBusy) return res.status(409).json({ error: 'This time is busy in your calendar.', code: 'busy' });

    // Reuse the offered time if it is the same one, otherwise add it.
    let slotIndex = (booking.slots || []).findIndex(s => s && !s.booked && (s.date || booking.date) === proposal.date && s.hour === hour && s.minute === minute);
    const newSlot = { date: proposal.date, hour, minute, offeredBusy: !!(busy && allowBusy), booked: false };
    const claimedBooking = await Booking.findOneAndUpdate(
      { bookingId: id, status: 'active' },
      slotIndex >= 0 ? { $set: { status: 'processing' } } : { $set: { status: 'processing' }, $push: { slots: newSlot } },
      { new: true }
    ).lean();
    if (!claimedBooking) return res.status(409).json({ error: 'This booking has already been claimed.' });
    claimed = true;
    if (slotIndex < 0) {
      addedSlot = newSlot;
      slotIndex = claimedBooking.slots.length - 1;
    }
    const others = (claimedBooking.responses || []).filter(r => r.key !== decline.key);
    const isGroup = normalizeGroupSize(claimedBooking.groupSize) > 1 && others.length > 0;
    const guest = isGroup
      ? {
          name: [decline.name, ...others.map(m => m.name)].join(', ').slice(0, 300),
          email: '',
          attendeeEmails: [decline.email, ...others.map(m => m.email)].filter(Boolean),
          phone: [decline.phone, ...others.map(m => m.phone)].filter(Boolean).join(', ').slice(0, 200),
          notes: decline.note || ''
        }
      : { name: decline.name, email: decline.email || '', phone: decline.phone || '', notes: decline.note || '' };
    const result = await finalizeClaimedBooking(id, claimedBooking, slotIndex, guest, state, { allowBusy });
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('Accept proposal error:', err);
    await rollbackClaimedBooking(id, state, claimed);
    if (addedSlot) {
      await Booking.updateOne({ bookingId: id }, { $pull: { slots: { date: addedSlot.date, hour: addedSlot.hour, minute: addedSlot.minute, booked: false } } }).catch(() => {});
    }
    res.status(err.status || 500).json({ error: err.message || 'Failed to book this time.' });
  }
});

/**
 * POST /api/booking/:id/decline  { guestName, guestEmail|guestPhone, note?, proposedTimes? }
 * A friend says none of the offered times suit them. It never counts as an
 * answer (the link stays open for others, or for a later pick); the host is
 * pinged and sees it in "open meetings" with the note.
 */
app.post('/api/booking/:id/decline', async (req, res) => {
  try {
    const { id } = req.params;
    const guest = readGuestContact(req.body);
    if (guest.error) return res.status(400).json({ error: guest.error });
    const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
    const booking = await Booking.findOne({ bookingId: id }).lean();
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.isLocked) return res.status(400).json({ error: 'This link has one fixed time.' });
    if (booking.status !== 'active') return res.status(409).json({ error: 'This meeting is already set.' });
    const proposals = readProposedTimes(req.body.proposedTimes, booking);
    if (proposals.error) return res.status(400).json({ error: proposals.error });
    const key = responderKey(guest);
    const entry = { key, name: guest.name, email: guest.email, phone: guest.phone, note, proposals: proposals.times, at: new Date() };
    const had = (booking.declines || []).some(d => d.key === key);
    const saved = had
      ? await Booking.findOneAndUpdate({ bookingId: id, status: 'active', 'declines.key': key }, { $set: { 'declines.$': entry } }, { new: true }).lean()
      : await Booking.findOneAndUpdate({ bookingId: id, status: 'active', 'declines.key': { $ne: key }, 'declines.19': { $exists: false } }, { $push: { declines: entry } }, { new: true }).lean();
    if (!saved) return res.status(409).json({ error: 'Could not save your answer.' });
    notifyUser(saved.hostId.toString(), {
      title: proposals.times.length
        ? `🕑 ${guest.name} suggested ${proposals.times.length === 1 ? 'another time' : `${proposals.times.length} other times`}`
        : `🙁 ${guest.name}: none of the times suit`,
      body: proposals.times.length
        ? `${saved.subject}: tap to choose one`
        : note ? `${saved.subject}: ${note}` : `${saved.subject}: send new times`,
      url: '/?mutual=1',
      tag: `booking-decline-${id}`
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Decline error:', err);
    res.status(500).json({ error: 'Failed to save your answer.' });
  }
});

app.post('/api/booking/:id/confirm', async (req, res) => {
  let claimed = false;
  const state = {};
  try {
    const { id } = req.params;
    const { slotIndex, guestNotes } = req.body;
    // The guest leaves an email or a phone number (at least one). An email
    // makes Google Calendar add them as an attendee and email both sides an
    // invite; with only a phone, the confirmation screen gives them an
    // add-to-calendar link and the host is pinged in the app.
    const guest = readGuestContact(req.body);
    if (guest.error) return res.status(400).json({ error: guest.error });
    const booking = await Booking.findOne({ bookingId: id }).lean();
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (normalizeGroupSize(booking.groupSize) > 1) return res.status(400).json({ error: 'This is a group link: answer with your times instead.' });
    if (booking.status !== 'active') return res.status(409).json({ error: booking.status === 'processing' ? 'This booking is being confirmed.' : 'This booking link has already been used.' });
    if (!booking.isLocked && (!Number.isInteger(Number(slotIndex)) || Number(slotIndex) < 0 || Number(slotIndex) >= booking.slots.length)) {
      return res.status(400).json({ error: 'A valid slotIndex is required.' });
    }
    if (!booking.isLocked) {
      // Someone marked this time on another of the host's links meanwhile.
      const slot = booking.slots[Number(slotIndex)];
      if (slot && !slot.offeredBusy && slotHeldBy(booking, slot, await loadHeldTimes(booking.hostId, booking.bookingId))) {
        return res.status(409).json({ error: 'This time was just taken. Please pick another one.', code: 'held' });
      }
    }
    const claimedBooking = await Booking.findOneAndUpdate(
      { bookingId: id, status: 'active' },
      { $set: { status: 'processing' } },
      { new: true }
    ).lean();
    if (!claimedBooking) return res.status(409).json({ error: 'This booking has already been claimed.' });
    claimed = true;
    const result = await finalizeClaimedBooking(id, claimedBooking, slotIndex, {
      ...guest,
      notes: typeof guestNotes === 'string' ? guestNotes.slice(0, 1000) : ''
    }, state);

    res.json({ ok: true, message: 'Booking confirmed successfully!', ...result });
  } catch (err) {
    console.error('Confirm booking error:', err);
    await rollbackClaimedBooking(req.params.id, state, claimed);
    res.status(err.status || 500).json({ error: err.message || 'Failed to confirm booking.' });
  }
});

/**
 * POST /api/booking/:id/respond
 * Group links: one friend marks every offered time that works for them.
 * Times nobody-in-common drop off the link for the next friend; once the
 * whole group answered, the earliest time that suits everyone is booked.
 */
app.post('/api/booking/:id/respond', async (req, res) => {
  let claimed = false;
  const state = {};
  try {
    const { id } = req.params;
    const guest = readGuestContact(req.body);
    if (guest.error) return res.status(400).json({ error: guest.error });
    const rawIndexes = Array.isArray(req.body.slotIndexes) ? req.body.slotIndexes : [];
    const booking = await Booking.findOne({ bookingId: id }).lean();
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.isLocked) return res.status(400).json({ error: 'This link books one time: use confirm.' });
    if (booking.status !== 'active') return res.status(409).json({ error: 'This meeting is already set.' });
    const slotIndexes = [...new Set(rawIndexes.map(Number))]
      .filter(i => Number.isInteger(i) && i >= 0 && i < booking.slots.length);
    if (!slotIndexes.length) return res.status(400).json({ error: 'Pick at least one time.' });
    const oneOnOne = normalizeGroupSize(booking.groupSize) <= 1;
    if (oneOnOne && slotIndexes.length < 2) return res.status(400).json({ error: 'For one time, use confirm.' });

    const key = responderKey(guest);
    const response = {
      key, name: guest.name, email: guest.email, phone: guest.phone, slotIndexes, at: new Date(),
      ...(oneOnOne && typeof req.body.guestNotes === 'string' ? { notes: req.body.guestNotes.slice(0, 1000) } : {})
    };
    const already = (booking.responses || []).some(r => r.key === key);
    const groupSize = normalizeGroupSize(booking.groupSize);
    const saved = already
      ? await Booking.findOneAndUpdate(
          { bookingId: id, status: 'active', 'responses.key': key },
          { $set: { 'responses.$': response } },
          { new: true }
        ).lean()
      : await Booking.findOneAndUpdate(
          // Don't take more answers than the group has room for.
          { bookingId: id, status: 'active', 'responses.key': { $ne: key }, [`responses.${groupSize - 1}`]: { $exists: false } },
          { $push: { responses: response } },
          { new: true }
        ).lean();
    if (!saved) return res.status(409).json({ error: oneOnOne ? 'Someone already answered this link.' : 'Everyone in the group already answered.' });

    if (oneOnOne) {
      // The friend marked several times: the host chooses one in the app.
      notifyUser(saved.hostId.toString(), {
        title: `🗓️ ${guest.name} marked ${slotIndexes.length} times`,
        body: `${saved.subject}: choose the one that suits you best`,
        url: '/?mutual=1',
        tag: `booking-${id}`
      });
      return res.json({ ok: true, state: 'host-picks', count: slotIndexes.length });
    }

    const host = await User.findById(saved.hostId).select('schedule').lean();
    const held = await loadHeldTimes(saved.hostId, saved.bookingId);
    const status = groupStatus(saved, { schedule: host && host.schedule, held });

    if (!status.complete) {
      notifyUser(saved.hostId.toString(), {
        title: `🙌 ${guest.name} answered (${status.responded}/${status.groupSize})`,
        body: status.noCommonTime ? `${saved.subject}: no time suits everyone so far` : `${saved.subject}: waiting for the rest of the group`,
        url: '/',
        tag: `booking-${id}`
      });
      return res.json({ ok: true, state: status.noCommonTime ? 'no-common' : 'waiting', ...status });
    }
    if (status.winnerIndex === null) {
      notifyUser(saved.hostId.toString(), {
        title: `😕 ${saved.subject}: no time suits everyone`,
        body: 'Everyone answered, but none of the times works for all. Send new times.',
        url: '/',
        tag: `booking-${id}`
      });
      return res.json({ ok: true, state: 'no-common', ...status });
    }

    const claimedBooking = await Booking.findOneAndUpdate(
      { bookingId: id, status: 'active' },
      { $set: { status: 'processing' } },
      { new: true }
    ).lean();
    if (!claimedBooking) return res.json({ ok: true, state: 'waiting', ...status });
    claimed = true;
    const members = claimedBooking.responses || [];
    const result = await finalizeClaimedBooking(id, claimedBooking, status.winnerIndex, {
      name: members.map(m => m.name).join(', ').slice(0, 300),
      email: '',
      attendeeEmails: members.map(m => m.email).filter(Boolean),
      phone: members.map(m => m.phone).filter(Boolean).join(', ').slice(0, 200),
      notes: ''
    }, state);
    const slot = claimedBooking.slots[status.winnerIndex];
    res.json({ ok: true, state: 'booked', ...status, slot: { ...slot, index: status.winnerIndex }, googleCalendar: result.googleCalendar });
  } catch (err) {
    console.error('Group booking response error:', err);
    await rollbackClaimedBooking(req.params.id, state, claimed);
    res.status(err.status || 500).json({ error: err.message || 'Failed to save your answer.' });
  }
});

// ──────────────────────────────────────────────
// 9e. Expiration & Extension Notification
// ──────────────────────────────────────────────

/**
 * GET /api/schedule/expiring
 * Find events that are expiring within the next 30 days.
 * For yearly events: check if the current month is the event's createdMonth
 * (meaning the event is at its "anniversary" and about to "expire").
 */
app.get('/api/schedule/expiring', (req, res) => {
  try {
    const userId = getUserId(req);
    const schedule = getUserSchedule(userId);
    const now = new Date();
    const currentMonth = now.getMonth();
    
    const expiringEvents = [];
    const processedKeys = new Set();
    
    for (const dayKey of Object.keys(schedule)) {
      if (dayKey === 'Today') continue;
      const dayEvents = schedule[dayKey] || [];
      
      for (let i = 0; i < dayEvents.length; i++) {
        const event = dayEvents[i];
        
        if (!event.recurrence || event.recurrence === 'once') continue;
        
        const key = `${event.title}|${event.startTime}|${event.day}|${event.recurrence}|${dayKey}`;
        if (processedKeys.has(key)) continue;
        processedKeys.add(key);
        
        // Check yearly events: they "expire" when the current month is the createdMonth
        if (event.recurrence === 'yearly') {
          if (event.createdMonth !== undefined && event.createdMonth === currentMonth) {
            expiringEvents.push({
              ...event,
              dayKey,
              index: i,
              expiryType: 'yearly',
              expiresInDays: 30,
              message: 'האירוע השנתי עומד להסתיים. האם ברצונך להאריך אותו לשנה נוספת?'
            });
          }
        }
        
        // Check events with endDate (future-proofing)
        if (event.endDate) {
          const endDate = new Date(event.endDate);
          const diffDays = Math.ceil((endDate - now) / (1000 * 60 * 60 * 24));
          if (diffDays >= 0 && diffDays <= 30) {
            expiringEvents.push({
              ...event,
              dayKey,
              index: i,
              expiryType: 'endDate',
              expiresInDays: diffDays,
              message: `האירוע "${event.title}" עומד להסתיים בעוד ${diffDays} ימים. האם ברצונך להאריכו?`
            });
          }
        }
      }
    }
    
    res.json({ 
      expiringEvents, 
      hasExpiring: expiringEvents.length > 0,
      total: expiringEvents.length
    });
  } catch (error) {
    console.error('Failed to check expiring events:', error);
    res.status(500).json({ error: 'Failed to check expiring events.' });
  }
});

/**
 * POST /api/schedule/extend-event
 * Extend a yearly event by updating its createdMonth to the current month
 * (effectively renewing it for another year).
 */
app.post('/api/schedule/extend-event', async (req, res) => {
  try {
    const { dayKey, index } = req.body;
    if (!dayKey || index === undefined) {
      return res.status(400).json({ error: 'dayKey and index are required.' });
    }
    
    const userId = getUserId(req);
    const schedule = getUserSchedule(userId);
    
    if (!schedule[dayKey] || !schedule[dayKey][index]) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    
    const event = schedule[dayKey][index];
    const now = new Date();
    const currentMonth = now.getMonth();
    
    // Update the createdMonth to the current month (extends for another year)
    const nextYear = now.getFullYear() + 1;
    
    schedule[dayKey][index] = {
      ...event,
      createdMonth: currentMonth,
      extendedAt: now.toISOString(),
      extendedUntil: `${nextYear}`
    };
    
    syncTodayWithCurrentDay(schedule);
    saveSchedulesNow();
    
    // Save to MongoDB for logged-in users
    if (mongoose.Types.ObjectId.isValid(userId)) {
      await saveScheduleToMongo(userId, schedule);
    }
    
    res.json({ 
      ok: true, 
      message: 'האירוע הוארך לשנה נוספת בהצלחה!',
      event: schedule[dayKey][index]
    });
  } catch (error) {
    console.error('Failed to extend event:', error);
    res.status(500).json({ error: 'Failed to extend event.' });
  }
});

// ──────────────────────────────────────────────
// 10. Locations API
// ──────────────────────────────────────────────

app.get('/api/locations', (_req, res) => {
  const locationsList = LOCATIONS.map(loc => ({
    id: loc.id,
    name: loc.name,
    label: loc.label,
    timezone: loc.timezone,
    availableDays: loc.availableDays,
    defaultDayStart: loc.defaultDayStart,
    defaultDayEnd: loc.defaultDayEnd
  }));
  res.json({ locations: locationsList });
});

app.get('/api/locations/:id/slots', (req, res) => {
  const location = LOCATIONS.find(loc => loc.id === req.params.id);
  if (!location) {
    return res.status(404).json({ error: 'Location not found.' });
  }
  res.json({
    location: {
      id: location.id,
      name: location.name,
      label: location.label,
      timezone: location.timezone,
      availableDays: location.availableDays,
      defaultDayStart: location.defaultDayStart,
      defaultDayEnd: location.defaultDayEnd
    },
    timeSlots: location.timeSlots
  });
});

// ──────────────────────────────────────────────
// 10b. Lemon Squeezy Payments (AI Credits Purchase)
// ──────────────────────────────────────────────
// CalendAI uses Lemon Squeezy for all payment processing.
// The /api/payments/create-checkout route is defined in ./routes/paymentRoutes.js
// and handles creating Lemon Squeezy checkout sessions for AI credit purchases.
// Stripe is NOT used — all payment logic is handled via Lemon Squeezy.

/**
 * POST /api/payments/webhook
 * Receives payment webhook events from Lemon Squeezy.
 *
 * - order_created (credit pack) → adds 100 AI credits.
 * - subscription_* → keeps Pro on/off (proExpiresAt).
 * - subscription_payment_success → tops credits up to the monthly Pro allowance.
 * See services/subscriptions.js.
 *
 * This route is intentionally NOT protected by auth middleware — the requests
 * come from Lemon Squeezy's servers, not from the client.
 * CalendAI uses Lemon Squeezy exclusively for payment processing (not Stripe).
 */
app.post('/api/payments/webhook',
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    // ──────────────────────────────────────────────
    // Lemon Squeezy sends `x-signature` header for HMAC verification.
    // ──────────────────────────────────────────────
    const lemonSqueezySignature = req.headers['x-signature'];

    if (!lemonSqueezySignature) {
      return res.status(400).json({ error: 'Missing webhook signature header.' });
    }

    try {
      const rawBody = req.body; // Buffer from express.raw()

      // Verify HMAC-SHA256 signature using the Lemon Squeezy webhook secret
      const secret = process.env.LEMON_SQUEEZY_WEBHOOK_SECRET?.trim();
      if (!secret) {
        console.error('Lemon Squeezy webhook: LEMON_SQUEEZY_WEBHOOK_SECRET is not configured.');
        return res.status(500).json({ error: 'Webhook secret not configured' });
      }

      const expectedSignature = crypto
        .createHmac('sha256', secret)
        .update(rawBody)
        .digest('hex');

      const receivedSignature = String(lemonSqueezySignature || '');

      // Use timing-safe comparison to prevent timing attacks
      const expectedBuffer = Buffer.from(expectedSignature, 'hex');
      const receivedBuffer = Buffer.from(receivedSignature, 'hex');
      const signaturesMatch =
        expectedBuffer.length === receivedBuffer.length &&
        crypto.timingSafeEqual(expectedBuffer, receivedBuffer);

      if (!signaturesMatch) {
        console.error('Lemon Squeezy webhook: Invalid signature.');
        return res.status(401).json({ error: 'Invalid signature' });
      }

      // Signature is valid — parse the JSON payload
      const payload = JSON.parse(rawBody.toString('utf-8'));

      const effect = lemonEventEffect(payload);
      if (effect.kind === 'ignore') {
        return res.status(200).json({ received: true });
      }

      // Checkout passes the CalendAI user id as custom data; renewals of an
      // older subscription can fall back to the stored subscription id.
      const userId = payload?.meta?.custom_data?.user_id || payload?.meta?.custom_data?.userId;
      let user = null;
      if (userId && mongoose.Types.ObjectId.isValid(userId)) {
        user = await User.findById(userId);
      }
      if (!user && userId) {
        user = await User.findOne({ googleId: userId });
      }
      if (!user && effect.subscriptionId) {
        user = await User.findOne({ lemonSubscriptionId: effect.subscriptionId });
      }

      if (!user) {
        console.warn(`Lemon Squeezy webhook: User ${userId || '(none)'} not found for ${payload?.meta?.event_name}.`);
        return res.status(userId ? 404 : 400).json({ error: 'User not found.' });
      }

      const result = await applyEntitlement({
        User,
        ProcessedPaymentEvent,
        user,
        effect,
        source: effect.kind === 'credits' ? undefined : 'lemonsqueezy',
        subscriptionId: effect.subscriptionId,
        customerPortalUrl: effect.customerPortalUrl
      });
      if (result.duplicate) return res.status(200).json({ received: true, duplicate: true });
      console.log(`✅ Lemon Squeezy: ${payload?.meta?.event_name} applied to user ${user._id}.`);

      return res.status(200).json({ received: true });
    } catch (err) {
      console.error('Lemon Squeezy webhook processing failed:', err.message);
      return res.status(400).json({ error: 'Webhook processing failed' });
    }
  }
);

/**
 * POST /api/payments/paddle
 * Receives Paddle notifications (Paddle-Signature, PADDLE_WEBHOOK_SECRET).
 * - transaction.completed → credit pack, or Pro allowance for a subscription payment.
 * - subscription.* → keeps Pro on/off (proExpiresAt).
 * Events for other sites' products on the same Paddle account are ignored.
 * See services/paddle.js. Not behind auth: Paddle's servers call it.
 */
app.post('/api/payments/paddle',
  express.raw({ type: '*/*', limit: '256kb' }),
  async (req, res) => {
    const secret = process.env.PADDLE_WEBHOOK_SECRET?.trim();
    if (!secret) return res.status(404).json({ error: 'off' });
    const paddle = require('./services/paddle');
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!paddle.validSignature(secret, raw, req.get('Paddle-Signature'))) {
      console.error('Paddle webhook: invalid signature.');
      return res.status(401).json({ error: 'bad-signature' });
    }
    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch (e) {
      return res.status(400).json({ error: 'bad-json' });
    }
    try {
      const effect = paddle.paddleEventEffect(body);
      if (effect.kind === 'ignore') {
        // Another site's product on the shared Paddle account (PausePlay): 200, change nothing.
        return res.json({ ok: true, result: effect.otherProduct ? 'other-product' : 'ignored' });
      }

      const { userId, email } = paddle.paddleCustomer(body.data);
      let user = null;
      if (userId && mongoose.Types.ObjectId.isValid(userId)) user = await User.findById(userId);
      if (!user && effect.subscriptionId) user = await User.findOne({ paddleSubscriptionId: effect.subscriptionId });
      if (!user && email) user = await User.findOne({ email });
      if (!user) {
        console.warn(`Paddle webhook: no user for ${body.event_type} (${userId || email || 'no custom data'}).`);
        // 200 so Paddle does not keep retrying an event we cannot use.
        return res.json({ ok: true, result: 'no-user' });
      }

      const result = await applyEntitlement({
        User,
        ProcessedPaymentEvent,
        user,
        effect,
        source: effect.kind === 'credits' ? undefined : 'paddle',
        paddleSubscriptionId: effect.subscriptionId
      });
      if (!result.duplicate) console.log(`✅ Paddle: ${body.event_type} applied to user ${user._id}.`);
      return res.json({ ok: true, result: result.duplicate ? 'duplicate' : effect.kind });
    } catch (err) {
      console.error('Paddle webhook processing failed:', err.message);
      // 5xx: Paddle retries the delivery later.
      return res.status(500).json({ error: 'processing-failed' });
    }
  }
);

// ──────────────────────────────────────────────
// 10c. Time Analytics Endpoint (Pro-ready)
// ──────────────────────────────────────────────

/**
 * GET /api/schedule/analytics
 * Computes weekly time analytics: how many minutes/hours were spent this week
 * in each category (work, workout, sleep, meetings, tasks) based on event titles.
 * Returns a JSON object with the weekly statistics.
 */
app.get('/api/schedule/analytics', async (req, res) => {
  try {
    const userId = getUserId(req);
    const schedule = getUserSchedule(userId);
    const todayName = getTodayDayName();

    // Compute the start of the current week (Sunday)
    const now = new Date();
    const dayOfWeek = now.getDay(); // 0=Sunday, 1=Monday, ..., 6=Saturday
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - dayOfWeek);
    weekStart.setHours(0, 0, 0, 0);

    // Category classification based on title keywords
    function classifyEvent(title) {
      const lower = (title || '').toLowerCase();
      // Work-related
      if (/עבודה|work|משרד|office|פרויקט|project|קוד|code|דדליין|deadline|לקוח|client|מייל|email|דוא"ל|שיחת עבודה|meeting|meet|פגישת עבודה|כנס|conference|שיעור|lesson|study|לימודים|קורס|course|הרצאה|lecture|תכנות|programming|פיתוח|development|מנהל|manager|boss|עמית|colleague|תדרוך|briefing|סקrum|scrum|standup/.test(lower)) {
        return 'work';
      }
      // Workout / Sport
      if (/אימון|workout|חדר כושר|gym|ריצה|run|running|יוגה|yoga|פילאטיס|pilates|שחייה|swim|swimming|כדורגל|football|כדורסל|basketball|טניס|tennis|רכיבה|cycling|bike|הליכה|walk|walking|ספורט|sport|מתח|pull.up|push.up|שכיבות|סקוואט|squat|crossfit|pilates|meditation|מדיטציה|פיתוח גוף|bodybuilding|מתיחות|stretching/.test(lower)) {
        return 'workout';
      }
      // Sleep
      if (/שינה|sleep|לילה|night|bedtime|bed/.test(lower)) {
        return 'sleep';
      }
      // Meetings (general)
      if (/פגישה|meeting|appointment|קבע|פגישת|שיחת|שיחה|zoom|שיחת זום|וידאו|video|call|phone|טלפון|ועידה|conference call|קבוצת|group|סשן|session|התייעצות|consultation|ייעוץ|coaching|אימון אישי|therapy|טיפול|פסיכולוג|psychologist|רופא|doctor|dentist|שיננית|hygienist|טיפול|treatment/.test(lower)) {
        return 'meetings';
      }
      // Tasks / Errands
      if (/קניות|shopping|סידורים|errands|משימה|task|todo|לעשות|do|לקנות|buy|לתקן|fix|לשלם|pay|חשבון|bill|בנק|bank|דואר|post|mail|סופר|supermarket|מכולת|grocery|בית מרקחת|pharmacy|ניקוי|clean|cleaning|כביסה|laundry|לבשל|cook|cooking|ארוחה|meal|לאכול|eat|אוכל|food|להכין|prepare|לסדר|organize|לארגן|arrange|להזמין|order|להחזיר|return|להשאיל|borrow|לתת|give|לקחת|take|להוציא|take.out|איסוף|pickup|drop.off/.test(lower)) {
        return 'tasks';
      }
      return 'other';
    }

    // Helper: parse time string to minutes
    // Accepts both "HH:MM AM/PM" and 24-hour "HH:MM".
    function parseTimeToMin(timeStr) {
      return timeToMinutes(timeStr) ?? 0;
    }

    // Aggregate analytics
    const categoryMinutes = {
      work: 0,
      workout: 0,
      sleep: 0,
      meetings: 0,
      tasks: 0,
      other: 0
    };
    const categoryCounts = {
      work: 0,
      workout: 0,
      sleep: 0,
      meetings: 0,
      tasks: 0,
      other: 0
    };

    // Process all events from all days
    for (const dayKey of Object.keys(schedule)) {
      if (dayKey === 'Today') continue;
      const dayEvents = schedule[dayKey] || [];
      for (const event of dayEvents) {
        const category = classifyEvent(event.title);
        const startMin = parseTimeToMin(event.startTime);
        const endMin = parseTimeToMin(event.endTime);
        let duration = 0;
        if (endMin > startMin) {
          duration = endMin - startMin;
        } else if (endMin < startMin) {
          // Midnight-crossing event (e.g., sleep 23:00 - 07:00)
          duration = (24 * 60 - startMin) + endMin;
        } else {
          // Default 60 minutes if time parsing fails
          duration = 60;
        }

        // For recurring events, multiply by the number of occurrences per week
        let multiplier = 1;
        if (event.recurrence === 'daily' || event.recurrence === 'forever') {
          multiplier = 7; // Every day of the week
        }
        // Weekly events already appear once per week per day-key

        categoryMinutes[category] += duration * multiplier;
        categoryCounts[category] += 1 * multiplier;
      }
    }

    // Convert to hours (rounded to 1 decimal)
    const categoryHours = {};
    for (const cat of Object.keys(categoryMinutes)) {
      categoryHours[cat] = Math.round((categoryMinutes[cat] / 60) * 10) / 10;
    }

    res.json({
      totalMinutes: Object.values(categoryMinutes).reduce((a, b) => a + b, 0),
      totalHours: Math.round(Object.values(categoryMinutes).reduce((a, b) => a + b, 0) / 60 * 10) / 10,
      categoryMinutes,
      categoryHours,
      categoryCounts,
      weekStart: weekStart.toISOString(),
      today: todayName
    });
  } catch (error) {
    console.error('Failed to compute analytics:', error);
    res.status(500).json({ error: 'Failed to compute schedule analytics.' });
  }
});

// ──────────────────────────────────────────────
// 10d. Siri / iOS Shortcuts Route
// ──────────────────────────────────────────────
const eventRoutes = require('./routes/eventRoutes');
app.use('/api/events', eventRoutes);

// ── Lemon Squeezy Payment Routes ──
const paymentRoutes = require('./routes/paymentRoutes');
app.use('/api/payments', paymentRoutes);

// ── Action History Routes (undo & history) ──
const actionHistoryRoutes = require('./routes/actionHistoryRoutes');
app.use('/api/action-history', actionHistoryRoutes);

// ── Public Goals & Challenges Routes ──
app.use('/api/goals', goalRoutes);
app.use('/api/routines', routineRoutes);
app.use('/api/reminders', reminderRoutes);
app.use('/api/task-status', require('./routes/taskStatusRoutes'));
app.use('/api/community', require('./routes/communityRoutes'));
app.use('/api/courses', require('./routes/courseRoutes')); // lecturer courses + homework
app.use('/api/meetings', require('./routes/meetingRoutes')); // recurring community meetings: join link, calendar, RSVP, messages
app.use('/api/friends', require('./routes/friendRoutes')); // mutual friends list, requests come from shared community meetings

// ── Social Provider Bookings (public provider directory) ──
const providerRoutes = require('./routes/providerRoutes');
app.use('/api/providers', providerRoutes);

// ── Daily Log / Personal Journal Routes ──
const dailyLogRoutes = require('./routes/dailyLogRoutes');
app.use('/api/daily-log', dailyLogRoutes);

// ── Mutual (peer-to-peer) Scheduling Routes ──
const mutualRoutes = require('./routes/mutualRoutes');
app.use('/api/mutual', mutualRoutes);

// ── Calendar invites (Google sends the guests a regular invitation) ──
const inviteRoutes = require('./routes/inviteRoutes');
app.use('/api/invites', inviteRoutes);

// ── Expected Expenses Routes (personal expense tracking) ──
const expenseRoutes = require('./routes/expenseRoutes');
app.use('/api/expenses', expenseRoutes);

// Delete account from inside the app (App Store 5.1.1(v), Google Play account deletion policy)
const accountRoutes = require('./routes/accountRoutes');
app.use('/api/account', accountRoutes);

// Owner-only cost view of the owner's own AI requests (OWNER_EMAILS)
const adminRoutes = require('./routes/adminRoutes');
app.use('/api/admin', adminRoutes);

// Friend invites: a free Pro month for close friends (routes/friendInviteRoutes.js)
app.use('/api/friend-invites', require('./routes/friendInviteRoutes'));

// In-app purchases (Apple / Google via RevenueCat) -> AI credits
const revenuecatRoutes = require('./routes/revenuecatRoutes');
app.use('/api/payments/revenuecat-webhook', revenuecatRoutes);

// ──────────────────────────────────────────────
// User Search Endpoint — for GlobalSearch component
// ──────────────────────────────────────────────

/**
 * GET /api/users/search
 * Search users by displayName or email.
 * Query: ?q=keyword
 * Returns matching users (limited to 10).
 */
app.get('/api/users/search', async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || !q.trim()) {
      return res.json({ users: [] });
    }

    const regex = new RegExp(q.trim(), 'i');
    const users = await User.find({
      $or: [
        { displayName: { $regex: regex } },
        { email: { $regex: regex } }
      ]
    })
      .select('displayName photo email')
      .limit(10)
      .lean();

    res.json({ users, count: users.length });
  } catch (err) {
    console.error('User search error:', err);
    res.status(500).json({ error: 'שגיאה בחיפוש משתמשים.' });
  }
});

// ──────────────────────────────────────────────
// Action History Helper — logs user actions for undo
// ──────────────────────────────────────────────
const ActionHistory = require('./models/ActionHistory');

async function logActionHistory(userId, promptText, googleEventIds, addedEvents, actionType = 'parse') {
  try {
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return;

    // Build internal event identifiers as fallback when Google sync fails
    const internalEventIds = (addedEvents || []).map(ev => {
      return `${ev.title}|${ev.day}|${ev.startTime || ''}|${ev.recurrence || 'once'}`;
    });

    await ActionHistory.create({
      userId: new mongoose.Types.ObjectId(userId),
      promptText: promptText || '',
      createdEventIds: googleEventIds.length > 0 ? googleEventIds : internalEventIds,
      actionType,
      metadata: {
        eventCount: (addedEvents || []).length,
        internalEventIds
      }
    });
    console.log(`[ActionHistory] Logged "${actionType}" for user ${userId} (${addedEvents?.length || 0} events)`);
  } catch (err) {
    console.error('[ActionHistory] Failed to log action:', err.message);
  }
}

// ──────────────────────────────────────────────
// 11. Health & Fallback
// ──────────────────────────────────────────────
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, message: 'CalendAI backend is running.' });
});

// The app tells us why a request failed on the phone (an answer the phone
// never got leaves no trace on the server otherwise). Logged only; no user text.
const clientLogLimiter = rateLimit({ windowMs: 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false });
app.post('/api/client-log', clientLogLimiter, (req, res) => {
  const clean = (value, max) => String(value ?? '').replace(/[\r\n]+/g, ' ').slice(0, max);
  const body = req.body || {};
  const userId = getAuthenticatedUserId(req) || 'guest';
  console.warn(`[ClientError] user ${userId} | where: ${clean(body.where, 40)} | stage: ${clean(body.stage, 20)} | `
    + `status: ${clean(body.status, 5)} | ${clean(body.name, 40)}: ${clean(body.message, 300)} | `
    + `after ${Number(body.elapsedMs) || 0}ms | app: ${clean(body.platform, 20)}`);
  res.status(204).end();
});

// ── Shabbat Status Endpoint ──
// Returns the current Shabbat status so the frontend can display Shabbat banner.
app.get('/api/shabbat/status', (req, res) => {
  res.json(shabbatService.getShabbatStatus(getRequestLocation(req)));
});

// ──────────────────────────────────────────────
// Global Error Handler Middleware — ensures ALL API errors return JSON
// Must be defined BEFORE the catch-all '*' route.
// ──────────────────────────────────────────────
app.use((err, req, res, next) => {
  // Only handle errors on /api/ routes
  if (req.path && req.path.startsWith('/api/')) {
    console.error('[GlobalErrorHandler]', err.message || err);
    return res.status(err.status || 500).json({
      error: err.message || 'שגיאה פנימית. אנא נסה שוב מאוחר יותר.'
    });
  }
  // For non-API routes, pass to the default Express error handler
  next(err);
});

// ──────────────────────────────────────────────
// 12. Serve frontend for any non-API route
// ──────────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(frontendDist, 'index.html'));
});

mongoReady
  .then(() => {
    console.log('MongoDB connected');
    // Built-in challenges, so search always has something to find (config/featuredChallenges.js).
    require('./services/featuredChallenges').seedFeaturedChallenges(require('./models/Goal'))
      .then(n => console.log(`Featured challenges ready: ${n}`))
      .then(async () => {
        // Official community posts (config/challengePosts.js). The first batch is pre-approved by the owner, see approvePreapprovedPosts.
        const goals = await require('./models/Goal').find({ featuredKey: { $exists: true } }).select('featuredKey').lean();
        const n = await require('./services/challengeCommunity').seedOfficialPosts(
          require('./models/ChallengePost'), new Map(goals.map(g => [g.featuredKey, g._id]))
        );
        console.log(`Official community posts ready: ${n}`);
        const approved = await require('./services/challengeCommunity').approvePreapprovedPosts(require('./models/ChallengePost'));
        if (approved) console.log(`Official community posts approved and scheduled: ${approved}`);
      })
      .catch(err => console.error('Featured challenges seed failed:', err.message));
    // Reminder pings: checks every 30s for reminders that are due (services/reminderDispatcher).
    createDispatcher({
      Reminder: require('./models/Reminder'),
      PushSubscription: require('./models/PushSubscription'),
      push: require('./services/webPush'),
      isShabbatAt: reminderRoutes.isShabbatAt,
      taskExists: async reminder => {
        const owner = await User.findById(reminder.userId).select('schedule').lean();
        return !owner || scheduleHasTask(owner.schedule, reminder.title);
      }
    }).start(30000, () => mongoose.connection.readyState === 1);
    // Guest "tomorrow" emails (no-op until RESEND_API_KEY + MAIL_FROM are set).
    require('./services/guestReminders').startGuestReminderDispatcher({
      GuestReminder: require('./models/GuestReminder'),
      sendMail: require('./services/mailer').sendMail,
      isBlocked: (instant, tz) => reminderRoutes.isShabbatAt(instant, tz),
      isReady: () => mongoose.connection.readyState === 1
    });
    // Evening digest: a recap of today + tomorrow's schedule, pushed the evening before (services/eveningDigest).
    require('./services/eveningDigest').createDigestDispatcher({
      User,
      PushSubscription: require('./models/PushSubscription'),
      push: require('./services/webPush'),
      isShabbatAt: reminderRoutes.isShabbatAt,
      fetchGoogleEvents: require('./services/googleCalendar').listGoogleEventsForDay,
      TaskCheckin: require('./models/TaskCheckin')
    }).start(60000, () => mongoose.connection.readyState === 1);
    // Morning brief (Pro): today's schedule, pushed in the morning (same service, kind 'morning').
    require('./services/eveningDigest').createDigestDispatcher({
      kind: 'morning',
      User,
      PushSubscription: require('./models/PushSubscription'),
      push: require('./services/webPush'),
      isShabbatAt: reminderRoutes.isShabbatAt,
      fetchGoogleEvents: require('./services/googleCalendar').listGoogleEventsForDay,
      isPro: require('./services/subscriptions').isProActive
    }).start(60000, () => mongoose.connection.readyState === 1);
    // Homework due tomorrow: a push at 18:00 the evening before (services/courseHomework).
    require('./services/courseHomework').createHomeworkReminderDispatcher({
      Assignment: require('./models/Assignment'),
      Course: require('./models/Course'),
      AssignmentStatus: require('./models/AssignmentStatus'),
      notifyUser: require('./services/userNotify').notifyUser,
      isShabbatAt: reminderRoutes.isShabbatAt
    }).start(5 * 60 * 1000, () => mongoose.connection.readyState === 1);
    // Community meetings: a push shortly before each occurrence (services/communityMeetings).
    require('./services/communityMeetings').createMeetingReminderDispatcher({
      CommunityMeeting: require('./models/CommunityMeeting'),
      notifyUser: require('./services/userNotify').notifyUser,
      isShabbatAt: reminderRoutes.isShabbatAt
    }).start(60 * 1000, () => mongoose.connection.readyState === 1);
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Backend running at http://localhost:${PORT}`);
      startModelPriceRefresh(); // live AI prices, used when a response reports no cost
    });
  })
  .catch(err => {
    console.error('MongoDB connection error:', err.message);
    process.exit(1);
  });
