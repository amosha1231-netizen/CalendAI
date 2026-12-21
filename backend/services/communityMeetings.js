// ──────────────────────────────────────────────
// Recurring community meetings: the rules that need no database (input
// checks, which dates the meeting really happens on, the calendar entries a
// member gets, push texts) plus the dispatcher that sends "starts in an hour"
// reminders. Times are Israel local time.
//
// Dates the meeting does NOT happen on: cancelled dates, the original date of
// a moved occurrence, and (when skipHolidays is on) the Jewish holidays on
// which work is forbidden. Shabbat itself cannot be chosen (the app respects it).
// ──────────────────────────────────────────────
const { hasBlockedWord, israelDate, addDays, israelTimeToUtc } = require('./challengeCommunity');
const { makeJoinCode, normalizeCode } = require('./courseHomework');

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const MAX_MEETINGS_PER_ORGANIZER = 10;
const MAX_MEMBERS = 500;
const MESSAGE_DAILY_LIMIT = 20;
const REPORTS_TO_HIDE = 3;
const REMIND_CHOICES = [0, 15, 30, 60, 120, 1440];
const HORIZON_DAYS = 400; // how far ahead holidays are pre-skipped in a member's calendar
const FRIDAY_LATEST_END = 15 * 60; // Friday meetings must end by 15:00

const hmRe = /^([01]\d|2[0-3]):[0-5]\d$/;
const dateRe = /^\d{4}-\d{2}-\d{2}$/;

