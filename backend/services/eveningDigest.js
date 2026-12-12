/**
 * Evening digest — one push the evening before, listing tomorrow's schedule.
 *
 * Settings live on the user (user.eveningDigest: enabled, time "HH:mm",
 * timezone, lang, nextFireAt). Every tick the dispatcher loads users whose
 * nextFireAt has passed, claims each one atomically (same pattern as the
 * reminder dispatcher, so two server instances never double-send), moves
 * nextFireAt to the next evening, and pushes a summary of the following day:
 * the local CalendAI schedule plus Google Calendar events when connected.
 *
 * The same dispatcher also runs the morning brief (user.morningBrief, Pro
 * only): today's schedule in the morning. The evening digest opens with a
 * short recap of the day that is ending (events, tasks done).
 *
 * Both also carry up to two calendar alerts (overlaps, an event at 3 AM that
 * was probably meant for 3 PM, see calendarAlerts.js).
 *
 * Never sent on Shabbat or Jewish holidays; a digest that is more than STALE_MS late (server
 * asleep) is skipped instead of arriving in the middle of the night.
 */
const { computeNextFire } = require('./reminderSchedule');
const { getScheduleEventsForDate } = require('./scheduleOccurrence');
const { buildAlertLines } = require('./calendarAlerts');

const STALE_MS = 30 * 60 * 1000;
const BATCH = 200;
const MAX_LISTED = 5;
const DEFAULT_TIME = '21:00';
const MORNING_DEFAULT_TIME = '07:00';

/** What differs between the evening digest and the morning brief. */
const KINDS = {
  evening: { field: 'eveningDigest', dayOffset: 1, defaultTime: DEFAULT_TIME, when: 'tomorrow', tag: 'digest', pro: false },
  morning: { field: 'morningBrief', dayOffset: 0, defaultTime: MORNING_DEFAULT_TIME, when: 'today', tag: 'brief', pro: true }
};

const DAY_NAMES = {
  he: ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
};

