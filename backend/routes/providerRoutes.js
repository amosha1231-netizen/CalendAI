// ──────────────────────────────────────────────
// Provider Routes — Public Provider Directory & Bookings
// Lets any signed-in user opt in to a public, bookable provider profile
// (barbers, consultants, trainers, ...) with multiple services and a
// weekly recurring availability template. Slots are computed on demand;
// nothing is pre-materialized. Reuses the Google Calendar sync / schedule
// conflict-check / auth helpers already used by the legacy dynamic-link
// booking flow in server.js (exposed via app.set so they aren't duplicated).
// ──────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const User = require('../models/User');
const ProviderBooking = require('../models/ProviderBooking');
const { createOAuth2ClientWithRefresh } = require('../services/googleCalendar');
// Imported as a namespace (not destructured) so computeAvailableSlots' call
// to getFreeBusyForDay can be stubbed in tests via mock.method on the module
// object — a destructured reference would keep pointing at the original
// function after the module is mocked.
const mutualAvailability = require('../services/mutualAvailability');
const {
  mergeIntervals, sliceIntoSlots, overlapsAny, isValidIsoDate, getLocationTimeZone, todayIsoInTimeZone, FRIDAY_SHABBAT_CUTOFF_MIN,
  minutesToTime12, currentMinuteOfDay, getTodayDayNameInTimeZone
} = mutualAvailability;
const { google } = require('googleapis');
const business = require('../services/providerBusiness');
const hoursCommand = require('../services/businessHoursCommand');
const { notifyUser } = require('../services/userNotify');
const { TERMS_VERSION } = require('../config/legal');

const VALID_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MAX_SERVICES = 20;
const MAX_AVAILABILITY_ROWS = 50;
const DEFAULT_LOCATION_ID = 'jerusalem';

/**
 * Escape regex metacharacters so a search term is matched literally.
 * GET / below passes the trimmed query straight into a Mongo $regex — without
 * this, a guest typing something like "(a+)+$" isn't just searching oddly,
 * they're handing the server's regex engine a classic catastrophic-
 * backtracking pattern to run against every provider's businessName/bio/
 * displayName, unauthenticated and with no rate limit of its own before this.
 */
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Resolve a create-time race among concurrently-inserted provider bookings
 * discovered by the post-insert recheck below (the unique index only catches
 * an exact-startTime collision — two different-duration services slice to
 * different startTimes and can still spatially overlap). Each of `self` and
 * `others` needs {_id, createdAt, start, end}.
 *
 * Resolving `self` against only its own *direct* overlaps isn't enough for a
 * 3+-way chain: if A overlaps B, B overlaps C, but A and C do not overlap
 * each other, A and C can both legitimately stand once B is gone — yet C's
 * own recheck, running concurrently with B's, can still see B (not yet
 * deleted) as a blocking conflict and wrongly self-delete too. Sorting every
 * candidate oldest-first (ties broken by _id) and greedily keeping each one
 * only if it doesn't overlap anything already kept resolves the whole group
 * in one deterministic pass, the same way from any candidate's point of
 * view: A (oldest) is kept, B loses to A, and C — no longer blocked once B
 * is excluded — is kept too.
 */
function winsOverlapRace(self, others) {
  const all = [self, ...others].slice().sort((a, b) => {
    const diff = a.createdAt.getTime() - b.createdAt.getTime();
    if (diff !== 0) return diff;
    return a._id.toString() < b._id.toString() ? -1 : 1;
  });
  const kept = [];
  for (const candidate of all) {
    const blocked = kept.some(k => overlapsAny(candidate.start, candidate.end, [k]));
    if (!blocked) kept.push(candidate);
  }
  return kept.some(k => k._id.toString() === self._id.toString());
}

// POST /:id/book is reachable by anonymous guests (no auth required) and
// writes a DB row + optionally a Google Calendar event per call — without a
// limiter it's an open door for booking-spam or for sweeping a provider's
// whole day via repeated 409 probes. Not AI-metered, so server.js's
// aiLimiter doesn't cover it.
const bookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'יותר מדי ניסיונות הזמנה. נסה שוב בעוד דקה.' }
});

// GET /:id/availability is also reachable by anonymous guests, and — now
// that computeAvailableSlots cross-checks a Google-connected provider's own
// freebusy — can trigger a live Google Calendar API call per request. Same
// quota-exhaustion concern mutualRoutes.js' mutualAbuseLimiter documents for
// GET /sessions/:id/availability; a higher ceiling than bookLimiter since a
// single legitimate booking session calls this repeatedly while the guest
// tries different dates/services, not just once.
const availabilityLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'יותר מדי בדיקות זמינות. נסה שוב בעוד דקה.' }
});

// GET / (browse) is also fully public and runs an uncached, unindexed
// $regex scan over every enabled provider per request — same "no limiter in
// front of an open, unauthenticated query" shape as the routes above.
const browseLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'יותר מדי חיפושים. נסה שוב בעוד דקה.' }
});

/**
 * Extract the authenticated user's id. Delegates to the same
 * getAuthenticatedUserId server.js uses for /api/booking/:id/confirm
 * (exposed via app.set) instead of duplicating the JWT/session logic.
 * Returns null if not authenticated.
 */
function getUserId(req) {
  const authFn = req.app.get('getAuthenticatedUserId');
  return authFn ? authFn(req) : null;
}

/** Weekday name for an ISO 'YYYY-MM-DD' date string, computed in UTC. */
function dayNameFromDateStr(dateStr) {
  return VALID_DAYS[new Date(`${dateStr}T00:00:00Z`).getUTCDay()];
}

/**
 * Map client-submitted services into the shape stored on providerProfile.services.
 * Preserves each existing service's _id when the client sends one back (the
 * editor round-trips the _id it loaded) — without this, replacing the whole
 * array with plain objects makes Mongoose mint a brand new subdocument _id
 * on every single profile save, even one that only edits the bio, which
 * breaks any booking already in flight against the old serviceId
 * (computeAvailableSlots/:book 404 "service not found"). A new service
 * (added client-side, no _id yet) still gets a fresh one as before.
 */
function mapServicesForSave(services) {
  return services.map(s => {
    const svc = {
      name: s.name.trim().slice(0, 100),
      duration: Math.round(Number(s.duration)),
      price: s.price !== undefined ? Number(s.price) : 0,
      color: typeof s.color === 'string' ? s.color.trim().slice(0, 20) : '#6366f1',
      active: s.active !== false
    };
    if (s._id && mongoose.Types.ObjectId.isValid(s._id)) svc._id = s._id;
    return svc;
  });
}

/**
 * Compute open, service-sized slots for a provider on a given date.
 * Subtracts existing non-cancelled ProviderBookings and conflicts with the
 * provider's own personal schedule. Pure computation — no writes.
 */
