// ──────────────────────────────────────────────
// Course homework: the rules that do not need the database (input checks,
// join codes, due instants in Israel time, push texts) plus the dispatcher
// that sends "due tomorrow" reminders the evening before.
// ──────────────────────────────────────────────
const crypto = require('crypto');
const { hasBlockedWord, israelDate, addDays, israelTimeToUtc } = require('./challengeCommunity');

const MAX_COURSES_PER_LECTURER = 30;
const MAX_MEMBERS = 500;
const REPORTS_TO_HIDE = 3;
const REMIND_HOUR = 18; // the evening before the due date, Israel time
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

/** A 6-letter code that is easy to read aloud and type. */
function makeJoinCode(length = 6) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

/** "abc-123 " → "ABC123"; anything that cannot be a code → ''. */
function normalizeCode(raw) {
  const code = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z0-9]{4,12}$/.test(code) ? code : '';
}

function checkCourseInput(body = {}) {
  const title = String(body.title || '').replace(/\s+/g, ' ').trim();
  if (!title) return { error: 'נדרש שם לקורס.', code: 'empty' };
  if (title.length > 80) return { error: 'שם הקורס עד 80 תווים.', code: 'too_long' };
  if (hasBlockedWord(title)) return { error: 'השם כולל מילים פוגעניות.', code: 'blocked' };
  const emoji = Array.from(String(body.emoji || '📚').trim()).slice(0, 2).join('') || '📚';
  return { title, emoji };
}