/** YYYY-MM-DD of `instant` in `timeZone`. */
function isoDayInZone(instant, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

function addDays(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function weekdayOf(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** The digest's own schedule, shaped like a daily reminder for computeNextFire. */
function asDailyReminder(digest, defaultTime = DEFAULT_TIME) {
  return { frequency: 'daily', time: (digest && digest.time) || defaultTime, timezone: digest && digest.timezone };
}

function nextDigestFire(digest, after, isShabbatAt, defaultTime = DEFAULT_TIME) {
  const isBlocked = typeof isShabbatAt === 'function'
    ? instant => isShabbatAt(instant, digest && digest.timezone)
    : null;
  return computeNextFire(asDailyReminder(digest, defaultTime), after, { isBlocked });
}

/** Sort, drop duplicates (an event synced to Google shows up twice) and keep timed ones first. */
function mergeEvents(lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const e of list || []) {
      if (!e || !e.title) continue;
      const key = `${e.allDay ? 'all' : (e.startTime || '')}|${String(e.title).trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(e);
    }
  }
  return out.sort((a, b) => {
    if (!!a.allDay !== !!b.allDay) return a.allDay ? -1 : 1;
    return String(a.startTime || '').localeCompare(String(b.startTime || ''));
  });
}

/** One line recapping the day that is ending: "היום: 4 אירועים · 2 משימות בוצעו ✓". */
function buildRecapLine(recap, lang = 'he') {
  if (!recap) return '';
  const he = lang === 'he';
  const parts = [];
  const n = recap.events || 0;
  const done = recap.tasksDone || 0;
  if (n > 0) parts.push(he ? (n === 1 ? 'אירוע אחד' : `${n} אירועים`) : (n === 1 ? '1 event' : `${n} events`));
  if (done > 0) parts.push(he ? (done === 1 ? 'משימה אחת בוצעה ✓' : `${done} משימות בוצעו ✓`) : (done === 1 ? '1 task done ✓' : `${done} tasks done ✓`));
  if (!parts.length) return '';
  return `${he ? 'היום' : 'Today'}: ${parts.join(' · ')}`;
}

/**
 * Push title + body for a day's events. `when` is 'tomorrow' (evening digest)
 * or 'today' (morning brief); `recap` adds a first line about the day that is
 * ending. Pure, so it's easy to test.
 */
function buildDigestMessage(events, { lang = 'he', isoDate, when = 'tomorrow', recap = null } = {}) {
  const he = lang === 'he';
  const today = when === 'today';
  const dayName = (he ? DAY_NAMES.he : DAY_NAMES.en)[weekdayOf(isoDate)];
  const title = today
    ? (he ? `☀️ הלו״ז שלך להיום (יום ${dayName})` : `☀️ Your schedule for today (${dayName})`)
    : (he ? `🌙 הלו״ז שלך למחר (יום ${dayName})` : `🌙 Your schedule for tomorrow (${dayName})`);
  const recapLine = today ? '' : buildRecapLine(recap, lang);
  const withRecap = body => (recapLine ? `${recapLine}\n${body}` : body);
  if (!events.length) {
    const free = today
      ? (he ? 'היום אין אירועים ביומן. יום פנוי ✨' : 'Nothing on the calendar today. A free day ✨')
      : (he ? 'מחר אין אירועים ביומן. יום פנוי ✨' : 'Nothing on the calendar tomorrow. A free day ✨');
    return { title, body: withRecap(free) };
  }
  const line = e => (e.allDay ? `${he ? 'כל היום' : 'All day'} · ${e.title}` : `${e.startTime} ${e.title}`);
  const listed = events.slice(0, MAX_LISTED).map(line);
  const extra = events.length - listed.length;
  if (extra > 0) listed.push(he ? `ועוד ${extra}…` : `and ${extra} more…`);
  const count = he
    ? (events.length === 1 ? 'אירוע אחד' : `${events.length} אירועים`)
    : (events.length === 1 ? '1 event' : `${events.length} events`);
  const first = events.find(e => !e.allDay);
  const head = first ? (he ? `${count}, הראשון ב-${first.startTime}` : `${count}, first at ${first.startTime}`) : count;
  const intro = recapLine ? (he ? `${today ? 'היום' : 'מחר'}: ${head}` : `${today ? 'Today' : 'Tomorrow'}: ${head}`) : head;
  const alerts = buildAlertLines(events, lang);
  const alertBlock = alerts.length ? `${alerts.join('\n')}\n` : '';
  return { title, body: withRecap(`${intro}\n${alertBlock}${listed.join('\n')}`) };
}

function localEventsFor(user, isoDate, todayIso) {
  return getScheduleEventsForDate(user.schedule || {}, isoDate, todayIso)
    .map(e => ({ title: e.title, startTime: e.startTime || '', endTime: e.endTime || '', allDay: !e.startTime }));
}

function createDigestDispatcher({
  User, PushSubscription, push, isShabbatAt, fetchGoogleEvents, TaskCheckin, isPro,
  kind = 'evening', now = () => new Date(), logger = console
}) {
  const cfg = KINDS[kind] || KINDS.evening;
  const field = cfg.field;
  const label = kind === 'morning' ? '[Brief]' : '[Digest]';

  async function eventsOn(user, isoDate, todayIso, tz) {
    const lists = [localEventsFor(user, isoDate, todayIso)];
    if (typeof fetchGoogleEvents === 'function' && user.googleAccessToken) {
      try {
        lists.push(await fetchGoogleEvents(user, isoDate, tz));
      } catch (err) {
        logger.warn(`${label} Google Calendar read failed for ${user._id}: ${err.message}`);
      }
    }
    return mergeEvents(lists);
  }

  /** The day the push is about (tomorrow for the evening digest, today for the morning brief). */
  async function eventsForTomorrow(user, fireAt) {
    const tz = user[field].timezone || 'Asia/Jerusalem';
    const todayIso = isoDayInZone(fireAt, tz);
    const isoDate = addDays(todayIso, cfg.dayOffset);
    return { isoDate, todayIso, events: await eventsOn(user, isoDate, todayIso, tz) };
  }

  /** Evening only: how the day that is ending went. */
  async function recapOfToday(user, todayIso) {
    const tz = user[field].timezone || 'Asia/Jerusalem';
    const [events, tasksDone] = await Promise.all([
      eventsOn(user, todayIso, todayIso, tz).catch(() => []),
      TaskCheckin ? TaskCheckin.countDocuments({ userId: user._id, date: todayIso, status: 'done' }).catch(() => 0) : 0
    ]);
    return { events: events.length, tasksDone };
  }

  async function deliver(user, fireAt) {
    const subs = await PushSubscription.find({ userId: user._id }).lean();
    if (!subs.length) return { sent: 0 };
    const { isoDate, todayIso, events } = await eventsForTomorrow(user, fireAt);
    const recap = cfg.when === 'tomorrow' ? await recapOfToday(user, todayIso) : null;
    const { title, body } = buildDigestMessage(events, { lang: user[field].lang, isoDate, when: cfg.when, recap });
    const payload = { type: 'digest', title, body, tag: `${cfg.tag}-${isoDate}`, url: '/' };
    let sent = 0;
    for (const sub of subs) {
      const result = await push.send(sub, payload);
      if (result.ok) sent++;
      else if (result.gone) await PushSubscription.deleteOne({ _id: sub._id }).catch(() => {});
      else if (result.error !== 'not-configured') logger.warn(`${label} push to ${sub._id} failed: ${result.error}`);
    }
    return { sent };
  }

  async function tick() {
    const current = now();
    const due = await User.find(
      { [`${field}.enabled`]: true, [`${field}.nextFireAt`]: { $lte: current } },
      { [field]: 1, schedule: 1, googleAccessToken: 1, googleRefreshToken: 1, proExpiresAt: 1 }
    ).sort({ [`${field}.nextFireAt`]: 1 }).limit(BATCH).lean();
    let fired = 0;
    let skipped = 0;
    for (const user of due) {
      const settings = user[field];
      const fireAt = new Date(settings.nextFireAt);
      const next = nextDigestFire(settings, current, isShabbatAt, cfg.defaultTime);
      const claimed = await User.findOneAndUpdate(
        { _id: user._id, [`${field}.enabled`]: true, [`${field}.nextFireAt`]: settings.nextFireAt },
        { $set: { [`${field}.nextFireAt`]: next, [`${field}.lastSentAt`]: current } },
        { new: true, projection: { _id: 1 } }
      );
      if (!claimed) continue;
      if (current.getTime() - fireAt.getTime() > STALE_MS) { skipped++; continue; }
      if (typeof isShabbatAt === 'function' && isShabbatAt(current, settings.timezone)) { skipped++; continue; }
      // The morning brief is a Pro feature: a lapsed subscription keeps the setting but gets no push.
      if (cfg.pro && typeof isPro === 'function' && !isPro(user, current.getTime())) { skipped++; continue; }
      try {
        await deliver(user, fireAt);
        fired++;
      } catch (err) {
        logger.error(`${label} delivery failed:`, err.message);
      }
    }
    return { due: due.length, fired, skipped };
  }

  function start(intervalMs = 60000, isReady = () => true) {
    let running = false;
    const run = async () => {
      if (running || !isReady()) return;
      running = true;
      try { await tick(); } catch (err) { logger.error(`${label} tick failed:`, err.message); } finally { running = false; }
    };
    const timer = setInterval(run, intervalMs);
    if (timer.unref) timer.unref();
    run();
    return () => clearInterval(timer);
  }

  return { tick, start, deliver, eventsForTomorrow, recapOfToday };
}

module.exports = {
  createDigestDispatcher, buildDigestMessage, buildRecapLine, mergeEvents, nextDigestFire, isoDayInZone, addDays,
  DEFAULT_TIME, MORNING_DEFAULT_TIME, STALE_MS, KINDS
};
