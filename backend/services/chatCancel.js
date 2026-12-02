// ──────────────────────────────────────────────
// Cancel or skip reminders, tasks and events from the AI chat box.
//
// "בטל את התזכורת על המקרר" / "מחק את כל התזכורות של המקרר" / "דלג השבוע על
// חוג" / "cancel the fridge reminder" / "skip the gym this week".
//
// A recurring reminder or task is ONE stored item, so cancelling it removes
// every future occurrence in one step. Skipping hides only its next
// occurrence. Nothing here calls the AI: the request is recognised by its
// opening verb, matched against the user's items by title, and the app shows
// the matches for the user to confirm (see /api/schedule/cancel-items).
//
// When the text does not open with a cancel/skip verb, or nothing matches,
// the request goes to the AI as usual ("לבטל מנוי ביום ראשון" is a task to add).
// ──────────────────────────────────────────────
const { eventOccursOnDate, toIsoDay } = require('./scheduleOccurrence');

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MAX_MATCHES = 20;

const POLITE = String.raw`(?:(?:אתה\s+)?(?:יכול|תוכל|אפשר|נא|בבקשה|רק|please|can\s+you|could\s+you|pls)\s+)*`;
const CANCEL_VERBS = String.raw`(?:תבטל|תבטלי|בטל|בטלי|לבטל|תמחק|תמחקי|מחק|מחקי|למחוק|תסיר|תסירי|הסר|להסיר|תוריד|תורידי|הורד|להוריד|תעצור|עצור|לעצור|cancel|delete|remove|stop)`;
const SKIP_VERBS = String.raw`(?:תדלג|תדלגי|דלג|דלגי|לדלג|skip)`;
const START_RE = new RegExp(String.raw`^\s*${POLITE}(?:(${SKIP_VERBS})|(${CANCEL_VERBS}))(?=\s|$|[,.!?:])`, 'i');

// "רק השבוע", "הפעם", "this week": one occurrence, not the whole series.
const ONCE_RE = /(רק\s+)?(השבוע|הפעם|בפעם\s+הזאת|בפעם\s+הבאה|הפעם\s+הבאה|this\s+week|this\s+time|next\s+time|just\s+once)/i;
const TODAY_RE = /(^|[^֐-׿])(היום)(?![֐-׿])|\btoday\b/i;
const TOMORROW_RE = /(^|[^֐-׿])(מחר)(?![֐-׿])|\btomorrow\b/i;
const ALL_RE = /(כל\s+ה|את\s+כל|\ball\b|\bevery\b)/i;

// Words that say what kind of thing it is, or glue words: not part of the title.
const FILLER = new Set([
  'את', 'של', 'על', 'כל', 'שלי', 'זה', 'הזה', 'הזאת', 'זאת', 'גם', 'רק', 'בבקשה', 'אותו', 'אותה', 'אותם', 'לי',
  'תזכורת', 'תזכורות', 'התזכורת', 'התזכורות', 'משימה', 'משימות', 'המשימה', 'המשימות', 'אירוע', 'אירועים',
  'האירוע', 'האירועים', 'התראה', 'התראות', 'ההתראה', 'ההתראות', 'פינג', 'הפינג', 'סדרה', 'הסדרה',
  'השבוע', 'הפעם', 'בפעם', 'הבאה', 'הזאת', 'היום', 'מחר', 'פעם', 'אחת', 'יום', 'ביום', 'בכל',
  'ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'בראשון', 'בשני', 'בשלישי', 'ברביעי', 'בחמישי', 'בשישי',
  'the', 'a', 'an', 'my', 'all', 'of', 'about', 'for', 'to', 'reminder', 'reminders', 'task', 'tasks', 'event',
  'events', 'notification', 'notifications', 'this', 'week', 'time', 'next', 'today', 'tomorrow', 'please',
  'every', 'on', 'just', 'once', 'it'
]);