async function computeAvailableSlots(req, provider, service, dateStr) {
  const timeToMinutes = req.app.get('timeToMinutes');
  const dayName = dayNameFromDateStr(dateStr);

  if (dayName === 'Saturday') return { dayName, slots: [] }; // Shabbat — no bookable availability

  // The weekly hours for this weekday (none on a day the business marked
  // closed) plus any one-off hours the owner opened on this exact date. A
  // closed day can still have one-off hours: "close Thursday", then "open
  // Thursday 16-19" means only 16-19.
  const weeklyRows = business.isClosedOn(provider.providerProfile, dateStr)
    ? []
    : (provider.providerProfile?.availability || []).filter(r => r.day === dayName);
  const rows = [...weeklyRows, ...hoursCommand.extraHoursOn(provider.providerProfile, dateStr)];
  if (!rows.length) return { dayName, slots: [] };

  // Merge overlapping/adjacent availability rows for this day first (a
  // provider can save two rows that overlap, e.g. 9-12 and 11-14) — slicing
  // each raw row independently would offer the same startTime more than once.
  const rawRanges = rows
    .map(row => ({ start: timeToMinutes(row.startTime), end: timeToMinutes(row.endTime) }))
    .filter(r => r.start !== null && r.end !== null && r.end > r.start);
  const mergedRanges = mergeIntervals(rawRanges);

  // Never offer a Friday slot that would run into Shabbat — same
  // FRIDAY_SHABBAT_CUTOFF_MIN hard guard mutualAvailability.js's
  // getMutualFreeSlots/isSlotMutuallyFree enforce for mutual meetings.
  // Without this, a provider whose weekly availability extends into Friday
  // evening (nothing stops them from saving e.g. 09:00-18:00) would have
  // their public booking page keep offering slots through candle-lighting.
  const slotRanges = dayName === 'Friday'
    ? mergedRanges.map(r => ({ start: r.start, end: Math.min(r.end, FRIDAY_SHABBAT_CUTOFF_MIN) })).filter(r => r.end > r.start)
    : mergedRanges;
  if (dayName === 'Friday' && !slotRanges.length) return { dayName, slots: [] };

  let candidates = sliceIntoSlots(slotRanges, service.duration)
    .map(s => ({ startMin: s.start, endMin: s.end }));

  // Booking window, in the provider's own location timezone: never a slot
  // that starts sooner than the business's minimum notice (0 = "not already
  // started", the old same-day rule), and never a date beyond how far ahead
  // the business takes bookings.
  const timeZone = getLocationTimeZone(provider.providerProfile?.locationId);
  candidates = business.applyBookingWindow(candidates, {
    dateStr,
    todayIso: todayIsoInTimeZone(timeZone),
    nowMin: currentMinuteOfDay(timeZone),
    minNoticeMinutes: business.minNoticeMinutesOf(provider.providerProfile),
    maxDaysAhead: business.maxDaysAheadOf(provider.providerProfile)
  });

  if (!candidates.length) return { dayName, slots: [] };

  const existingBookings = await ProviderBooking.find({
    providerId: provider._id,
    date: dateStr,
    status: { $ne: 'cancelled' }
  }).select('startTime endTime').lean();

  const bookedRanges = existingBookings
    .map(b => ({ start: timeToMinutes(b.startTime), end: timeToMinutes(b.endTime) }))
    .filter(r => r.start !== null && r.end !== null);

  const scheduleEvents = (provider.schedule?.[dayName] || []).filter(ev => {
    if (ev.targetDate && String(ev.targetDate).slice(0, 10) !== dateStr) return false;
    return true;
  });
  const scheduleRanges = scheduleEvents
    .map(ev => ({ start: timeToMinutes(ev.startTime), end: timeToMinutes(ev.endTime) }))
    .filter(r => r.start !== null && r.end !== null);

  // The provider's local `schedule` only has what CalendAI itself wrote
  // there (ProviderBookings, mutual meetings, manually-added events) — a
  // personal appointment that lives only on the provider's own Google
  // Calendar (never round-tripped into CalendAI) would otherwise still show
  // as bookable here. mutualAvailability.js's isSlotMutuallyFree/
  // getMutualFreeSlots already treat this as load-bearing enough to pull
  // Google freebusy for both parties on every call; a public provider
  // booking page needs the exact same guard for the one person on it who
  // actually has calendar conflicts to avoid.
  let googleBusyRanges = [];
  if (provider.googleAccessToken) {
    // Use slotRanges (post-Shabbat-cutoff), not mergedRanges — on a Friday
    // whose raw availability extends past FRIDAY_SHABBAT_CUTOFF_MIN, querying
    // Google for the uncapped window would fetch freebusy data for time past
    // candle-lighting that candidates (sliced from slotRanges) never offers
    // anyway. candidates.length > 0 here guarantees slotRanges is non-empty.
    const toHHMM = min => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
    const windowStartMin = slotRanges[0].start;
    const windowEndMin = slotRanges[slotRanges.length - 1].end;
    try {
      googleBusyRanges = await mutualAvailability.getFreeBusyForDay(
        provider, dateStr, toHHMM(windowStartMin), toHHMM(windowEndMin), timeZone
      );
    } catch (err) {
      // Fail closed, same as the single-user /api/schedule/free-slots route
      // on a Google fetch failure (server.js) — showing slots as open when
      // we couldn't actually check the provider's calendar risks a real
      // double-booking, which is worse than a temporarily-unavailable page.
      throw Object.assign(
        new Error("לא ניתן לבדוק את יומן Google של נותן השירות כעת. נסה שוב."),
        { status: 502 }
      );
    }
  }

  const occupied = [...bookedRanges, ...scheduleRanges, ...googleBusyRanges];
  const freeSlots = candidates.filter(c => !overlapsAny(c.startMin, c.endMin, occupied));

  return {
    dayName,
    slots: freeSlots.map(s => ({
      startTime: minutesToTime12(s.startMin),
      endTime: minutesToTime12(s.endMin)
    }))
  };
}

// ──────────────────────────────────────────────
// GET /api/providers/me — current user's own provider profile
// ──────────────────────────────────────────────
router.get('/me', async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'עליך להתחבר.' });

    const user = await User.findById(userId).select('providerProfile displayName photo email').lean();
    if (!user) return res.status(404).json({ error: 'משתמש לא נמצא.' });

    res.json({ ok: true, providerProfile: user.providerProfile || null, currentTermsVersion: TERMS_VERSION });
  } catch (err) {
    console.error('Get my provider profile error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת פרופיל הנותן שירות.' });
  }
});