const weekdayIndex = dateKey => { const [y, m, d] = dateKey.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const dayNameOf = dateKey => DAY_NAMES[weekdayIndex(dateKey)];
const toMinutes = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const fromMinutes = min => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const endOf = (startTime, durationMin) => fromMinutes(Math.min(toMinutes(startTime) + durationMin, 24 * 60 - 1));
function validDateKey(s) {
  if (!dateRe.test(String(s || ''))) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** "18:30" → "06:30 PM" (the format of the calendar's own events). */
function to12h(hm) {
  const [h, m] = hm.split(':').map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

const hebrewParts = new Intl.DateTimeFormat('en-u-ca-hebrew', { timeZone: 'UTC', month: 'long', day: 'numeric' });
/** True on the days of a Jewish holiday on which work is forbidden (Israel): RH, YK, Sukkot, Shemini Atzeret, Pesach, Shavuot. */
function isYomTov(dateKey) {
  try {
    const parts = hebrewParts.formatToParts(new Date(`${dateKey}T12:00:00Z`));
    const day = Number(parts.find(p => p.type === 'day')?.value);
    const month = parts.find(p => p.type === 'month')?.value;
    if (month === 'Tishri') return [1, 2, 10, 15, 22].includes(day);
    if (month === 'Nisan') return day === 15 || day === 21;
    if (month === 'Sivan') return day === 6;
    return false;
  } catch (e) {
    return false;
  }
}

/** Friday meetings must end before Shabbat comes in; Saturday is not offered. */
function checkShabbatTime(dayIndex, startTime, durationMin) {
  if (dayIndex === 6) return 'המפגש לא יכול להיות בשבת.';
  if (dayIndex === 5 && toMinutes(startTime) + durationMin > FRIDAY_LATEST_END) return 'בימי שישי המפגש צריך להסתיים עד 15:00.';
  return null;
}

function cleanText(raw, max) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * Checks the organizer's form. `day` is a weekday name or index 0-6.
 * @returns {{ values } | { error, code }}
 */
function checkMeetingInput(body = {}, { partial = false } = {}) {
  const out = {};
  const has = k => body[k] !== undefined && body[k] !== null;
  if (!partial || has('title')) {
    const title = cleanText(body.title, 200);
    if (!title) return { error: 'נדרש שם למפגש.', code: 'empty' };
    if (title.length > 80) return { error: 'שם המפגש עד 80 תווים.', code: 'too_long' };
    if (hasBlockedWord(title)) return { error: 'השם כולל מילים פוגעניות.', code: 'blocked' };
    out.title = title;
  }
  if (!partial || has('emoji')) out.emoji = Array.from(String(body.emoji || '👥').trim()).slice(0, 2).join('') || '👥';
  if (!partial || has('day')) {
    const idx = typeof body.day === 'number' ? body.day : (/^\d$/.test(String(body.day)) ? Number(body.day) : DAY_NAMES.indexOf(body.day));
    if (!(idx >= 0 && idx <= 6)) return { error: 'בחרו יום בשבוע.', code: 'day' };
    out.day = DAY_NAMES[idx];
  }
  if (!partial || has('startTime')) {
    if (!hmRe.test(String(body.startTime || ''))) return { error: 'שעת ההתחלה לא תקינה.', code: 'time' };
    out.startTime = body.startTime;
  }
  if (!partial || has('durationMin')) {
    const dur = has('durationMin') ? Number(body.durationMin) : 120;
    if (!Number.isInteger(dur) || dur < 15 || dur > 720) return { error: 'משך המפגש בין 15 דקות ל-12 שעות.', code: 'duration' };
    out.durationMin = dur;
  }
  if (!partial || has('place')) {
    const place = cleanText(body.place, 200);
    if (place.length > 100) return { error: 'המיקום עד 100 תווים.', code: 'too_long' };
    if (hasBlockedWord(place)) return { error: 'המיקום כולל מילים פוגעניות.', code: 'blocked' };
    out.place = place;
  }
  if (!partial || has('note')) {
    const note = cleanText(body.note, 400);
    if (note.length > 300) return { error: 'ההערה עד 300 תווים.', code: 'too_long' };
    if (hasBlockedWord(note)) return { error: 'ההערה כוללת מילים פוגעניות.', code: 'blocked' };
    out.note = note;
  }
  if (!partial || has('remindMinutes')) {
    const r = has('remindMinutes') ? Number(body.remindMinutes) : 60;
    if (!REMIND_CHOICES.includes(r)) return { error: 'זמן תזכורת לא תקין.', code: 'remind' };
    out.remindMinutes = r;
  }
  if (!partial || has('skipHolidays')) out.skipHolidays = body.skipHolidays === undefined ? true : body.skipHolidays !== false;
  return { values: out };
}

/** The final day/time must respect Shabbat; call with the merged meeting. */
function checkMeetingTime(meeting) {
  const msg = checkShabbatTime(DAY_NAMES.indexOf(meeting.day), meeting.startTime, meeting.durationMin);
  return msg ? { error: msg, code: 'shabbat' } : null;
}

/**
 * The next dates the meeting really happens (regular dates minus cancelled /
 * moved / holiday ones, plus moved occurrences), earliest first.
 * Each: { date, startTime, endTime, moved, movedFrom }.
 */
function occurrences(meeting, fromKey, limit = 8) {
  const cancelled = new Set(meeting.cancelledDates || []);
  const moves = meeting.moves || [];
  const movedAway = new Set(moves.map(m => m.from));
  const dayIdx = DAY_NAMES.indexOf(meeting.day);
  const list = [];
  for (let i = 0; i < HORIZON_DAYS && list.length < limit + moves.length; i += 1) {
    const key = addDays(fromKey, i);
    if (weekdayIndex(key) !== dayIdx) continue;
    if (cancelled.has(key) || movedAway.has(key)) continue;
    if (meeting.skipHolidays !== false && isYomTov(key)) continue;
    list.push({ date: key, startTime: meeting.startTime, endTime: endOf(meeting.startTime, meeting.durationMin), moved: false });
  }
  for (const m of moves) {
    if (m.to >= fromKey) list.push({ date: m.to, startTime: m.startTime, endTime: endOf(m.startTime, meeting.durationMin), moved: true, movedFrom: m.from });
  }
  list.sort((a, b) => (a.date + a.startTime < b.date + b.startTime ? -1 : 1));
  return list.slice(0, limit);
}

/** UTC instant a given occurrence starts (Israel wall clock). */
function startInstant(dateKey, startTime) {
  const [h, m] = startTime.split(':').map(Number);
  return new Date(israelTimeToUtc(dateKey, h).getTime() + m * 60000);
}

/** The weekly entry + one-off entries for moved occurrences, as stored in a member's schedule. */
function buildScheduleEntries(meeting, todayKey) {
  const id = String(meeting._id);
  const dayIdx = DAY_NAMES.indexOf(meeting.day);
  const base = {
    title: `${meeting.emoji || '👥'} ${meeting.title}`,
    location: 'jerusalem',
    eventType: 'activity',
    duration: meeting.durationMin,
    communityMeetingId: id,
    isCommunityMeeting: true,
    ...(meeting.place ? { place: meeting.place } : {})
  };
  let first = todayKey;
  for (let i = 0; i < 7 && weekdayIndex(first) !== dayIdx; i += 1) first = addDays(first, 1);
  const skip = new Set([...(meeting.cancelledDates || []), ...(meeting.moves || []).map(m => m.from)]);
  if (meeting.skipHolidays !== false) {
    for (let key = first; key < addDays(first, HORIZON_DAYS); key = addDays(key, 7)) if (isYomTov(key)) skip.add(key);
  }
  const entries = [{
    dayName: meeting.day,
    entry: {
      ...base, day: meeting.day, startTime: to12h(meeting.startTime), endTime: to12h(endOf(meeting.startTime, meeting.durationMin)),
      recurrence: 'weekly', targetDate: first, skipDates: [...skip].filter(d => d >= first).sort()
    }
  }];
  for (const m of meeting.moves || []) {
    if (m.to < todayKey) continue;
    const dayName = dayNameOf(m.to);
    entries.push({
      dayName,
      entry: {
        ...base, day: dayName, startTime: to12h(m.startTime), endTime: to12h(endOf(m.startTime, meeting.durationMin)),
        recurrence: 'once', targetDate: m.to
      }
    });
  }
  return entries;
}

/** Removes every entry of this meeting from a schedule object (all weekday keys and Today). */
function removeMeetingEntries(schedule, meetingId) {
  const id = String(meetingId);
  for (const key of Object.keys(schedule || {})) {
    if (Array.isArray(schedule[key])) schedule[key] = schedule[key].filter(e => !(e && e.communityMeetingId === id));
  }
  return schedule;
}

/** Replaces the meeting's entries in `schedule` with the current ones (call syncToday afterwards). */
function applyMeeting(schedule, meeting, todayKey) {
  removeMeetingEntries(schedule, meeting._id);
  for (const { dayName, entry } of buildScheduleEntries(meeting, todayKey)) {
    if (!Array.isArray(schedule[dayName])) schedule[dayName] = [];
    schedule[dayName].push(entry);
  }
  return schedule;
}

/** Counts and the first names of who answered, for one date. */
function rsvpSummary(meeting, dateKey, nameOf, viewerId) {
  const counts = { yes: 0, maybe: 0, no: 0 };
  const yes = [];
  let mine = null;
  for (const r of meeting.rsvps || []) {
    if (r.date !== dateKey) continue;
    counts[r.status] += 1;
    if (String(r.userId) === String(viewerId)) mine = r.status;
    if (r.status === 'yes' && yes.length < 12) yes.push(nameOf(r.userId));
  }
  const total = (meeting.members || []).length + 1; // + the organizer
  return { ...counts, noAnswer: Math.max(0, total - counts.yes - counts.maybe - counts.no), yesNames: yes, mine };
}

function pushText(kind, { meeting, occurrence, text }) {
  const when = occurrence ? `${DAY_HE[weekdayIndex(occurrence.date)]} ${occurrence.date.slice(8, 10)}/${occurrence.date.slice(5, 7)} ${occurrence.startTime}` : '';
  const title = `${meeting.emoji || '👥'} ${meeting.title}`;
  switch (kind) {
    case 'soon': return { title, body: `המפגש מתחיל ${meeting.remindMinutes >= 1440 ? 'מחר' : 'בקרוב'} (${when})${meeting.place ? ` · ${meeting.place}` : ''}` };
    case 'cancelled': return { title, body: `המפגש של ${when} בוטל.` };
    case 'moved': return { title, body: `המפגש הוזז ל-${when}.` };
    case 'changed': return { title, body: 'פרטי המפגש השתנו, אפשר לראות ביומן.' };
    default: return { title, body: String(text || '').slice(0, 140) };
  }
}

function isShabbatOrHolidayNow(instant, isShabbatAt) {
  try {
    if (typeof isShabbatAt === 'function' && isShabbatAt(instant, 'Asia/Jerusalem')) return true;
  } catch (e) { /* ignore */ }
  return isYomTov(israelDate(instant));
}

/**
 * Every minute or so: a push to members who did not answer "no" shortly
 * before an occurrence starts. Claimed atomically per date so two server
 * instances never double-send. Not sent on Shabbat or a holiday.
 */
function createMeetingReminderDispatcher({ CommunityMeeting, notifyUser, isShabbatAt, now = () => new Date(), logger = console }) {
  async function tick() {
    const current = now();
    if (isShabbatOrHolidayNow(current, isShabbatAt)) return { sent: 0 };
    const today = israelDate(current);
    const tomorrow = addDays(today, 1);
    const days = [...new Set([dayNameOf(today), dayNameOf(tomorrow)])];
    const meetings = await CommunityMeeting.find({ archived: false, remindMinutes: { $gt: 0 } }).lean();
    let sent = 0;
    for (const meeting of meetings) {
      const relevant = days.includes(meeting.day) || (meeting.moves || []).some(m => m.to === today || m.to === tomorrow);
      if (!relevant) continue;
      for (const occ of occurrences(meeting, today, 4)) {
        if (occ.date !== today && occ.date !== tomorrow) continue;
        const start = startInstant(occ.date, occ.startTime);
        const remindAt = new Date(start.getTime() - meeting.remindMinutes * 60000);
        if (current < remindAt || current >= start) continue;
        const claimed = await CommunityMeeting.findOneAndUpdate(
          { _id: meeting._id, remindedDates: { $ne: occ.date } },
          { $addToSet: { remindedDates: occ.date } },
          { projection: { _id: 1 } }
        );
        if (!claimed) continue;
        const declined = new Set((meeting.rsvps || []).filter(r => r.date === occ.date && r.status === 'no').map(r => String(r.userId)));
        const text = pushText('soon', { meeting, occurrence: occ });
        const everyone = [meeting.organizerId, ...(meeting.members || []).map(m => m.userId)];
        for (const uid of everyone) {
          if (declined.has(String(uid))) continue;
          const r = await notifyUser(uid, { ...text, url: `/?meeting=${meeting._id}`, tag: `meeting-${meeting._id}-${occ.date}` });
          sent += r?.sent || 0;
        }
      }
    }
    return { sent };
  }
  return {
    tick,
    start(intervalMs = 60 * 1000, isReady = () => true) {
      const run = () => { if (isReady()) tick().catch(err => logger.warn('[Meetings] reminder tick failed:', err.message)); };
      const handle = setInterval(run, intervalMs);
      if (handle.unref) handle.unref();
      return handle;
    }
  };
}

module.exports = {
  DAY_NAMES, MAX_MEETINGS_PER_ORGANIZER, MAX_MEMBERS, MESSAGE_DAILY_LIMIT, REPORTS_TO_HIDE, REMIND_CHOICES,
  makeJoinCode, normalizeCode, validDateKey, weekdayIndex, dayNameOf, endOf, to12h, isYomTov,
  checkShabbatTime, checkMeetingInput, checkMeetingTime, occurrences, startInstant,
  buildScheduleEntries, removeMeetingEntries, applyMeeting, rsvpSummary, pushText, isShabbatOrHolidayNow,
  createMeetingReminderDispatcher
};
