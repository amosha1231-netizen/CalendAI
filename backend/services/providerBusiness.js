// ──────────────────────────────────────────────
// Business helpers for the provider ("נותן שירות") booking flow:
// the public page address (slug), booking rules (minimum notice, how far
// ahead), and the short text used in owner notifications. Pure functions,
// no DB access, so they can be unit-tested directly.
// ──────────────────────────────────────────────

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const RESERVED_SLUGS = new Set(['admin', 'api', 'app', 'book', 'calendai', 'help', 'login', 'new', 'support', 'www']);

const DEFAULT_MIN_NOTICE_MINUTES = 60;
const DEFAULT_MAX_DAYS_AHEAD = 60;
const MAX_MIN_NOTICE_MINUTES = 7 * 24 * 60;
const MAX_DAYS_AHEAD = 365;

const DAY_NAMES_HE = { Sunday: 'ראשון', Monday: 'שני', Tuesday: 'שלישי', Wednesday: 'רביעי', Thursday: 'חמישי', Friday: 'שישי', Saturday: 'שבת' };

/** Lower-cases and trims a requested address. Returns null when it isn't a valid one. */
function normalizeSlug(input) {
  if (typeof input !== 'string') return null;
  const slug = input.trim().toLowerCase();
  if (!SLUG_RE.test(slug) || slug.includes('--')) return null;
  if (RESERVED_SLUGS.has(slug)) return null;
  return slug;
}

/**
 * A first suggestion for a business address, from the Latin letters and
 * digits in its name ("Studio Dana 2" → "studio-dana-2"). Hebrew-only names
 * have no Latin part, so they get "biz-" plus a short random tail.
 */
function slugFromName(name, randomTail = () => Math.random().toString(36).slice(2, 7)) {
  const latin = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  const base = latin.length >= 3 ? latin : `biz-${randomTail()}`;
  return normalizeSlug(base) || `biz-${randomTail()}`;
}

/** Clamp a booking-rule number into [min, max]; falls back when missing or invalid. */
function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function minNoticeMinutesOf(profile) {
  return clampInt(profile?.minNoticeMinutes, 0, MAX_MIN_NOTICE_MINUTES, DEFAULT_MIN_NOTICE_MINUTES);
}

function maxDaysAheadOf(profile) {
  return clampInt(profile?.maxDaysAhead, 1, MAX_DAYS_AHEAD, DEFAULT_MAX_DAYS_AHEAD);
}

/** Whole days from ISO date `fromIso` to ISO date `toIso` (both 'YYYY-MM-DD'). */
function daysBetweenIso(fromIso, toIso) {
  const a = Date.UTC(+fromIso.slice(0, 4), +fromIso.slice(5, 7) - 1, +fromIso.slice(8, 10));
  const b = Date.UTC(+toIso.slice(0, 4), +toIso.slice(5, 7) - 1, +toIso.slice(8, 10));
  return Math.round((b - a) / 86400000);
}

/** ISO date `days` days after `iso`. */
function addDaysIso(iso, days) {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Filter slot candidates ({startMin}) on `dateStr` by the provider's booking
 * window: nothing that starts sooner than `minNoticeMinutes` from now, and no
 * date more than `maxDaysAhead` days ahead. `todayIso` / `nowMin` are "now"
 * in the provider's own timezone. With minNotice 0 this is exactly the old
 * "never offer a slot that already started today" rule.
 */
function applyBookingWindow(candidates, { dateStr, todayIso, nowMin, minNoticeMinutes, maxDaysAhead }) {
  const dayOffset = daysBetweenIso(todayIso, dateStr);
  if (dayOffset < 0) return [];
  if (maxDaysAhead && dayOffset > maxDaysAhead) return [];
  const earliest = nowMin + (minNoticeMinutes || 0);
  return candidates.filter(c => dayOffset * 1440 + c.startMin >= earliest);
}

/** "09:45 AM" → "09:45" (24h). Leaves anything it can't read unchanged. */
function to24h(time12) {
  const m = String(time12 || '').match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return String(time12 || '');
  let h = parseInt(m[1], 10) % 12;
  if (m[3].toUpperCase() === 'PM') h += 12;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/** Short Hebrew line for an owner notification: "דנה · תספורת · יום שני 30.11 09:45". */
function bookingSummaryHe(booking) {
  const [, mm, dd] = String(booking.date || '').split('-');
  const day = DAY_NAMES_HE[booking.day] || '';
  const when = `יום ${day} ${dd ? `${Number(dd)}.${Number(mm)}` : ''} ${to24h(booking.startTime)}`.replace(/\s+/g, ' ').trim();
  return [booking.guestName, booking.serviceName, when].filter(Boolean).join(' · ');
}


// ── Online payment, phase 1: the business's own payment link ──
// CalendAI never touches the money. The business pastes a link it already has
// (Bit, PayBox, a Grow page...), the customer pays there, and the owner marks
// the appointment as paid. 'onsite' (pay at the appointment) is the default.
const PAYMENT_MODES = ['onsite', 'deposit', 'full'];
const MAX_PAYMENT_POLICY = 500;
const MAX_DEPOSIT = 100000;

/** An https link only, at most 500 characters; anything else → null. */
function normalizePaymentLink(input) {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw || raw.length > 500) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || !url.hostname.includes('.') || url.username || url.password) return null;
  return url.toString();
}