// ──────────────────────────────────────────────
// PUT /api/providers/me — create/update own provider profile
// Body: { enabled, businessName, bio, category, locationId, services[], availability[] }
// ──────────────────────────────────────────────
router.put('/me', async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'עליך להתחבר.' });

    const { enabled, businessName, bio, category, locationId, services, availability,
      slug, phone, address, minNoticeMinutes, maxDaysAhead, payment, closedDates, extraHours, acceptTerms } = req.body;

    // Opening the business to the public needs the owner's tick on the Terms
    // (current version), once; later saves don't ask again.
    let recordBusinessTerms = false;
    if (enabled === true) {
      const owner = await User.findById(userId).select('providerProfile.termsVersion').lean();
      if (owner?.providerProfile?.termsVersion !== TERMS_VERSION) {
        if (acceptTerms !== true) {
          return res.status(400).json({ error: 'כדי לפתוח את העסק יש לאשר שקראת ואת/ה מסכים/ה לתנאי השימוש.', code: 'business_terms_required', currentTermsVersion: TERMS_VERSION });
        }
        recordBusinessTerms = true;
      }
    }

    let paymentSettings;
    if (payment !== undefined) {
      const checked = business.normalizePaymentSettings(payment);
      if (checked.error) return res.status(400).json({ error: checked.error, code: 'payment_invalid' });
      paymentSettings = checked.value;
    }

    let requestedSlug;
    if (slug !== undefined && slug !== null && slug !== '') {
      requestedSlug = business.normalizeSlug(slug);
      if (!requestedSlug) {
        return res.status(400).json({ error: 'כתובת העמוד יכולה להכיל רק אותיות באנגלית, ספרות ומקפים (3 עד 40 תווים).', code: 'slug_invalid' });
      }
    }
    if (phone !== undefined && (typeof phone !== 'string' || phone.length > 30)) {
      return res.status(400).json({ error: 'מספר טלפון לא תקין.' });
    }
    if (address !== undefined && (typeof address !== 'string' || address.length > 200)) {
      return res.status(400).json({ error: 'הכתובת ארוכה מדי.' });
    }

    if (services !== undefined) {
      if (!Array.isArray(services) || services.length > MAX_SERVICES) {
        return res.status(400).json({ error: `ניתן להגדיר עד ${MAX_SERVICES} שירותים.` });
      }
      for (const s of services) {
        if (!s || typeof s.name !== 'string' || !s.name.trim()) {
          return res.status(400).json({ error: 'לכל שירות נדרש שם.' });
        }
        if (!Number.isFinite(Number(s.duration)) || Number(s.duration) < 5 || Number(s.duration) > 480) {
          return res.status(400).json({ error: 'משך השירות חייב להיות בין 5 ל-480 דקות.' });
        }
        if (s.price !== undefined && (!Number.isFinite(Number(s.price)) || Number(s.price) < 0)) {
          return res.status(400).json({ error: 'מחיר השירות לא תקין.' });
        }
      }
    }

    if (availability !== undefined) {
      if (!Array.isArray(availability) || availability.length > MAX_AVAILABILITY_ROWS) {
        return res.status(400).json({ error: `ניתן להגדיר עד ${MAX_AVAILABILITY_ROWS} שורות זמינות.` });
      }
      const timeToMinutes = req.app.get('timeToMinutes');
      for (const row of availability) {
        if (!row || !VALID_DAYS.includes(row.day) || row.day === 'Saturday') {
          return res.status(400).json({ error: 'יום זמינות לא תקין (שבת אינה נתמכת).' });
        }
        if (typeof row.startTime !== 'string' || typeof row.endTime !== 'string') {
          return res.status(400).json({ error: 'טווח שעות זמינות לא תקין.' });
        }
        const startMin = timeToMinutes(row.startTime);
        const endMin = timeToMinutes(row.endTime);
        if (startMin === null || endMin === null || endMin <= startMin) {
          return res.status(400).json({ error: 'טווח שעות זמינות לא תקין.' });
        }
      }
    }

    const update = {};
    if (enabled !== undefined) update['providerProfile.enabled'] = !!enabled;
    if (businessName !== undefined) update['providerProfile.businessName'] = String(businessName).trim().slice(0, 200);
    if (bio !== undefined) update['providerProfile.bio'] = String(bio).trim().slice(0, 2000);
    if (category !== undefined) update['providerProfile.category'] = String(category).trim().slice(0, 50) || 'general';
    if (locationId !== undefined) update['providerProfile.locationId'] = String(locationId).trim().slice(0, 50) || 'jerusalem';
    if (services !== undefined) update['providerProfile.services'] = mapServicesForSave(services);
    if (phone !== undefined) update['providerProfile.phone'] = phone.trim();
    if (address !== undefined) update['providerProfile.address'] = address.trim();
    if (minNoticeMinutes !== undefined) {
      update['providerProfile.minNoticeMinutes'] = business.clampInt(minNoticeMinutes, 0, business.MAX_MIN_NOTICE_MINUTES, business.DEFAULT_MIN_NOTICE_MINUTES);
    }
    if (maxDaysAhead !== undefined) {
      update['providerProfile.maxDaysAhead'] = business.clampInt(maxDaysAhead, 1, business.MAX_DAYS_AHEAD, business.DEFAULT_MAX_DAYS_AHEAD);
    }
    if (paymentSettings) update['providerProfile.payment'] = paymentSettings;
    if (recordBusinessTerms) {
      update['providerProfile.termsAcceptedAt'] = new Date();
      update['providerProfile.termsVersion'] = TERMS_VERSION;
    }
    if (closedDates !== undefined) {
      const current = await User.findById(userId).select('providerProfile.locationId').lean();
      const today = todayIsoInTimeZone(getLocationTimeZone(locationId || current?.providerProfile?.locationId));
      const cleaned = business.normalizeClosedDates(closedDates, today);
      if (!cleaned) return res.status(400).json({ error: 'רשימת ימי חופש לא תקינה.' });
      update['providerProfile.closedDates'] = cleaned;
    }
    if (extraHours !== undefined) {
      const current = await User.findById(userId).select('providerProfile.locationId').lean();
      const today = todayIsoInTimeZone(getLocationTimeZone(locationId || current?.providerProfile?.locationId));
      const cleanedExtra = hoursCommand.normalizeExtraHours(extraHours, today, req.app.get('timeToMinutes'));
      if (!cleanedExtra) return res.status(400).json({ error: 'רשימת השעות המיוחדות לא תקינה.' });
      update['providerProfile.extraHours'] = cleanedExtra;
    }
    if (requestedSlug) {
      const taken = await User.exists({ _id: { $ne: userId }, 'providerProfile.slug': requestedSlug });
      if (taken) return res.status(409).json({ error: 'הכתובת הזו כבר תפוסה. נסה אחרת.', code: 'slug_taken' });
      update['providerProfile.slug'] = requestedSlug;
    } else if (enabled) {
      // First time the business goes public: give it an address it can share.
      const current = await User.findById(userId).select('providerProfile.slug providerProfile.businessName displayName').lean();
      if (!current?.providerProfile?.slug) {
        const name = businessName !== undefined ? businessName : (current?.providerProfile?.businessName || current?.displayName);
        for (let attempt = 0; attempt < 5; attempt++) {
          const candidate = attempt === 0 ? business.slugFromName(name) : business.slugFromName('');
          if (!(await User.exists({ 'providerProfile.slug': candidate }))) {
            update['providerProfile.slug'] = candidate;
            break;
          }
        }
      }
    }
    if (availability !== undefined) {
      update['providerProfile.availability'] = availability.map(r => ({
        day: r.day,
        startTime: r.startTime.trim().slice(0, 20),
        endTime: r.endTime.trim().slice(0, 20)
      }));
    }

    let user;
    try {
      user = await User.findByIdAndUpdate(userId, { $set: update }, { new: true })
        .select('providerProfile')
        .lean();
    } catch (saveErr) {
      if (saveErr && saveErr.code === 11000) {
        return res.status(409).json({ error: 'הכתובת הזו כבר תפוסה. נסה אחרת.', code: 'slug_taken' });
      }
      throw saveErr;
    }
    if (!user) return res.status(404).json({ error: 'משתמש לא נמצא.' });

    res.json({ ok: true, providerProfile: user.providerProfile, currentTermsVersion: TERMS_VERSION });
  } catch (err) {
    console.error('Update provider profile error:', err);
    res.status(500).json({ error: 'שגיאה בשמירת פרופיל הנותן שירות.' });
  }
});

