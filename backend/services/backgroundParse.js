// ──────────────────────────────────────────────
// The AI's proposal when the user leaves the app before approving it.
//
// The app shows what the AI understood on a card and saves only after the user
// presses "add". If the user switches away (or locks the phone) while the AI is
// still working, or while the card is open, the app tells the server
// (POST /api/parse-schedule/background). The server then waits a short grace
// period (the user may come straight back), saves the proposal itself and sends
// a push: "I scheduled X for you".
//
// Only plain additions are saved on their own. A proposal that overlaps an
// existing activity is NOT saved; the user gets a push that it waits for them.
// Cancel/skip requests and business-hours changes never come here at all.
// When the user comes back, the app asks for the outcome (cancel) and either
// keeps its card (nothing happened yet) or shows what was saved.
// ──────────────────────────────────────────────

const GRACE_MS = 5000;
const WANTED_TTL_MS = 3 * 60 * 1000;
const RESULT_TTL_MS = 10 * 60 * 1000;
const MAX_LISTED = 3;

const DAY_HE = { Sunday: 'ראשון', Monday: 'שני', Tuesday: 'שלישי', Wednesday: 'רביעי', Thursday: 'חמישי', Friday: 'שישי', Saturday: 'שבת' };

/** True for a proposal that can be saved without asking: events, none of them overlapping something. */
function isAutoSaveable(events, hasConflicts = false) {
  if (hasConflicts) return false;
  if (!Array.isArray(events) || events.length === 0) return false;
  return events.every(ev => ev && !(Array.isArray(ev.conflicts) && ev.conflicts.length > 0));
}

function describeEvent(ev, lang) {
  const title = String(ev.title || '').trim();
  let when = '';
  const iso = typeof ev.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(ev.targetDate) ? ev.targetDate.slice(0, 10) : '';
  if (iso) when = `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  else if (ev.day && ev.day !== 'Today') when = lang === 'he' ? `יום ${DAY_HE[ev.day] || ev.day}` : ev.day;
  const time = ev.startTime ? ` ${ev.startTime}` : '';
  const detail = `${when}${time}`.trim();
  return detail ? `${title} (${detail})` : title;
}

function listEvents(events, lang) {
  const shown = events.slice(0, MAX_LISTED).map(ev => describeEvent(ev, lang));
  const more = events.length - shown.length;
  if (more > 0) shown.push(lang === 'he' ? `ועוד ${more}` : `and ${more} more`);
  return shown.join(lang === 'he' ? ', ' : ', ');
}

function savedMessage(events, lang) {
  return lang === 'he' ? `קבעתי לך: ${listEvents(events, lang)}` : `I scheduled for you: ${listEvents(events, lang)}`;
}

function waitingMessage(events, lang) {
  return lang === 'he'
    ? `הצעתי: ${listEvents(events, lang)}. פתח/י את CalendAI כדי לאשר`
    : `I suggested: ${listEvents(events, lang)}. Open CalendAI to approve`;
}

/**
 * commit(userId, events, ctx) saves the events and resolves { replyMessage, events };
 * notify(userId, { title, body }) sends the push (never throws, already skips
 * Shabbat and holidays); timers are injectable for tests.
 */
function createBackgroundSaver({
  commit, notify, graceMs = GRACE_MS, now = () => Date.now(),
  setTimer = setTimeout, clearTimer = clearTimeout, logger = console
}) {
  const users = new Map(); // userId -> { timer, wanted, saved }

  function entry(userId) {
    let e = users.get(userId);
    if (!e) { e = { timer: null, wanted: null, saved: null }; users.set(userId, e); }
    return e;
  }

  function drop(userId) {
    const e = users.get(userId);
    if (e && !e.timer && !e.wanted && !e.saved) users.delete(userId);
  }

  async function finish(userId, events, ctx) {
    const lang = ctx.lang === 'en' ? 'en' : 'he';
    try {
      const result = await commit(userId, events, ctx);
      const e = entry(userId);
      e.saved = {
        at: now(), message: savedMessage(events, lang), input: events,
        events: result && result.events ? result.events : events,
        reminderIds: result && Array.isArray(result.reminders) ? result.reminders.map(r => r && r.id).filter(Boolean) : [],
        replyMessage: result && result.replyMessage
      };
      await notify(userId, { title: 'CalendAI', body: e.saved.message, tag: 'ai-auto-saved' });
    } catch (err) {
      logger.error('[BackgroundParse] auto-save failed:', err && err.message);
    } finally {
      const e = users.get(userId);
      if (e) e.timer = null;
    }
  }

  function arm(userId, events, ctx) {
    const e = entry(userId);
    e.wanted = null;
    if (e.timer) clearTimer(e.timer);
    const lang = ctx.lang === 'en' ? 'en' : 'he';
    if (!isAutoSaveable(events, ctx.hasConflicts)) {
      // Overlaps something: do not decide for the user, only tell them it is waiting.
      e.timer = setTimer(() => {
        e.timer = null;
        Promise.resolve(notify(userId, { title: 'CalendAI', body: waitingMessage(events, lang), tag: 'ai-waiting' })).catch(() => {});
        drop(userId);
      }, graceMs);
      return 'waiting';
    }
    e.timer = setTimer(() => { finish(userId, events, ctx); }, graceMs);
    return 'armed';
  }

  return {
    /** The app went to the background. `events` is the proposal when it is already known. */
    leave(userId, { key, events, ctx }) {
      if (!userId) return 'ignored';
      if (Array.isArray(events) && events.length) return arm(userId, events, ctx);
      const e = entry(userId);
      e.wanted = { key, ctx, until: now() + WANTED_TTL_MS };
      return 'wanted';
    },
    /** The AI answered a request: start the countdown if the user already left. */
    previewReady(userId, key, events) {
      const e = users.get(userId);
      if (!e || !e.wanted || e.wanted.key !== key) return false;
      if (e.wanted.until < now()) { e.wanted = null; drop(userId); return false; }
      arm(userId, events, e.wanted.ctx);
      return true;
    },
    /**
     * The user came back (or confirmed). Stops a countdown that has not fired
     * and returns what was already saved for them, once.
     */
    back(userId) {
      const e = users.get(userId);
      if (!e) return { saved: null };
      if (e.timer) { clearTimer(e.timer); e.timer = null; }
      e.wanted = null;
      const saved = e.saved && e.saved.at > now() - RESULT_TTL_MS ? e.saved : null;
      e.saved = null;
      drop(userId);
      return { saved };
    },
    get size() { return users.size; }
  };
}

module.exports = { createBackgroundSaver, isAutoSaveable, savedMessage, waitingMessage, GRACE_MS };
