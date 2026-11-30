// "בעוד 5 דקות" / "עוד שעה" / "in 10 minutes": the start time is worked out
// here from the user's own clock, not left to the AI. The AI sometimes got the
// clock wrong (it was handed UTC time) or fell back to a default hour, and a
// reminder "in 5 minutes" landed two hours in the past and never pinged.

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const HE_NUMBERS = {
  'דקה': 1, 'אחת': 1, 'אחד': 1, 'שתיים': 2, 'שתי': 2, 'שניים': 2, 'שני': 2, 'שלוש': 3, 'שלושה': 3,
  'ארבע': 4, 'ארבעה': 4, 'חמש': 5, 'חמישה': 5, 'שש': 6, 'שישה': 6, 'שבע': 7, 'שבעה': 7,
  'שמונה': 8, 'תשע': 9, 'תשעה': 9, 'עשר': 10, 'עשרה': 10, 'רבע': 15, 'עשרים': 20,
  'עשרים וחמש': 25, 'חצי': 30, 'שלושים': 30, 'ארבעים': 40, 'ארבעים וחמש': 45, 'חמישים': 50
};
const EN_NUMBERS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty five': 45, fifty: 50
};

const HE_WORDS = Object.keys(HE_NUMBERS).sort((a, b) => b.length - a.length).join('|');
const EN_WORDS = Object.keys(EN_NUMBERS).sort((a, b) => b.length - a.length).join('|');

// Hebrew: "בעוד/עוד <n> דקות|שעות", "בעוד שעה/שעתיים/חצי שעה/רבע שעה", "בעוד דקה".
const HE_RE = new RegExp(
  `(?:^|[\\s,.])(?:ב?עוד|תוך)\\s+(?:(\\d{1,3}(?:\\.5)?|${HE_WORDS})\\s*)?(דקות|דקה|שעות|שעה|שעתיים)(?![\\p{L}])`, 'u');
const EN_RE = new RegExp(
  `\\b(?:in|after)\\s+(?:(\\d{1,3}(?:\\.5)?|${EN_WORDS}|half an?)\\s*)(minutes?|mins?|hours?|hrs?)\\b`, 'i');

/** Minutes from now that the text asks for, or null when it has no relative time. */
function relativeMinutes(text) {
  if (typeof text !== 'string') return null;
  const he = text.match(HE_RE);
  if (he) {
    const [, rawN, unit] = he;
    if (unit === 'שעתיים') return rawN ? null : 120;
    if (unit === 'דקה' && !rawN) return 1;
    if (unit === 'שעה' && !rawN) return 60;
    let n = rawN ? (HE_NUMBERS[rawN] ?? parseFloat(rawN)) : null;
    if (!Number.isFinite(n) || n <= 0) return null;
    const isHour = unit === 'שעה' || unit === 'שעות';
    // "חצי שעה" / "רבע שעה" are fractions of an hour.
    if (isHour && rawN === 'חצי') return 30;
    if (isHour && rawN === 'רבע') return 15;
    const minutes = isHour ? n * 60 : n;
    return minutes > 0 && minutes <= 24 * 60 ? Math.round(minutes) : null;
  }
  const en = text.match(EN_RE);
  if (en) {
    const rawN = en[1].toLowerCase();
    const isHour = /^h/i.test(en[2]);
    if (/^half/.test(rawN)) return isHour ? 30 : null;
    const n = EN_NUMBERS[rawN] ?? parseFloat(rawN);
    if (!Number.isFinite(n) || n <= 0) return null;
    const minutes = isHour ? n * 60 : n;
    return minutes <= 24 * 60 ? Math.round(minutes) : null;
  }
  return null;
}

function toMinutes(time) {
  if (typeof time !== 'string') return null;
  const m = time.trim().match(/^(\d{1,2}):(\d{2})\s*([AP]M)?$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (m[3]) {
    const pm = m[3].toUpperCase() === 'PM';
    if (pm && h !== 12) h += 12;
    if (!pm && h === 12) h = 0;
  }
  return h * 60 + min;
}

function formatLike(sample, minutes) {
  const total = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (typeof sample === 'string' && /[AP]M\s*$/i.test(sample)) {
    const h12 = h % 12 || 12;
    return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function addDaysIso(iso, days) {
  const [y, mo, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * When the request has one item and says "in N minutes/hours", set its start
 * to now + N on the user's clock (today, or tomorrow past midnight), keeping
 * the item's length. Anything else is returned unchanged.
 */
function applyRelativeTime(events, text, { todayName, todayIso, nowMinutes } = {}) {
  if (!Array.isArray(events) || !Number.isFinite(nowMinutes) || !todayName) return events;
  const real = events.filter(ev => ev && typeof ev === 'object' && ev.isSleep !== true);
  if (real.length !== 1) return events;
  const offset = relativeMinutes(text);
  if (offset === null) return events;

  return events.map(ev => {
    if (ev !== real[0]) return ev;
    const oldStart = toMinutes(ev.startTime);
    const oldEnd = toMinutes(ev.endTime);
    const length = oldStart !== null && oldEnd !== null && oldEnd >= oldStart ? oldEnd - oldStart : null;
    const start = nowMinutes + offset;
    const nextDay = start >= 1440;
    const out = {
      ...ev,
      startTime: formatLike(ev.startTime, start),
      day: nextDay ? DAY_NAMES[(DAY_NAMES.indexOf(todayName) + 1) % 7] : todayName,
      timeSource: 'exact'
    };
    if (length !== null) out.endTime = formatLike(ev.endTime || ev.startTime, start + length);
    else if (ev.endTime) out.endTime = formatLike(ev.endTime, start + 5);
    if (todayIso && /^\d{4}-\d{2}-\d{2}$/.test(todayIso)) {
      const date = nextDay ? addDaysIso(todayIso, 1) : todayIso;
      if ('targetDate' in ev) out.targetDate = date;
      if ('date' in ev) out.date = date;
    }
    return out;
  });
}

module.exports = { relativeMinutes, applyRelativeTime };