// ──────────────────────────────────────────────
// POST /api/providers/me/hours-change — save a booking-hours change the owner
// confirmed in the AI chat ("פתח לי את מחר 16-19").
// Body: { action: 'open'|'openWeekly'|'close', date?, day?, start?, end? } (24h "HH:mm")
// ──────────────────────────────────────────────
router.post('/me/hours-change', async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'עליך להתחבר.' });
    const user = await User.findById(userId).select('providerProfile').lean();
    if (!user) return res.status(404).json({ error: 'משתמש לא נמצא.' });
    const profile = user.providerProfile || {};
    if (!hoursCommand.hasBusiness(profile)) {
      return res.status(400).json({ error: 'עוד אין לך עסק. אפשר לפתוח אחד ב"העסק שלי".' });
    }
    const body = req.body || {};
    const change = {
      action: body.action,
      date: typeof body.date === 'string' ? body.date : undefined,
      day: typeof body.day === 'string' ? body.day : undefined,
      start: typeof body.start === 'string' ? body.start : undefined,
      end: typeof body.end === 'string' ? body.end : undefined
    };
    const todayIso = todayIsoInTimeZone(getLocationTimeZone(profile.locationId));
    const result = hoursCommand.applyHoursChange(profile, change, {
      todayIso,
      timeToMinutes: req.app.get('timeToMinutes'),
      toTime12: minutesToTime12
    });
    if (result.error) return res.status(400).json({ error: result.error });
    const update = {};
    for (const [field, value] of Object.entries(result.set)) update[`providerProfile.${field}`] = value;
    const saved = await User.findByIdAndUpdate(userId, { $set: update }, { new: true }).select('providerProfile').lean();
    res.json({
      ok: true,
      message: hoursCommand.doneMessageHe(change),
      slug: saved?.providerProfile?.slug || null,
      providerProfile: saved?.providerProfile || null
    });
  } catch (err) {
    console.error('Provider hours change error:', err);
    res.status(500).json({ error: 'שגיאה בשמירת השעות.' });
  }
});

// ──────────────────────────────────────────────
// GET /api/providers/my-bookings — provider's own upcoming bookings
// ──────────────────────────────────────────────
router.get('/my-bookings', async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'עליך להתחבר.' });

    // "Today" in the provider's own location timezone, not the server's
    // (UTC) clock — same convention as every other date gate in this file
    // (computeAvailableSlots, the availability/book routes' past-date checks).
    const providerUser = await User.findById(userId).select('providerProfile.locationId').lean();
    const today = todayIsoInTimeZone(getLocationTimeZone(providerUser?.providerProfile?.locationId));
    const bookings = await ProviderBooking.find({
      providerId: userId,
      status: { $ne: 'cancelled' },
      date: { $gte: today }
    }).sort({ date: 1, startTime: 1 }).lean();

    res.json({ ok: true, bookings, count: bookings.length });
  } catch (err) {
    console.error('My provider bookings error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת ההזמנות.' });
  }
});