function validDateKey(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** The instant of `dateKey` `HH:mm` in Israel. */
function israelInstant(dateKey, time) {
  const [h, min] = String(time).split(':').map(Number);
  const hour = israelTimeToUtc(dateKey, h);
  return new Date(hour.getTime() + min * 60000);
}

/** 18:00 Israel the evening before; null when that time has already passed. */
function reminderInstant(dueDate, now = new Date()) {
  const at = israelTimeToUtc(addDays(dueDate, -1), REMIND_HOUR);
  return at > now ? at : null;
}

/**
 * Checks what the lecturer typed for an assignment.
 * Links are allowed here (Drive, Moodle…) but only http(s).
 * @returns {{ title, notes, link, dueDate, dueTime, dueAt } | { error, code }}
 */
function checkAssignmentInput(body = {}, now = new Date()) {
  const title = String(body.title || '').replace(/\s+/g, ' ').trim();
  if (!title) return { error: 'נדרשת כותרת למטלה.', code: 'empty' };
  if (title.length > 120) return { error: 'הכותרת עד 120 תווים.', code: 'too_long' };
  const notes = String(body.notes || '').replace(/\r/g, '').trim();
  if (notes.length > 1000) return { error: 'ההסבר עד 1000 תווים.', code: 'too_long' };
  if (hasBlockedWord(`${title} ${notes}`)) return { error: 'המטלה כוללת מילים פוגעניות.', code: 'blocked' };
  let link = String(body.link || '').trim();
  if (link) {
    if (!/^https?:\/\//i.test(link)) link = `https://${link}`;
    try {
      const u = new URL(link);
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new Error('bad');
      link = u.toString();
    } catch (e) {
      return { error: 'הקישור לא תקין.', code: 'link' };
    }
    if (link.length > 500) return { error: 'הקישור ארוך מדי.', code: 'link' };
  }
  const dueDate = String(body.dueDate || '');
  if (!validDateKey(dueDate)) return { error: 'נדרש תאריך הגשה.', code: 'date' };
  const dueTime = body.dueTime ? String(body.dueTime) : '23:59';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(dueTime)) return { error: 'שעת ההגשה לא תקינה.', code: 'time' };
  const today = israelDate(now);
  if (dueDate < addDays(today, -1)) return { error: 'תאריך ההגשה כבר עבר.', code: 'past' };
  if (dueDate > addDays(today, 400)) return { error: 'תאריך ההגשה רחוק מדי.', code: 'far' };
  return { title, notes, link, dueDate, dueTime, dueAt: israelInstant(dueDate, dueTime) };
}

const DAY_NAMES_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
function weekdayHe(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return DAY_NAMES_HE[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}
function shortDate(dateKey) {
  const [, m, d] = dateKey.split('-').map(Number);
  return `${d}.${m}`;
}

/** Push texts. Hebrew only for now, like the rest of the community pushes. */
function pushText(kind, { course, assignment }) {
  const when = `יום ${weekdayHe(assignment.dueDate)} ${shortDate(assignment.dueDate)}${assignment.dueTime && assignment.dueTime !== '23:59' ? ` עד ${assignment.dueTime}` : ''}`;
  const head = `${course.emoji || '📚'} ${course.title}`;
  if (kind === 'new') return { title: `${head}: שיעורי בית חדשים`, body: `${assignment.title}\nהגשה: ${when}` };
  if (kind === 'moved') return { title: `${head}: תאריך ההגשה השתנה`, body: `${assignment.title}\nהגשה חדשה: ${when}` };
  return { title: `${head}: הגשה מחר`, body: `${assignment.title}\nהגשה: ${when}. סמנו "הגשתי" כשסיימתם.` };
}

/** What a student sees for one assignment. */
function toStudentItem(a, course, doneIds, now = new Date()) {
  const id = String(a._id);
  return {
    id,
    courseId: String(course._id),
    courseTitle: course.title,
    courseEmoji: course.emoji || '📚',
    title: a.title,
    notes: a.notes || '',
    link: a.link || '',
    dueDate: a.dueDate,
    dueTime: a.dueTime || '23:59',
    dueAt: a.dueAt,
    overdue: new Date(a.dueAt) < now,
    done: doneIds.has(id)
  };
}

/**
 * Sends the "due tomorrow" pushes. Each assignment is claimed atomically
 * (reminderSentAt set) so two server instances never double-send. Nothing is
 * sent on Shabbat: the claim waits for the next tick after it ends, unless
 * the assignment is already due by then.
 */
function createHomeworkReminderDispatcher({ Assignment, Course, AssignmentStatus, notifyUser, isShabbatAt, now = () => new Date(), logger = console }) {
  async function tick() {
    const current = now();
    if (typeof isShabbatAt === 'function' && isShabbatAt(current, 'Asia/Jerusalem')) return { sent: 0 };
    const due = await Assignment.find({ removed: false, hidden: false, reminderSentAt: null, remindAt: { $ne: null, $lte: current } })
      .sort({ remindAt: 1 }).limit(50).lean();
    let sent = 0;
    for (const a of due) {
      const claimed = await Assignment.findOneAndUpdate(
        { _id: a._id, reminderSentAt: null, remindAt: a.remindAt },
        { $set: { reminderSentAt: current } },
        { new: true, projection: { _id: 1 } }
      );
      if (!claimed || new Date(a.dueAt) <= current) continue;
      const course = await Course.findById(a.courseId).select('title emoji members archived').lean();
      if (!course || course.archived) continue;
      const done = new Set((await AssignmentStatus.find({ assignmentId: a._id }).select('userId').lean()).map(s => String(s.userId)));
      const text = pushText('tomorrow', { course, assignment: a });
      for (const m of course.members || []) {
        if (done.has(String(m.userId))) continue;
        const r = await notifyUser(m.userId, { ...text, url: '/?homework=1', tag: `hw-${a._id}` });
        sent += r?.sent || 0;
      }
    }
    return { sent };
  }
  return {
    tick,
    start(intervalMs = 5 * 60 * 1000, isReady = () => true) {
      const run = () => { if (isReady()) tick().catch(err => logger.warn('[Homework] reminder tick failed:', err.message)); };
      const handle = setInterval(run, intervalMs);
      if (handle.unref) handle.unref();
      return handle;
    }
  };
}

module.exports = {
  MAX_COURSES_PER_LECTURER, MAX_MEMBERS, REPORTS_TO_HIDE,
  makeJoinCode, normalizeCode, checkCourseInput, checkAssignmentInput,
  validDateKey, israelInstant, reminderInstant, pushText, toStudentItem,
  createHomeworkReminderDispatcher
};
