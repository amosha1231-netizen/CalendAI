// ──────────────────────────────────────────────
// Business hours from the AI chat: a business owner writes
// "פתח לי את מחר 16–19" (or "סגור את יום חמישי", "תפתח כל יום ראשון 9-13")
// and the chat answers with a card to confirm before the hours change.
//
// Reading the request is plain rules, no AI call, so it costs no points and
// gives the same answer every time. Only people who have a business
// ("העסק שלי") get this; for everyone else the text goes to the AI as before.
//
// Pure functions except previewForUser (one read of the user's business).
// ──────────────────────────────────────────────

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_HE = { Sunday: 'ראשון', Monday: 'שני', Tuesday: 'שלישי', Wednesday: 'רביעי', Thursday: 'חמישי', Friday: 'שישי', Saturday: 'שבת' };
const DAY_WORDS = [
  ['ראשון', 'Sunday'], ['שני', 'Monday'], ['שלישי', 'Tuesday'], ['רביעי', 'Wednesday'],
  ['חמישי', 'Thursday'], ['שישי', 'Friday'], ['שבת', 'Saturday'],
  ['sunday', 'Sunday'], ['monday', 'Monday'], ['tuesday', 'Tuesday'], ['wednesday', 'Wednesday'],
  ['thursday', 'Thursday'], ['friday', 'Friday'], ['saturday', 'Saturday']
];

// Word edges: Hebrew letters are not \w in JS regex, so spell the edge out.
const B = '(?:^|[\\s,.!?;:()"\'])';
const E = '(?=$|[\\s,.!?;:()"\'])';