// ──────────────────────────────────────────────
// POST /api/providers/bookings/:id/cancel
// Cancellable by the provider who owns the booking, or by the signed-in
// guest who made it (bookedByUserId) — an anonymous guest booking has
// neither an account nor a cancel link yet, so it can't self-cancel here.
// Mirrors rollbackCompletedSession's calendar-delete + schedule-pull pattern
// from mutualRoutes.js, scoped to a single provider-side event.
// ──────────────────────────────────────────────
router.post('/bookings/:id/cancel', async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'עליך להתחבר.' });
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'מזהה הזמנה לא תקין.' });
    }

    const booking = await ProviderBooking.findById(req.params.id);
    if (!booking) return res.status(404).json({ error: 'ההזמנה לא נמצאה.' });

    const isProvider = booking.providerId.equals(userId);
    const isGuestOwner = booking.bookedByUserId && booking.bookedByUserId.equals(userId);
    if (!isProvider && !isGuestOwner) {
      return res.status(403).json({ error: 'אין לך הרשאה לבטל הזמנה זו.' });
    }

    // Atomic transition (findOneAndUpdate, not a read-then-save) so this can
    // never lose a race against POST /:id/book's own atomic confirm step
    // below: whichever of the two writes the document first wins, and the
    // pre-image this returns reflects what the document actually held the
    // instant this update applied, not a stale read taken before it.
    // findOneAndUpdate bypasses the schema's pre('save') hook, so activeSlot
    // must be set here explicitly — otherwise a cancelled booking would keep
    // activeSlot: true and stay stuck in the unique partial index, permanently
    // blocking any future booking of the same provider+date+startTime.
    const prior = await ProviderBooking.findOneAndUpdate(
      { _id: booking._id, status: { $ne: 'cancelled' } },
      { $set: { status: 'cancelled', activeSlot: false } },
      { new: false }
    );
    if (!prior) return res.json({ ok: true, alreadyCancelled: true });

    // Let the other side know (best effort). The owner hears about a customer
    // cancelling; a signed-in customer hears about the business cancelling.
    const notifyTarget = isProvider ? prior.bookedByUserId : prior.providerId;
    if (notifyTarget && String(notifyTarget) !== String(userId)) {
      notifyUser(notifyTarget, {
        title: isProvider ? `התור אצל ${prior.providerName} בוטל` : 'תור בוטל',
        body: business.bookingSummaryHe(prior),
        url: isProvider ? '/' : '/?business=1',
        tag: `provider-booking-${prior._id}`
      }).catch(() => {});
    }

    if (prior.status === 'confirmed') {
      const provider = await User.findById(prior.providerId);
      if (prior.googleEventId && provider?.googleAccessToken) {
        try {
          const oauth = await createOAuth2ClientWithRefresh(provider);
          await google.calendar({ version: 'v3', auth: oauth }).events.delete({ calendarId: 'primary', eventId: prior.googleEventId });
        } catch (err) {
          console.error('Failed to delete provider Google Calendar event on cancel:', err.message);
        }
      }
      if (provider) {
        // Pull from both the day bucket and Today unconditionally — pulling
        // by providerBookingId is a precise, harmless no-op on whichever
        // bucket the push didn't actually reach.
        const pull = {
          [`schedule.${prior.day}`]: { providerBookingId: prior._id.toString() },
          'schedule.Today': { providerBookingId: prior._id.toString() }
        };
        await User.updateOne({ _id: provider._id }, { $pull: pull }).catch(() => {});

        // Best-effort in-memory schedule cache sync (mirrors POST /:id/book's
        // own cache push for this same providerBookingId marker). Without
        // this, a route that reads server.js' in-memory getUserSchedule()
        // cache without first reloading from Mongo — including one that
        // reads the whole cached schedule and writes it back wholesale
        // (e.g. DELETE /api/schedule/event, POST /api/reschedule,
        // POST /api/schedule/extend-event) — would resurrect this
        // just-cancelled booking into Mongo on its next unrelated write.
        const getUserSchedule = req.app.get('getUserSchedule');
        const saveSchedulesNow = req.app.get('saveSchedulesNow');
        if (getUserSchedule) {
          const cached = getUserSchedule(provider._id.toString());
          if (cached) {
            if (Array.isArray(cached[prior.day])) {
              cached[prior.day] = cached[prior.day].filter(e => e.providerBookingId !== prior._id.toString());
            }
            if (Array.isArray(cached.Today)) {
              cached.Today = cached.Today.filter(e => e.providerBookingId !== prior._id.toString());
            }
          }
        }
        if (saveSchedulesNow) saveSchedulesNow();
      }
    }
    // If prior.status === 'processing', POST /:id/book is still mid-flight on
    // this same document: there is nothing to roll back yet here, and its own
    // atomic confirm step (conditioned on status still 'processing') will
    // fail to match this now-cancelled document and roll back the schedule
    // push / Google Calendar event it created, on its own.

    res.json({ ok: true });
  } catch (err) {
    console.error('Cancel provider booking error:', err);
    res.status(500).json({ error: 'שגיאה בביטול ההזמנה.' });
  }
});

// ──────────────────────────────────────────────
// POST /api/providers/bookings/:id/payment  { paid: true|false }
// The business owner marks an up-front payment as received (or undoes it).
// Phase 1: the money went straight to the business's own link, so only the
// owner can say it arrived.
// ──────────────────────────────────────────────
router.post('/bookings/:id/payment', async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'עליך להתחבר.' });
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'מזהה הזמנה לא תקין.' });
    }
    if (typeof req.body?.paid !== 'boolean') {
      return res.status(400).json({ error: 'חסר מצב תשלום.' });
    }
    const paid = req.body.paid;
    const booking = await ProviderBooking.findOneAndUpdate(
      { _id: req.params.id, providerId: userId, paymentStatus: { $in: ['pending', 'paid'] } },
      paid ? { $set: { paymentStatus: 'paid', paidAt: new Date() } } : { $set: { paymentStatus: 'pending' }, $unset: { paidAt: 1 } },
      { new: true }
    ).lean();
    if (!booking) return res.status(404).json({ error: 'ההזמנה לא נמצאה או שאין בה תשלום מראש.' });
    res.json({ ok: true, booking });
  } catch (err) {
    console.error('Mark provider booking payment error:', err);
    res.status(500).json({ error: 'שגיאה בעדכון התשלום.' });
  }
});

// ──────────────────────────────────────────────
// GET /api/providers — browse public providers
// Query: ?q=keyword&category=barber
// ──────────────────────────────────────────────
router.get('/', browseLimiter, async (req, res) => {
  try {
    const { q, category } = req.query;
    const filter = { 'providerProfile.enabled': true };
    // category must be cast to a plain string before use: Express's query
    // parser turns bracket syntax like ?category[$regex]=... into a nested
    // object, which would otherwise be handed straight to Mongo as a live
    // query operator (NoSQL/ReDoS injection) — same risk escapeRegex() above
    // guards against for `q`, just via a different field.
    const safeCategory = typeof category === 'string' ? category.trim().slice(0, 50) : '';
    if (safeCategory && safeCategory !== 'all') filter['providerProfile.category'] = safeCategory;
    // q must be cast the same way as category above: ?q[x]=1 or ?q=a&q=b
    // turns req.query.q into an object/array with no .trim(), which would
    // otherwise throw a TypeError and surface as a bare 500.
    const safeQ = typeof q === 'string' ? q.trim() : '';
    if (safeQ) {
      const safe = escapeRegex(safeQ.slice(0, 100));
      filter.$or = [
        { 'providerProfile.businessName': { $regex: safe, $options: 'i' } },
        { 'providerProfile.bio': { $regex: safe, $options: 'i' } },
        { 'providerProfile.services.name': { $regex: safe, $options: 'i' } },
        { displayName: { $regex: safe, $options: 'i' } }
      ];
    }

    const providers = await User.find(filter)
      .select('displayName photo providerProfile')
      .limit(50)
      .lean();

    const formatted = providers.map(p => ({
      _id: p._id,
      displayName: p.displayName,
      photo: p.photo,
      businessName: p.providerProfile?.businessName || p.displayName || 'Provider',
      bio: p.providerProfile?.bio || '',
      category: p.providerProfile?.category || 'general',
      services: (p.providerProfile?.services || []).filter(s => s.active)
    }));

    res.json({ providers: formatted, count: formatted.length });
  } catch (err) {
    console.error('Browse providers error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת נותני השירות.' });
  }
});