// Hebrew one-letter prefixes (ה, ו, ב, ל, מ, ש, כ) and their pairs ("של", "וה", "בה").
function stripPrefix(word) {
  return word.replace(/^(?:[ושכ]?[הבלמ]|[ושכ])(?=[֐-׿]{2,})/, '');
}

function words(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** The words that name the item ("את התזכורת על המקרר" → ["מקרר"]). */
function queryWords(rest) {
  return words(rest)
    .filter(w => !FILLER.has(w) && !FILLER.has(stripPrefix(w)))
    .filter(w => !/^\d/.test(w))
    .filter(w => w.length >= 2);
}

/**
 * Recognise a cancel / skip request. Returns null when the text does not open
 * with such a verb. `scope` is 'all' (the whole series) or 'next' / 'today' /
 * 'tomorrow' (one occurrence).
 */
function parseCancelIntent(text) {
  if (typeof text !== 'string' || text.length > 300) return null;
  const m = text.match(START_RE);
  if (!m) return null;
  const rest = text.slice(m[0].length);
  const skipVerb = Boolean(m[1]);
  let scope = 'all';
  if (TOMORROW_RE.test(rest)) scope = 'tomorrow';
  else if (TODAY_RE.test(rest)) scope = 'today';
  else if (skipVerb || ONCE_RE.test(rest)) scope = 'next';
  return {
    mode: scope === 'all' ? 'delete' : 'skip',
    scope,
    all: ALL_RE.test(rest),
    words: queryWords(rest)
  };
}

function wordMatches(queryWord, titleWords) {
  const q = stripPrefix(queryWord);
  return titleWords.some(t => {
    const tt = stripPrefix(t);
    return t === queryWord || tt === q || (q.length >= 3 && (tt.includes(q) || t.includes(q))) || (tt.length >= 3 && q.includes(tt));
  });
}

/** True when every query word appears in the title (an empty query matches everything). */
function titleMatches(title, qWords) {
  if (!qWords.length) return true;
  const tw = words(title);
  return qWords.every(w => wordMatches(w, tw));
}

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/** The date (YYYY-MM-DD) of the event's next occurrence from `fromIso`, within a year. */
function nextEventDate(event, day, fromIso, todayIso) {
  for (let i = 0; i < 370; i++) {
    const iso = addDays(fromIso, i);
    const [y, m, d] = iso.split('-').map(Number);
    const dayName = DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    if (event.recurrence !== 'daily' && dayName !== day) continue;
    if (eventOccursOnDate({ ...event, day: event.recurrence === 'daily' ? undefined : day }, iso, todayIso)) return iso;
  }
  return null;
}

function minutesOf(time) {
  const m = typeof time === 'string' && time.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (!m[3] || m[3].toUpperCase() === 'PM') h = m[3] ? h + 12 : Number(m[1]);
  return h * 60 + Number(m[2]);
}

function isRecurring(event) {
  const r = event.recurrence || (toIsoDay(event.targetDate) ? 'once' : 'weekly');
  return r !== 'once';
}

/**
 * The user's items that match the request, ready for the confirm card.
 * Each item: { type: 'event' | 'reminder', title, time, recurring, date?, day?, id? }.
 * Task events carry `isTask`; their pings are cancelled/skipped with them.
 */
function findCancelTargets({ intent, schedule, reminders = [], todayIso, nowMinutes = null, reminderDateOf }) {
  if (!intent) return [];
  const fromIso = intent.scope === 'tomorrow' ? addDays(todayIso, 1) : todayIso;
  const onlyThatDay = intent.scope === 'today' || intent.scope === 'tomorrow';
  const out = [];
  const seenTitles = new Set();

  for (const day of DAY_NAMES) {
    const events = (schedule && Array.isArray(schedule[day])) ? schedule[day] : [];
    for (const ev of events) {
      if (!ev || typeof ev !== 'object' || ev.isSleep === true) continue;
      const title = String(ev.title || ev.summary || '').trim();
      if (!title || !titleMatches(title, intent.words)) continue;
      const recurring = isRecurring(ev);
      let date = nextEventDate(ev, day, fromIso, todayIso);
      // "This week" said after today's time has passed means the next one.
      if (date && intent.scope === 'next' && date === todayIso && recurring && nowMinutes !== null && minutesOf(ev.startTime) !== null && minutesOf(ev.startTime) <= nowMinutes) {
        date = nextEventDate(ev, day, addDays(todayIso, 1), todayIso);
      }
      if (!date) continue; // already in the past
      if (onlyThatDay && date !== fromIso) continue;
      // A daily event is stored once but may show under several weekday keys.
      const dedupe = `${title}|${ev.startTime}|${ev.recurrence}|${ev.recurrence === 'daily' ? '' : day}`;
      if (seenTitles.has(dedupe)) continue;
      seenTitles.add(dedupe);
      out.push({
        type: 'event', day, title, startTime: ev.startTime || '', endTime: ev.endTime || '',
        recurrence: ev.recurrence || (recurring ? 'weekly' : 'once'), recurring,
        isTask: ev.isTask === true, date
      });
    }
  }

  const taskTitles = new Set(out.filter(i => i.isTask).map(i => i.title.trim().toLowerCase()));
  for (const r of reminders) {
    if (!r || r.active === false) continue;
    // A task's ping goes with its task event (already listed).
    if (r.kind === 'task' && taskTitles.has(String(r.title || '').trim().toLowerCase())) continue;
    if (r.kind === 'task') continue;
    if (!titleMatches(r.title, intent.words)) continue;
    const date = typeof reminderDateOf === 'function' ? reminderDateOf(r, fromIso) : null;
    if (onlyThatDay && date !== fromIso) continue;
    out.push({
      type: 'reminder', id: String(r._id || r.id), title: r.title, time: r.time || '',
      recurring: r.frequency !== 'once', frequency: r.frequency, date
    });
  }

  // Without a name ("בטל את כל התזכורות") list only reminders and tasks, never every event.
  const list = intent.words.length ? out : out.filter(i => i.type === 'reminder' || i.isTask);
  return list.slice(0, MAX_MATCHES);
}

/**
 * Apply confirmed cancel/skip items to a schedule (mutates it).
 * Returns { changed, taskTitles: { deleted: [], skipped: [{ title, date }] } }.
 */
function applyToSchedule(schedule, items, mode) {
  let changed = 0;
  const deleted = [];
  const skipped = [];
  for (const item of items) {
    if (!item || item.type !== 'event' || !DAY_NAMES.includes(item.day)) continue;
    const events = Array.isArray(schedule[item.day]) ? schedule[item.day] : [];
    const idx = events.findIndex(ev => ev && String(ev.title || ev.summary || '').trim() === String(item.title).trim()
      && (ev.startTime || '') === (item.startTime || ''));
    if (idx < 0) continue;
    const ev = events[idx];
    if (mode === 'skip' && isRecurring(ev) && item.date) {
      const dates = Array.isArray(ev.skipDates) ? ev.skipDates : [];
      if (!dates.includes(item.date)) ev.skipDates = [...dates, item.date].slice(-50);
      if (ev.isTask) skipped.push({ title: item.title, date: item.date });
    } else {
      events.splice(idx, 1);
      if (ev.isTask) deleted.push(item.title);
      // A daily event may be stored under several weekday keys: remove those too.
      if (ev.recurrence === 'daily') {
        for (const other of DAY_NAMES) {
          if (other === item.day || !Array.isArray(schedule[other])) continue;
          schedule[other] = schedule[other].filter(e => !(e && e.recurrence === 'daily'
            && String(e.title || e.summary || '').trim() === String(item.title).trim() && (e.startTime || '') === (item.startTime || '')));
        }
      }
    }
    changed++;
  }
  return { changed, taskTitles: { deleted, skipped } };
}

module.exports = { parseCancelIntent, findCancelTargets, applyToSchedule, titleMatches, queryWords, nextEventDate };
