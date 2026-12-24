const mongoose = require('mongoose');
const pricing = require('../config/pricing');

const providerServiceSchema = new mongoose.Schema({
  name: { type: String, required: true },
  duration: { type: Number, required: true, min: 5, max: 480 }, // minutes
  price: { type: Number, default: 0, min: 0 },
  color: { type: String, default: '#6366f1' },
  active: { type: Boolean, default: true }
});

const providerAvailabilitySchema = new mongoose.Schema({
  day: { type: String, required: true, enum: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] },
  startTime: { type: String, required: true }, // e.g. "09:00 AM"
  endTime: { type: String, required: true }
}, { _id: false });

const userSchema = new mongoose.Schema({
  googleId: { type: String, sparse: true },
  microsoftId: { type: String, sparse: true },
  appleId: { type: String, index: { unique: true, sparse: true } }, // Sign in with Apple `sub`
  email: { type: String, required: true, unique: true, lowercase: true },
  password: { type: String },
  displayName: { type: String },
  communityMuted: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], // authors whose challenge posts this user hid
  communityRulesAcceptedAt: { type: Date }, // agreed to the community rules before first post
  termsAcceptedAt: { type: Date }, // ticked "I have read and agree to the Terms"
  termsVersion: { type: String }, // which Terms version (config/legal.js TERMS_VERSION)
  photo: { type: String },
  googleAccessToken: { type: String },
  googleRefreshToken: { type: String },
  microsoftAccessToken: { type: String },
  microsoftRefreshToken: { type: String },
  microsoftTokenExpiresAt: { type: Date }, // when microsoftAccessToken runs out (services/outlookService.js refreshes it)
  outlookCalendarEmail: { type: String }, // the Outlook account whose calendar is connected (shown in settings)
  isPro: { type: Boolean, default: false }, // mirror of proExpiresAt > now; read through isProActive()
  proExpiresAt: { type: Date }, // Pro is active until this time (see services/subscriptions.js)
  proSource: { type: String }, // 'paddle' | 'lemonsqueezy' | 'app_store' | 'play_store' | 'friend'
  friendInviteRedeemedAt: { type: Date }, // when this account used a friend invite (once per account; services/friendInvites.js)
  friendProEndsAt: { type: Date }, // end of the free friend month; Pro checkout offers the friend discount after it
  friendPromo: { type: Boolean }, // the free month came from the open sign-up promotion, not a personal link
  friendPromoIpHash: { type: String, index: true, sparse: true }, // hashed IP at claim time (per-IP daily limit)
  paddleSubscriptionId: { type: String, index: true, sparse: true },
  lemonSubscriptionId: { type: String, index: true, sparse: true },
  lemonCustomerPortalUrl: { type: String },
  stripeCustomerId: { type: String },
  aiCredits: { type: Number, default: () => pricing.signupPoints }, // Signup gift (config/pricing.js); token-based PAYG
  aiCreditsLedger: { type: Array, default: [] }, // Array of { timestamp, action, promptTokens, completionTokens, totalTokens, costCredits, rawCostUSD, costUSD, modelName }
  schedule: {
    type: mongoose.Schema.Types.Mixed,
    default: {
      Sunday: [],
      Monday: [],
      Tuesday: [],
      Wednesday: [],
      Thursday: [],
      Friday: [],
      Saturday: [],
      Today: []
    }
  },
  scheduleRevision: { type: Number, default: 0 },
  providerProfile: {
    enabled: { type: Boolean, default: false },
    businessName: { type: String, default: '' },
    bio: { type: String, default: '' },
    category: { type: String, default: 'general' },
    locationId: { type: String, default: 'jerusalem' },
    // Public page address: calendai.org/b/<slug>. Unset until the business is first enabled.
    slug: { type: String, lowercase: true, trim: true },
    phone: { type: String, default: '' },
    address: { type: String, default: '' },
    minNoticeMinutes: { type: Number, default: 60 }, // no booking that starts sooner than this
    maxDaysAhead: { type: Number, default: 60 }, // how far ahead customers can book
    termsAcceptedAt: { type: Date }, // owner agreed to the Terms (business part) before opening the business
    termsVersion: { type: String },
    services: { type: [providerServiceSchema], default: [] },
    availability: { type: [providerAvailabilitySchema], default: [] },
    closedDates: { type: [String], default: [] }, // YYYY-MM-DD days off (holiday, vacation)
    // One-off hours on a date, on top of the weekly hours ("פתח לי את מחר 16-19"
    // from the AI chat, services/businessHoursCommand.js). Times like availability's.
    extraHours: {
      type: [new mongoose.Schema({
        date: { type: String, required: true }, // YYYY-MM-DD
        startTime: { type: String, required: true }, // e.g. "04:00 PM"
        endTime: { type: String, required: true }
      }, { _id: false })],
      default: []
    },
    // Phase 1 online payment: the business's own payment link (services/providerBusiness.js).
    payment: {
      mode: { type: String, enum: ['onsite', 'deposit', 'full'], default: 'onsite' },
      link: { type: String, default: '' },
      depositAmount: { type: Number, default: 0, min: 0 },
      policy: { type: String, default: '' } // cancellation / refund policy shown before paying
    }
  },
  siriKeyHash: { type: String, index: { unique: true, sparse: true } }, // SHA-256 of the personal Siri/Shortcuts key
  siriKeyCreatedAt: { type: Date },
  // SHA-256 hashes of keys the iPhone app keeps for its built-in Siri command (one per device, newest last).
  siriAppKeyHashes: { type: [String], default: undefined, index: true },
  // Evening digest: a push the evening before with tomorrow's schedule (services/eveningDigest).
  eveningDigest: {
    enabled: { type: Boolean, default: false },
    time: { type: String, default: '21:00' }, // "HH:mm" in `timezone`
    timezone: { type: String },
    lang: { type: String, default: 'he' },
    nextFireAt: { type: Date },
    lastSentAt: { type: Date }
  },
  // Morning brief (Pro): a push in the morning with today's schedule (services/eveningDigest, kind 'morning').
  morningBrief: {
    enabled: { type: Boolean, default: false },
    time: { type: String, default: '07:00' },
    timezone: { type: String },
    lang: { type: String, default: 'he' },
    nextFireAt: { type: Date },
    lastSentAt: { type: Date }
  },
  createdAt: { type: Date, default: Date.now }
});

// Index for the public provider directory browse/search queries.
userSchema.index({ 'providerProfile.enabled': 1, 'providerProfile.category': 1 });
// One business per public address. Partial, so the many users without a business never collide.
userSchema.index(
  { 'providerProfile.slug': 1 },
  { unique: true, partialFilterExpression: { 'providerProfile.slug': { $type: 'string' } } }
);
userSchema.index({ 'eveningDigest.enabled': 1, 'eveningDigest.nextFireAt': 1 }, { sparse: true });
userSchema.index({ 'morningBrief.enabled': 1, 'morningBrief.nextFireAt': 1 }, { sparse: true });

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