// ──────────────────────────────────────────────
// GET /api/providers/:id — single public provider profile
// ──────────────────────────────────────────────
/** What a customer may see about a business on its public page. */
function publicProviderView(provider) {
  const pp = provider.providerProfile || {};
  const locationId = pp.locationId || DEFAULT_LOCATION_ID;
  return {
    _id: provider._id,
    displayName: provider.displayName,
    photo: provider.photo,
    businessName: pp.businessName || provider.displayName || 'Provider',
    bio: pp.bio || '',
    category: pp.category || 'general',
    locationId,
    timeZone: getLocationTimeZone(locationId),
    slug: pp.slug || null,
    phone: pp.phone || '',
    address: pp.address || '',
    maxDaysAhead: business.maxDaysAheadOf(pp),
    availability: (pp.availability || []).map(r => ({ day: r.day, startTime: r.startTime, endTime: r.endTime })),
    services: (pp.services || []).filter(s => s.active),
    payment: business.publicPaymentView(pp.payment)
  };
}

// ──────────────────────────────────────────────
// GET /api/providers/by-slug/:slug — the public business page (calendai.org/b/<slug>)
// ──────────────────────────────────────────────
router.get('/by-slug/:slug', browseLimiter, async (req, res) => {
  try {
    const slug = business.normalizeSlug(req.params.slug);
    if (!slug) return res.status(404).json({ error: 'העסק לא נמצא.' });
    const provider = await User.findOne({ 'providerProfile.slug': slug, 'providerProfile.enabled': true })
      .select('displayName photo providerProfile')
      .lean();
    if (!provider) return res.status(404).json({ error: 'העסק לא נמצא.' });
    res.json({ ok: true, provider: publicProviderView(provider) });
  } catch (err) {
    console.error('Get provider by slug error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת העסק.' });
  }
});

router.get('/:id', browseLimiter, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'מזהה נותן שירות לא תקין.' });
    }
    const provider = await User.findOne({ _id: req.params.id, 'providerProfile.enabled': true })
      .select('displayName photo providerProfile')
      .lean();
    if (!provider) return res.status(404).json({ error: 'נותן השירות לא נמצא.' });

    res.json({ ok: true, provider: publicProviderView(provider) });
  } catch (err) {
    console.error('Get provider error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת נותן השירות.' });
  }
});

// ──────────────────────────────────────────────
// GET /api/providers/:id/availability?date=YYYY-MM-DD&serviceId=...
// ──────────────────────────────────────────────
router.get('/:id/availability', availabilityLimiter, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'מזהה נותן שירות לא תקין.' });
    }
    const { date, serviceId } = req.query;
    if (!isValidIsoDate(date)) {
      return res.status(400).json({ error: 'נדרש תאריך תקין (YYYY-MM-DD).' });
    }
    if (!serviceId || !mongoose.Types.ObjectId.isValid(serviceId)) {
      return res.status(400).json({ error: 'נדרש מזהה שירות תקין.' });
    }

    const provider = await User.findOne({ _id: req.params.id, 'providerProfile.enabled': true });
    if (!provider) return res.status(404).json({ error: 'נותן השירות לא נמצא.' });

    // "Past date" relative to the provider's own location timezone, not the
    // server's (UTC) clock — see computeAvailableSlots' same-day cutoff below.
    const today = todayIsoInTimeZone(getLocationTimeZone(provider.providerProfile?.locationId));
    if (date < today) {
      return res.status(400).json({ error: 'לא ניתן לבדוק זמינות בתאריך שעבר.' });
    }

    const service = (provider.providerProfile.services || []).find(
      s => s._id.toString() === serviceId && s.active
    );
    if (!service) return res.status(404).json({ error: 'השירות לא נמצא.' });

    const { dayName, slots } = await computeAvailableSlots(req, provider, service, date);

    res.json({
      ok: true,
      date,
      day: dayName,
      service: { id: service._id, name: service.name, duration: service.duration, price: service.price },
      slots
    });
  } catch (err) {
    console.error('Provider availability error:', err);
    res.status(err.status || 500).json({ error: err.message || 'שגיאה בטעינת הזמינות.' });
  }
});

// ──────────────────────────────────────────────
// GET /api/providers/:id/first-available?serviceId=...&from=YYYY-MM-DD
// The first date (from `from`, up to 14 days on) that has a free slot, so the
// booking page opens on a day the customer can actually book instead of an
// empty "no free times" day.
// ──────────────────────────────────────────────
const FIRST_AVAILABLE_SCAN_DAYS = 14;
router.get('/:id/first-available', availabilityLimiter, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'מזהה נותן שירות לא תקין.' });
    }
    const { serviceId } = req.query;
    if (!serviceId || !mongoose.Types.ObjectId.isValid(serviceId)) {
      return res.status(400).json({ error: 'נדרש מזהה שירות תקין.' });
    }
    const provider = await User.findOne({ _id: req.params.id, 'providerProfile.enabled': true });
    if (!provider) return res.status(404).json({ error: 'נותן השירות לא נמצא.' });
    const service = (provider.providerProfile.services || []).find(s => s._id.toString() === serviceId && s.active);
    if (!service) return res.status(404).json({ error: 'השירות לא נמצא.' });

    const today = todayIsoInTimeZone(getLocationTimeZone(provider.providerProfile?.locationId));
    const from = isValidIsoDate(req.query.from) && req.query.from > today ? req.query.from : today;
    const workDays = new Set((provider.providerProfile.availability || []).map(r => r.day));
    const lastOffset = business.maxDaysAheadOf(provider.providerProfile);
    for (let i = 0; i < FIRST_AVAILABLE_SCAN_DAYS; i++) {
      const date = business.addDaysIso(from, i);
      if (business.daysBetweenIso(today, date) > lastOffset) break;
      // Skip days the business never works without asking Google about them.
      if (!workDays.has(dayNameFromDateStr(date)) && !hoursCommand.extraHoursOn(provider.providerProfile, date).length) continue;
      const { dayName, slots } = await computeAvailableSlots(req, provider, service, date);
      if (slots.length) return res.json({ ok: true, date, day: dayName, slots });
    }
    res.json({ ok: true, date: null, slots: [] });
  } catch (err) {
    console.error('Provider first-available error:', err);
    res.status(err.status || 500).json({ error: err.message || 'שגיאה בטעינת הזמינות.' });
  }
});

