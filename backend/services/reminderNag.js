// ──────────────────────────────────────────────
// Reminder vs notification.
//
// A reminder ("תזכורת") keeps pinging every NAG_INTERVAL_MS, up to NAG_REPEATS
// more times, until the user taps "done". A notification ("התראה") pings once.
// Reminders made before this existed have no `nag` field and count as reminders.
// ──────────────────────────────────────────────

const NAG_INTERVAL_MS = 5 * 60 * 1000;
const NAG_REPEATS = 3;

// "שלח לי התראה", "רק פינג", "notify me": one ping, no repeats.
const SINGLE_PING_RE = /(התרא[הותי]|תתריע|להתריע|פינג|רק פעם אחת|בלי לחזור|בלי חזרות|\bping\b|\bnotif(?:y|ication)\b|\bonce only\b|\bjust once\b)/i;

function isSinglePingText(text) {
  return typeof text === 'string' && SINGLE_PING_RE.test(text);
}

function wantsNag(reminder) {
  return Boolean(reminder) && reminder.nag !== false;
}

/** The repeat times after an occurrence at `fireAt` (Date or ms), oldest first. */
function nagTimesFor(fireAt) {
  const base = fireAt instanceof Date ? fireAt.getTime() : Number(fireAt);
  if (!Number.isFinite(base)) return [];
  return Array.from({ length: NAG_REPEATS }, (_, i) => new Date(base + (i + 1) * NAG_INTERVAL_MS));
}

/** True when the occurrence at `fireAt` was already confirmed. */
function isAcked(reminder, fireAt) {
  if (!reminder || !reminder.ackedFireAt || !fireAt) return false;
  return new Date(reminder.ackedFireAt).getTime() >= new Date(fireAt).getTime();
}

module.exports = { NAG_INTERVAL_MS, NAG_REPEATS, isSinglePingText, wantsNag, nagTimesFor, isAcked };