/**
 * Validates the owner's payment settings from PUT /api/providers/me.
 * Returns { value } with the clean settings, or { error } (Hebrew, for the owner).
 */
function normalizePaymentSettings(input) {
  if (!input || typeof input !== 'object') return { error: 'הגדרות התשלום לא תקינות.' };
  const mode = PAYMENT_MODES.includes(input.mode) ? input.mode : null;
  if (!mode) return { error: 'אופן התשלום לא תקין.' };
  const policy = typeof input.policy === 'string' ? input.policy.trim().slice(0, MAX_PAYMENT_POLICY) : '';
  const rawLink = typeof input.link === 'string' ? input.link.trim() : '';
  const link = rawLink ? normalizePaymentLink(rawLink) : '';
  if (rawLink && !link) return { error: 'קישור התשלום צריך להתחיל ב-https://' };
  let depositAmount = 0;
  if (mode === 'deposit') {
    depositAmount = Number(input.depositAmount);
    if (!Number.isFinite(depositAmount) || depositAmount <= 0 || depositAmount > MAX_DEPOSIT) {
      return { error: 'סכום המקדמה צריך להיות גדול מ-0.' };
    }
    depositAmount = Math.round(depositAmount * 100) / 100;
  }
  if (mode !== 'onsite' && !link) return { error: 'כדי לגבות תשלום מראש צריך להדביק קישור תשלום.' };
  return { value: { mode, link: link || '', depositAmount, policy } };
}

/** How much the customer pays up front for this service (0 = nothing online). */
function amountDueFor(payment, service) {
  if (!payment || !payment.link || !PAYMENT_MODES.includes(payment.mode)) return 0;
  if (payment.mode === 'deposit') return Number(payment.depositAmount) || 0;
  if (payment.mode === 'full') return Number(service?.price) || 0;
  return 0;
}

/** What the public page shows about payment, or null when it is pay-at-the-appointment. */
function publicPaymentView(payment) {
  if (!payment || payment.mode === 'onsite' || !PAYMENT_MODES.includes(payment.mode) || !normalizePaymentLink(payment.link)) return null;
  return {
    mode: payment.mode,
    link: payment.link,
    depositAmount: payment.mode === 'deposit' ? Number(payment.depositAmount) || 0 : 0,
    policy: payment.policy || ''
  };
}

// Days the business is closed (holiday, vacation, sick day), as YYYY-MM-DD.
const MAX_CLOSED_DATES = 120;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Clean a closed-dates list from the client: real calendar dates only, no
 * duplicates, past dates (before todayIso) dropped, sorted, capped.
 * Returns null when the input is not an array.
 */
function normalizeClosedDates(input, todayIso) {
  if (!Array.isArray(input)) return null;
  const out = new Set();
  for (const d of input) {
    if (typeof d !== 'string' || !ISO_DATE_RE.test(d)) continue;
    const [y, m, day] = d.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, day));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== day) continue;
    if (todayIso && d < todayIso) continue;
    out.add(d);
  }
  return [...out].sort().slice(0, MAX_CLOSED_DATES);
}

function isClosedOn(profile, dateStr) {
  return Array.isArray(profile?.closedDates) && profile.closedDates.includes(dateStr);
}

module.exports = {
  MAX_CLOSED_DATES,
  normalizeClosedDates,
  isClosedOn,
  PAYMENT_MODES,
  normalizePaymentLink,
  normalizePaymentSettings,
  amountDueFor,
  publicPaymentView,
  DEFAULT_MIN_NOTICE_MINUTES,
  DEFAULT_MAX_DAYS_AHEAD,
  MAX_MIN_NOTICE_MINUTES,
  MAX_DAYS_AHEAD,
  normalizeSlug,
  slugFromName,
  clampInt,
  minNoticeMinutesOf,
  maxDaysAheadOf,
  daysBetweenIso,
  addDaysIso,
  applyBookingWindow,
  to24h,
  bookingSummaryHe
};