// "פתח" also starts "פתח תקווה" (a city) and "פתח" a doorway; the city is
// the common one in a scheduling request, so it never counts as "open".
const OPEN_RE = new RegExp(`${B}(?:ת?פתח(?:י|ו)?|לפתוח|נפתח|open)${E}(?!\\s*תקו)`, 'i');
const CLOSE_RE = new RegExp(`${B}(?:ת?סגור|סגרי|סגרו|לסגור|נסגור|close)${E}`, 'i');
const WEEKLY_RE = new RegExp(`${B}(?:כל|בכל|בימי|every)\\s+(?:יום\\s+)?`, 'i');
const EVENING_RE = /(בערב|אחה["״]?צ|אחר\s+הצהריים|בצהריים|בלילה|\bpm\b)/i;
const MORNING_RE = /(בבוקר|לפנה["״]?צ|\bam\b)/i;

/** 0-based weekday of an ISO date. */
function weekdayOf(iso) {
  return new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))).getUTCDay();
}

function addDaysIso(iso, days) {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Minutes since midnight → "16:00". */
function hhmm(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** "16:00" → 960, or null. */
function minutesOf24(str) {
  const m = String(str || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = +m[1];
  const mm = +m[2];
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

/** "יום רביעי, 3.12" for a reply. */
function dateLabelHe(iso) {
  return `יום ${DAY_HE[DAYS[weekdayOf(iso)]]}, ${+iso.slice(8, 10)}.${+iso.slice(5, 7)}`;
}

/**
 * Find the day the text talks about. Returns { date } or { weekly: dayName }
 * or null, and the text with that part taken out (so "3.12" isn't read as a time).
 */
function findDay(text, todayIso) {
  let rest = text;
  const take = (re) => { const m = rest.match(re); if (m) rest = rest.replace(m[0], ' '); return m; };

  // Every week on a day: "כל יום ראשון", "בימי שלישי", "every Monday".
  for (const [word, day] of DAY_WORDS) {
    const re = new RegExp(`${WEEKLY_RE.source}ב?${word}${E}`, 'i');
    if (take(re)) return { weekly: day, rest };
  }

  if (take(new RegExp(`${B}(?:ל|ב)?מחרתיים${E}`, 'i'))) return { date: addDaysIso(todayIso, 2), rest };
  if (take(new RegExp(`${B}(?:ל|ב|את\\s+)?(?:מחר|tomorrow)${E}`, 'i'))) return { date: addDaysIso(todayIso, 1), rest };
  if (take(new RegExp(`${B}(?:ל|ב|את\\s+)?(?:היום|today)${E}`, 'i'))) return { date: todayIso, rest };

  // A date written as day.month (Israeli order): 3.12, 3/12, 03.12.2026.
  const dm = take(/(?:^|[^\d:])(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?![\d:])/);
  if (dm) {
    const day = +dm[1];
    const month = +dm[2];
    let year = dm[3] ? +dm[3] : +todayIso.slice(0, 4);
    if (year < 100) year += 2000;
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day) {
      let iso = dt.toISOString().slice(0, 10);
      if (!dm[3] && iso < todayIso) iso = `${year + 1}${iso.slice(4)}`;
      return { date: iso, rest };
    }
  }

  // A weekday: "ביום שלישי", "יום ג'", "בשלישי", "Tuesday" → the next one (not today).
  for (const [word, day] of DAY_WORDS) {
    const re = new RegExp(`${B}(?:ביום\\s+|יום\\s+|את\\s+יום\\s+|ב|ל|on\\s+)?${word}${E}`, 'i');
    if (take(re)) {
      const target = DAYS.indexOf(day);
      let diff = (target - weekdayOf(todayIso) + 7) % 7;
      if (diff === 0) diff = 7;
      return { date: addDaysIso(todayIso, diff), rest };
    }
  }
  return null;
}

/**
 * Find "16-19", "16:30–19:00", "מ-16 עד 19", "בין 16 ל-19", "4 עד 7 בערב".
 * Returns { start, end } in minutes, or null.
 */
function findRange(text) {
  const m = text.match(/(?:^|[^\d:])(\d{1,2})(?::(\d{2}))?\s*(?:-|עד(?:\s+ה?-?)?|ל-?|to|until)\s*(\d{1,2})(?::(\d{2}))?(?![\d:])/i);
  if (!m) return null;
  let sh = +m[1];
  const sm = m[2] ? +m[2] : 0;
  let eh = +m[3];
  const em = m[4] ? +m[4] : 0;
  if (sh > 24 || eh > 24 || sm > 59 || em > 59) return null;

  const evening = EVENING_RE.test(text);
  const morning = MORNING_RE.test(text);
  if (evening && !morning) {
    if (sh < 12) sh += 12;
    if (eh < 12) eh += 12;
  } else if (!morning) {
    // Nobody opens a shop at 4 in the morning: "4-7" is the afternoon.
    if (sh >= 1 && sh <= 6 && eh <= 12) { sh += 12; if (eh < 12) eh += 12; }
  }
  // "10-2" → 10:00 to 14:00.
  if (eh * 60 + em <= sh * 60 + sm && eh < 12 && eh + 12 > sh) eh += 12;

  const start = sh * 60 + sm;
  let end = eh * 60 + em;
  if (end >= 1440) end = 1439;
  if (start >= 1440 || end <= start) return null;
  return { start, end };
}

/**
 * Read a business-hours request. Returns null when the text isn't one (it
 * then goes to the AI as a normal request), or one of:
 *   { action: 'open', date, start, end }          one date, extra hours
 *   { action: 'openWeekly', day, start, end }     every week on that day
 *   { action: 'close', date }                     the business is closed that day
 *   { action: 'ask', message }                    it is one, but a part is missing
 * start / end are "HH:mm" (24h).
 */
function parseHoursCommand(text, { todayIso }) {
  if (typeof text !== 'string') return null;
  const clean = text.replace(/[–—‒−]/g, '-').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > 200) return null;
  const opening = OPEN_RE.test(clean);
  const closing = !opening && CLOSE_RE.test(clean);
  if (!opening && !closing) return null;

  const found = findDay(clean, todayIso);
  const range = found ? findRange(found.rest) : findRange(clean);

  if (closing) {
    if (!found?.date) {
      // "סגור את הדלת" etc.: only a day makes it a business request.
      return null;
    }
    return { action: 'close', date: found.date };
  }

  if (!found && !range) return null; // "פתח את הקובץ": not about hours.
  if (!found) return { action: 'ask', message: 'לאיזה יום לפתוח את השעות? למשל: "פתח לי את מחר 16-19".' };
  if (!range) return { action: 'ask', message: 'באילו שעות לפתוח? למשל: "פתח לי את מחר 16-19".' };

  const day = found.weekly || DAYS[weekdayOf(found.date)];
  if (day === 'Saturday') return { action: 'ask', message: 'בשבת העסק לא פתוח לתורים. אפשר לבחור יום אחר.' };
  if (found.date && found.date < todayIso) return { action: 'ask', message: 'התאריך הזה כבר עבר.' };

  const start = hhmm(range.start);
  const end = hhmm(range.end);
  return found.weekly
    ? { action: 'openWeekly', day: found.weekly, start, end }
    : { action: 'open', date: found.date, start, end };
}

/** The confirm-card line for a parsed request (Hebrew). */
function describeHe(cmd) {
  if (cmd.action === 'open') return `לפתוח לתורים את ${dateLabelHe(cmd.date)}, משעה ${cmd.start} עד ${cmd.end}?`;
  if (cmd.action === 'openWeekly') return `לפתוח לתורים כל יום ${DAY_HE[cmd.day]}, משעה ${cmd.start} עד ${cmd.end}?`;
  if (cmd.action === 'close') return `לסגור את ${dateLabelHe(cmd.date)} לתורים? לקוחות לא יוכלו לקבוע ביום הזה.`;
  return cmd.message || '';
}

/** Whether this user has a business to change hours for. */
function hasBusiness(profile) {
  return !!(profile && (profile.enabled || (profile.businessName && profile.businessName.trim())));
}

// ── Saving a confirmed change ──

const MAX_EXTRA_HOURS = 120;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Clean the "extra hours on a date" list: real dates from today on, valid
 * ranges, Saturday dropped, sorted, capped. Times are kept in the
 * "04:00 PM" form the weekly hours use. Returns null when input isn't an array.
 */
function normalizeExtraHours(input, todayIso, timeToMinutes) {
  if (!Array.isArray(input)) return null;
  const out = [];
  const seen = new Set();
  for (const row of input) {
    if (!row || typeof row.date !== 'string' || !ISO_DATE_RE.test(row.date)) continue;
    const [y, m, d] = row.date.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) continue;
    if (todayIso && row.date < todayIso) continue;
    if (dt.getUTCDay() === 6) continue; // Shabbat
    const start = timeToMinutes(String(row.startTime || ''));
    const end = timeToMinutes(String(row.endTime || ''));
    if (start === null || end === null || end <= start) continue;
    const key = `${row.date}|${start}|${end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ date: row.date, startTime: String(row.startTime).trim().slice(0, 20), endTime: String(row.endTime).trim().slice(0, 20), _s: start });
  }
  return out
    .sort((a, b) => (a.date === b.date ? a._s - b._s : a.date < b.date ? -1 : 1))
    .slice(0, MAX_EXTRA_HOURS)
    .map(({ _s, ...row }) => row);
}

/** The extra-hours rows for one date. */
function extraHoursOn(profile, dateStr) {
  return (Array.isArray(profile?.extraHours) ? profile.extraHours : []).filter(r => r.date === dateStr);
}

/**
 * What to save for a confirmed change. `profile` is the current business;
 * returns { set: { field: value } } with the fields to replace, or { error }.
 * toTime12 turns minutes into "04:00 PM".
 */
function applyHoursChange(profile, change, { todayIso, timeToMinutes, toTime12 }) {
  const p = profile || {};
  if (!change || typeof change !== 'object') return { error: 'הבקשה לא תקינה.' };
  const closedDates = Array.isArray(p.closedDates) ? p.closedDates.filter(d => d >= todayIso) : [];
  const extraHours = Array.isArray(p.extraHours) ? p.extraHours.filter(r => r.date >= todayIso) : [];

  const validDate = (iso) => typeof iso === 'string' && ISO_DATE_RE.test(iso) && iso >= todayIso && weekdayOf(iso) !== 6;
  const range = () => {
    const s = minutesOf24(change.start);
    const e = minutesOf24(change.end);
    return s !== null && e !== null && e > s ? { s, e } : null;
  };

  if (change.action === 'open') {
    if (!validDate(change.date)) return { error: 'התאריך לא תקין.' };
    const r = range();
    if (!r) return { error: 'השעות לא תקינות.' };
    const next = normalizeExtraHours([...extraHours, { date: change.date, startTime: toTime12(r.s), endTime: toTime12(r.e) }], todayIso, timeToMinutes);
    return { set: { extraHours: next } };
  }
  if (change.action === 'openWeekly') {
    if (!DAYS.includes(change.day) || change.day === 'Saturday') return { error: 'היום לא תקין.' };
    const r = range();
    if (!r) return { error: 'השעות לא תקינות.' };
    const availability = (Array.isArray(p.availability) ? p.availability : []).map(a => ({ day: a.day, startTime: a.startTime, endTime: a.endTime }));
    const dup = availability.some(a => a.day === change.day && timeToMinutes(a.startTime) === r.s && timeToMinutes(a.endTime) === r.e);
    if (!dup) availability.push({ day: change.day, startTime: toTime12(r.s), endTime: toTime12(r.e) });
    if (availability.length > 50) return { error: 'יש כבר הרבה שורות שעות. אפשר לסדר אותן ב"העסק שלי".' };
    return { set: { availability } };
  }
  if (change.action === 'close') {
    if (typeof change.date !== 'string' || !ISO_DATE_RE.test(change.date) || change.date < todayIso) {
      return { error: 'התאריך לא תקין.' };
    }
    const nextClosed = [...new Set([...closedDates, change.date])].sort();
    return { set: { closedDates: nextClosed, extraHours: extraHours.filter(r => r.date !== change.date) } };
  }
  return { error: 'הבקשה לא תקינה.' };
}

/** "Done" line after saving (Hebrew). */
function doneMessageHe(change) {
  if (change.action === 'open') return `פתחתי לתורים את ${dateLabelHe(change.date)}, משעה ${change.start} עד ${change.end}. לקוחות כבר רואים את השעות בעמוד העסק.`;
  if (change.action === 'openWeekly') return `פתחתי לתורים כל יום ${DAY_HE[change.day]}, משעה ${change.start} עד ${change.end}.`;
  if (change.action === 'close') return `סגרתי את ${dateLabelHe(change.date)}. לקוחות לא יוכלו לקבוע בו תור.`;
  return '';
}

/**
 * For /api/parse-schedule: when a business owner's text is a hours request,
 * the chat's answer (a card to confirm). null → handle the text as usual.
 * deps: { User, getLocationTimeZone, todayIsoInTimeZone }.
 */
async function previewForUser(userId, text, deps) {
  if (!userId || typeof text !== 'string') return null;
  // Cheap check first, so most requests never read the user again.
  if (!OPEN_RE.test(text) && !CLOSE_RE.test(text)) return null;
  const user = await deps.User.findById(userId).select('providerProfile').lean();
  const profile = user?.providerProfile;
  if (!hasBusiness(profile)) return null;
  const todayIso = deps.todayIsoInTimeZone(deps.getLocationTimeZone(profile.locationId));
  const cmd = parseHoursCommand(text, { todayIso });
  if (!cmd) return null;
  return {
    businessHours: cmd,
    replyMessage: describeHe(cmd),
    slug: profile.slug || null
  };
}

module.exports = {
  parseHoursCommand,
  describeHe,
  doneMessageHe,
  hasBusiness,
  normalizeExtraHours,
  extraHoursOn,
  applyHoursChange,
  previewForUser,
  MAX_EXTRA_HOURS
};
