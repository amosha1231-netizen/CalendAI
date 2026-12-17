// ──────────────────────────────────────────────
// Challenge community pages: the rules that do not need the database.
// Public names, text checks, the Monday/Thursday posting slots, the
// completion percentage, and seeding the official posts.
// ──────────────────────────────────────────────
const OFFICIAL_POSTS = require('../config/challengePosts');

const TZ = 'Asia/Jerusalem';
const MAX_POST_LENGTH = 500;
const DAILY_POST_LIMIT = 20; // posts + comments per user per day
const REPORTS_TO_HIDE = 3;
const SLOT_WEEKDAYS = [1, 4]; // Monday, Thursday
const SLOT_HOUR = 10;

// Short and obvious on purpose: a first line of defense, reports do the rest.
const BLOCKED_WORDS = [
  'זונה', 'שרמוטה', 'מניאק', 'בן זונה', 'כוס אמק', 'כוסאמק', 'כוס אמא', 'זין', 'מזדיין', 'לך תזדיין', 'חרא עליך', 'מפגר', 'קוקסינל',
  'fuck', 'fucking', 'shit', 'bitch', 'cunt', 'whore', 'slut', 'nigger', 'faggot', 'retard'
];

/** "Dana Levi" → "Dana L.", one word stays as is, nothing → ''. No email, no photo. */
function publicName(displayName) {
  const parts = String(displayName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  const first = parts[0].slice(0, 20);
  if (parts.length === 1) return first;
  return `${first} ${Array.from(parts[parts.length - 1])[0]}.`;
}

function hasBlockedWord(text) {
  const t = ` ${String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return BLOCKED_WORDS.some(w => t.includes(` ${w} `));
}

/**
 * Checks a user post. Text only: no links, no phone numbers or emails (so
 * nobody shares personal details on a public page), no slurs.
 * @returns {{ text: string } | { error: string, code: string }}
 */
function checkPostText(raw) {
  const text = String(raw || '').replace(/\s+\n/g, '\n').trim();
  if (!text) return { error: 'נדרש טקסט.', code: 'empty' };
  if (text.length > MAX_POST_LENGTH) return { error: `עד ${MAX_POST_LENGTH} תווים.`, code: 'too_long' };
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(text)) return { error: 'אל תשתפו כתובת מייל בעמוד ציבורי.', code: 'contact' };
  if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|co\.il|org|net|io|ly|me|app)\b)/i.test(text)) {
    return { error: 'אי אפשר לשתף קישורים בעמוד הקהילה.', code: 'link' };
  }
  if (/(?:\+?\d[\s\-().]*){9,}/.test(text)) return { error: 'אל תשתפו מספר טלפון בעמוד ציבורי.', code: 'contact' };
  if (hasBlockedWord(text)) return { error: 'הפוסט כולל מילים פוגעניות.', code: 'blocked' };
  return { text };
}

// ── Dates in Israel time ──

/** 'YYYY-MM-DD' of `date` in Israel. */
function israelDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function addDays(dateKey, n) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** UTC instant of a wall-clock time in Israel (handles summer time). */
function israelTimeToUtc(dateKey, hour) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, hour);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric'
  }).formatToParts(new Date(guess)).reduce((a, p) => { a[p.type] = p.value; return a; }, {});
  const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return new Date(guess - (shown - guess));
}

/** The first Monday/Thursday 10:00 Israel strictly after `after`. */
function nextSlot(after = new Date()) {
  let day = israelDate(after);
  for (let i = 0; i < 10; i += 1) {
    const [y, m, d] = day.split('-').map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (SLOT_WEEKDAYS.includes(weekday)) {
      const at = israelTimeToUtc(day, SLOT_HOUR);
      if (at > after) return at;
    }
    day = addDays(day, 1);
  }
  throw new Error('no slot found');
}

/**
 * Completion over the last `days` days (today included), from the daily
 * marks of every participant (TaskCheckin, key "goal:<id>", status done).
 * A participant counts on a day only from the day they joined.
 * @param participants [{ userId, joinedAt }]
 * @param doneMarks [{ userId, date }]
 */
function completionStats(participants, doneMarks, today = israelDate(), days = 7) {
  const joined = (participants || []).map(p => ({ id: String(p.userId?._id || p.userId), from: israelDate(new Date(p.joinedAt || 0)) }));
  const done = new Set((doneMarks || []).map(m => `${String(m.userId)}|${m.date}`));
  const out = [];
  let totalDone = 0;
  let totalEligible = 0;
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = addDays(today, -i);
    const eligible = joined.filter(p => p.from <= date);
    const doneCount = eligible.filter(p => done.has(`${p.id}|${date}`)).length;
    totalDone += doneCount;
    totalEligible += eligible.length;
    out.push({ date, done: doneCount, eligible: eligible.length, pct: eligible.length ? Math.round((doneCount / eligible.length) * 100) : 0 });
  }
  return {
    pct: totalEligible ? Math.round((totalDone / totalEligible) * 100) : 0,
    days: out,
    today: out[out.length - 1]
  };
}

/**
 * Seed the official posts as 'pending'. Upsert by officialKey: the text is
 * refreshed only while a post is still pending, so an approved or edited
 * post is never changed behind the owner's back.
 * @param goalIdByKey Map featuredKey → goal _id
 */
async function seedOfficialPosts(ChallengePost, goalIdByKey, list = OFFICIAL_POSTS) {
  let count = 0;
  for (const post of list) {
    const goalId = goalIdByKey.get(post.challenge);
    if (!goalId) continue;
    await ChallengePost.updateOne(
      { officialKey: post.key },
      {
        $setOnInsert: {
          officialKey: post.key, goalId, official: true, authorId: null, parentId: null,
          status: 'pending', publishAt: null, createdAt: new Date(), likes: [], reports: []
        }
      },
      { upsert: true }
    );
    await ChallengePost.updateOne(
      { officialKey: post.key, status: 'pending' },
      { $set: { title: post.title, titleEn: post.titleEn, text: post.text, textEn: post.textEn, order: post.order } }
    );
    count += 1;
  }
  return count;
}

// The owner approved, in general, posts of this kind (wellbeing and good
// character, nothing against Jewish law). So the written batches (order 1..16)
// is approved at boot: the first AUTO_PUBLISH_NOW of each challenge appear
// at once, the rest take one Monday/Thursday 10:00 slot each. A later batch
// (order above AUTO_APPROVE_MAX_ORDER) stays pending until the owner approves.
const AUTO_APPROVE_MAX_ORDER = 16;
const AUTO_PUBLISH_NOW = 2;

/**
 * Approve pending official posts of the pre-approved batch. Idempotent: only
 * pending posts are touched, posts the owner skipped stay skipped, and the
 * schedule continues after the last post already scheduled for the challenge.
 */
async function approvePreapprovedPosts(ChallengePost, now = new Date()) {
  const pending = await ChallengePost.find({ official: true, status: 'pending', order: { $gte: 1, $lte: AUTO_APPROVE_MAX_ORDER } })
    .sort({ order: 1 }).select('_id goalId order').lean();
  const byGoal = new Map();
  for (const p of pending) {
    const k = String(p.goalId);
    if (!byGoal.has(k)) byGoal.set(k, []);
    byGoal.get(k).push(p);
  }
  let count = 0;
  for (const [goalId, list] of byGoal) {
    const last = await ChallengePost.findOne({ goalId, official: true, status: 'approved', publishAt: { $ne: null } })
      .sort({ publishAt: -1 }).select('publishAt').lean();
    let prev = last && last.publishAt > now ? last.publishAt : now;
    for (const p of list) {
      let publishAt;
      if (p.order <= AUTO_PUBLISH_NOW && !(last && last.publishAt > now)) publishAt = now;
      else { publishAt = nextSlot(prev); prev = publishAt; }
      await ChallengePost.updateOne({ _id: p._id, status: 'pending' }, { $set: { status: 'approved', publishAt } });
      count += 1;
    }
  }
  return count;
}

module.exports = {
  AUTO_APPROVE_MAX_ORDER, AUTO_PUBLISH_NOW, approvePreapprovedPosts,
  OFFICIAL_POSTS, MAX_POST_LENGTH, DAILY_POST_LIMIT, REPORTS_TO_HIDE, BLOCKED_WORDS,
  publicName, checkPostText, hasBlockedWord, israelDate, addDays, israelTimeToUtc, nextSlot,
  completionStats, seedOfficialPosts
};