// ──────────────────────────────────────────────
// POST /api/providers/:id/book
// Body: { serviceId, date, startTime, guestName, guestEmail, guestPhone, guestNotes }
// ──────────────────────────────────────────────
router.post('/:id/book', bookLimiter, async (req, res) => {
  let createdBooking = null;
  let pushedScheduleEvent = false;
  let syncedEventId = null;
  let provider = null;
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'מזהה נותן שירות לא תקין.' });
    }
    const { serviceId, date, startTime, guestName, guestEmail, guestPhone, guestNotes } = req.body;
    if (typeof guestName !== 'string' || !guestName.trim() || guestName.length > 200) {
      return res.status(400).json({ error: 'נדרש שם.' });
    }
    // This route is reachable by anonymous guests with no account to rate-limit
    // by, only bookLimiter's per-IP window — cap the free-text fields the same
    // way guestName already is, so a single request can't write an arbitrarily
    // large document (unlike guestName, these are optional, so empty is fine).
    // Beyond the length cap, actually validate the format when non-empty —
    // guestEmail is forwarded as a Google Calendar attendee address below
    // when the provider has Google connected, and an unvalidated malformed
    // value makes calendar.events.insert() reject the whole booking (502),
    // triggering a full rollback for what should have been a valid request.
    if (guestEmail !== undefined && guestEmail !== null && guestEmail !== '' &&
        (typeof guestEmail !== 'string' || guestEmail.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail.trim()))) {
      return res.status(400).json({ error: 'כתובת אימייל לא תקינה.' });
    }
    if (guestPhone !== undefined && guestPhone !== null && (typeof guestPhone !== 'string' || guestPhone.length > 50)) {
      return res.status(400).json({ error: 'מספר טלפון לא תקין.' });
    }
    if (guestNotes !== undefined && guestNotes !== null && (typeof guestNotes !== 'string' || guestNotes.length > 2000)) {
      return res.status(400).json({ error: 'ההערות ארוכות מהמותר.' });
    }
    if (!isValidIsoDate(date)) {
      return res.status(400).json({ error: 'נדרש תאריך תקין (YYYY-MM-DD).' });
    }
    if (!serviceId || !mongoose.Types.ObjectId.isValid(serviceId)) {
      return res.status(400).json({ error: 'נדרש מזהה שירות תקין.' });
    }

    provider = await User.findOne({ _id: req.params.id, 'providerProfile.enabled': true });
    if (!provider) return res.status(404).json({ error: 'נותן השירות לא נמצא.' });

    // "Past date" relative to the provider's own location timezone, not the
    // server's (UTC) clock — see computeAvailableSlots' same-day cutoff below.
    const today = todayIsoInTimeZone(getLocationTimeZone(provider.providerProfile?.locationId));
    if (date < today) {
      return res.status(400).json({ error: 'לא ניתן להזמין תאריך שעבר.' });
    }

    const service = (provider.providerProfile.services || []).find(
      s => s._id.toString() === serviceId && s.active
    );
    if (!service) return res.status(404).json({ error: 'השירות לא נמצא.' });

    const timeToMinutes = req.app.get('timeToMinutes');
    const { dayName, slots } = await computeAvailableSlots(req, provider, service, date);
    const matchedSlot = slots.find(s => s.startTime === startTime);
    if (!matchedSlot) {
      return res.status(409).json({ error: 'השעה שנבחרה אינה פנויה יותר. בחר שעה אחרת.' });
    }

    const userId = getUserId(req);
    const bookedByUserId = (userId && mongoose.Types.ObjectId.isValid(userId)) ? userId : undefined;
    const paymentView = business.publicPaymentView(provider.providerProfile.payment);
    const amountDue = paymentView ? business.amountDueFor(paymentView, service) : 0;

    // ── Atomic slot claim: a duplicate-key error means another request
    // just took the same providerId+date+startTime (unique partial index). ──
    try {
      createdBooking = await ProviderBooking.create({
        providerId: provider._id,
        providerName: provider.providerProfile.businessName || provider.displayName || 'Provider',
        serviceId: service._id,
        serviceName: service.name,
        duration: service.duration,
        price: service.price,
        date,
        day: dayName,
        startTime: matchedSlot.startTime,
        endTime: matchedSlot.endTime,
        bookedByUserId,
        guestName: guestName.trim(),
        guestEmail: guestEmail || '',
        guestPhone: guestPhone || '',
        guestNotes: guestNotes || '',
        paymentStatus: amountDue > 0 ? 'pending' : 'none',
        amountDue,
        status: 'processing'
      });
    } catch (createErr) {
      if (createErr && createErr.code === 11000) {
        return res.status(409).json({ error: 'השעה שנבחרה הוזמנה הרגע על ידי מישהו אחר. בחר שעה אחרת.' });
      }
      throw createErr;
    }

    // The unique index above only catches a second booking at the exact same
    // startTime — it does NOT stop a double-booking between two *different*
    // services whose slots are sliced to different durations and so can
    // overlap at different startTimes (e.g. a 30-min and a 45-min service
    // both starting from the same availability window). Re-check for any
    // other non-cancelled booking on this provider+date whose range overlaps
    // the one just claimed, and undo our own insert if one slipped in
    // between the availability read above and this create. Still a
    // (much narrower) check-then-act race, not a transaction — closing it
    // fully would need a per-provider lock, which is a larger change.
    const claimedStartMin = timeToMinutes(matchedSlot.startTime);
    const claimedEndMin = timeToMinutes(matchedSlot.endTime);
    const otherBookings = await ProviderBooking.find({
      providerId: provider._id,
      date,
      status: { $ne: 'cancelled' },
      _id: { $ne: createdBooking._id }
    }).select('startTime endTime createdAt').lean();
    const otherRanges = otherBookings
      .map(b => ({ _id: b._id, createdAt: b.createdAt, start: timeToMinutes(b.startTime), end: timeToMinutes(b.endTime) }))
      .filter(r => r.start !== null && r.end !== null);
    const selfRange = { _id: createdBooking._id, createdAt: createdBooking.createdAt, start: claimedStartMin, end: claimedEndMin };
    if (!winsOverlapRace(selfRange, otherRanges)) {
      await ProviderBooking.deleteOne({ _id: createdBooking._id }).catch(() => {});
      return res.status(409).json({ error: 'השעה שנבחרה הוזמנה הרגע על ידי מישהו אחר. בחר שעה אחרת.' });
    }

    const DEFAULT_LOCATION_ID = req.app.get('DEFAULT_LOCATION_ID');
    const syncEventToGoogleCalendar = req.app.get('syncEventToGoogleCalendar');

    const eventToPersist = {
      title: `${service.name} - ${guestName.trim()}`,
      day: dayName,
      startTime: matchedSlot.startTime,
      endTime: matchedSlot.endTime,
      recurrence: 'once',
      location: provider.providerProfile.locationId || DEFAULT_LOCATION_ID,
      guestName: guestName.trim(),
      guestEmail: guestEmail || '',
      guestPhone: guestPhone || '',
      guestNotes: guestNotes || '',
      providerBookingId: createdBooking._id.toString(),
      targetDate: date
    };

    const observedRevision = Number(provider.scheduleRevision || 0);
    const schedulePath = `schedule.${dayName}`;
    const scheduleUpdate = { $push: { [schedulePath]: eventToPersist } };
    // Compare the booking's actual date (not just its weekday name) against
    // "today" in the provider's own location timezone — matching on weekday
    // alone would also mirror a booking made for next week into Today
    // whenever that date happens to share today's weekday, and using the
    // server/request timezone instead of the provider's own would disagree
    // with the past-date cutoff check above for providers outside it.
    const isBookingToday = date === todayIsoInTimeZone(getLocationTimeZone(provider.providerProfile?.locationId));
    if (isBookingToday) scheduleUpdate.$push['schedule.Today'] = eventToPersist;

    const saveResult = await User.updateOne({
      _id: provider._id,
      $or: [
        { scheduleRevision: observedRevision },
        ...(observedRevision === 0 ? [{ scheduleRevision: { $exists: false } }] : [])
      ]
    }, { ...scheduleUpdate, $inc: { scheduleRevision: 1 } });
    if (!saveResult.matchedCount) {
      throw Object.assign(new Error('לוח הזמנים של נותן השירות השתנה. נסה שוב.'), { status: 409 });
    }
    pushedScheduleEvent = true;

    let googleCalendar = { success: false, reason: 'Provider has no connected Google Calendar' };
    if (provider.googleAccessToken && syncEventToGoogleCalendar) {
      const syncResult = await syncEventToGoogleCalendar(provider._id.toString(), eventToPersist, eventToPersist.location);
      if (!syncResult.success) {
        throw Object.assign(new Error(`הוספה ליומן Google נכשלה: ${syncResult.error || 'שגיאה לא ידועה'}`), { status: 502 });
      }
      syncedEventId = syncResult.eventId;
      googleCalendar = { success: true, eventId: syncedEventId };
      // Kept on the calendar event too, so moving or deleting it in CalendAI
      // also moves or deletes it in Google.
      if (syncedEventId) {
        const idSet = { [`${schedulePath}.$[e].googleEventId`]: syncedEventId };
        if (isBookingToday) idSet['schedule.Today.$[e].googleEventId'] = syncedEventId;
        await User.updateOne({ _id: provider._id }, { $set: idSet }, { arrayFilters: [{ 'e.providerBookingId': eventToPersist.providerBookingId }] })
          .catch(err => console.error('Failed to store the Google event id on the booking event:', err.message));
      }
    }

    // Atomic confirm (findOneAndUpdate conditioned on status still being
    // 'processing', not a read-then-save) so this can never win a race
    // against a concurrent POST /bookings/:id/cancel on this same document:
    // if that cancel already committed, this fails to match and the branch
    // below undoes the schedule push / Google Calendar event this request
    // just created instead of silently resurrecting a cancelled booking as
    // confirmed. See POST /bookings/:id/cancel's own atomic update.
    const confirmUpdate = { status: 'confirmed', confirmedAt: new Date() };
    if (syncedEventId) confirmUpdate.googleEventId = syncedEventId;
    const confirmedBooking = await ProviderBooking.findOneAndUpdate(
      { _id: createdBooking._id, status: 'processing' },
      { $set: confirmUpdate },
      { new: true }
    );
    if (!confirmedBooking) {
      throw Object.assign(new Error('ההזמנה בוטלה לפני שהושלמה.'), { status: 409 });
    }
    createdBooking = confirmedBooking;

    // Best-effort in-memory schedule cache sync (mirrors legacy booking confirm).
    const getUserSchedule = req.app.get('getUserSchedule');
    const saveSchedulesNow = req.app.get('saveSchedulesNow');
    if (getUserSchedule) {
      const cached = getUserSchedule(provider._id.toString());
      if (cached) {
        if (!cached[dayName]) cached[dayName] = [];
        cached[dayName].push(eventToPersist);
        if (isBookingToday) {
          if (!cached.Today) cached.Today = [];
          cached.Today.push(eventToPersist);
        }
      }
    }
    if (saveSchedulesNow) saveSchedulesNow();

    // Tell the business owner right away (best effort, never fails the booking).
    // Skipped when the owner booked their own page, e.g. to try it out.
    if (!bookedByUserId || String(bookedByUserId) !== String(provider._id)) {
      notifyUser(provider._id, {
        title: 'תור חדש 📅',
        body: amountDue > 0
          ? `${business.bookingSummaryHe(createdBooking)} · ממתין לתשלום ₪${amountDue}`
          : business.bookingSummaryHe(createdBooking),
        url: '/?business=1',
        tag: `provider-booking-${createdBooking._id}`
      }).catch(() => {});
    }

    res.json({
      ok: true,
      message: 'ההזמנה אושרה בהצלחה!',
      booking: createdBooking.toObject(),
      // Where the customer pays (the business's own link), when there is something to pay up front.
      payment: amountDue > 0 ? { ...paymentView, amountDue } : null,
      googleCalendar
    });
  } catch (err) {
    console.error('Provider booking error:', err);
    // Rollback: pull the schedule event (if pushed) and delete the booking doc.
    if (pushedScheduleEvent && provider && createdBooking) {
      try {
        const dayName = createdBooking.day;
        // Pull from both the day bucket and Today unconditionally — pulling
        // by providerBookingId is a precise, harmless no-op on whichever
        // bucket the push didn't actually reach, and avoids having to
        // re-derive whether the push had mirrored into Today.
        const pull = {
          [`schedule.${dayName}`]: { providerBookingId: createdBooking._id.toString() },
          'schedule.Today': { providerBookingId: createdBooking._id.toString() }
        };
        await User.updateOne({ _id: provider._id }, { $pull: pull });
      } catch (rollbackErr) {
        console.error('Failed to roll back provider schedule push:', rollbackErr.message);
      }
    }
    if (syncedEventId && provider) {
      try {
        const oauth = await createOAuth2ClientWithRefresh(provider);
        await google.calendar({ version: 'v3', auth: oauth }).events.delete({ calendarId: 'primary', eventId: syncedEventId });
      } catch (cleanupErr) {
        console.error('Failed to roll back Google Calendar event:', cleanupErr.message);
      }
    }
    if (createdBooking) {
      await ProviderBooking.deleteOne({ _id: createdBooking._id }).catch(() => {});
    }
    res.status(err.status || 500).json({ error: err.message || 'שגיאה ביצירת ההזמנה.' });
  }
});

module.exports = router;
// Exposed for unit testing only — the router itself stays the module's
// default export so `app.use('/api/providers', ...)` is unaffected.
module.exports.mapServicesForSave = mapServicesForSave;
module.exports.computeAvailableSlots = computeAvailableSlots;
module.exports.escapeRegex = escapeRegex;
module.exports.winsOverlapRace = winsOverlapRace;
