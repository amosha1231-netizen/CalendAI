// ──────────────────────────────────────────────
// Reminder Routes — recurring reminders and Web Push subscriptions
// ──────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Reminder = require('../models/Reminder');
const PushSubscription = require('../models/PushSubscription');
const { getRequestTimeZone, buildLocation, DEFAULT_TIMEZONE } = require('../services/userLocation');
const schedule = require('../services/reminderSchedule');
const shabbatService = require('../services/shabbatService');
const webPush = require('../services/webPush');
const apns = require('../services/apns');
const User = require('../models/User');
const { nextDigestFire, DEFAULT_TIME: DIGEST_DEFAULT_TIME, MORNING_DEFAULT_TIME } = require('../services/eveningDigest');
const { isProActive } = require('../services/subscriptions');
const { scheduleHasTask } = require('../services/taskPings');
const { isSinglePingText, wantsNag, isAcked } = require('../services/reminderNag');

const JWT_SECRET = require('../config/jwtSecret');

const MAX_REMINDERS_PER_USER = 100;
const MAX_SUBSCRIPTIONS_PER_USER = 10;
const EDITABLE = ['title', 'emoji', 'time', 'frequency', 'daysOfWeek', 'dayOfMonth', 'date', 'skipShabbat', 'nag'];

/** User id from the JWT Bearer token or the session (same as goalRoutes). */
function getUserId(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
      if (decoded && decoded.id) return decoded.id;
    } catch (err) {
      return null;
    }
  }
  if (req.isAuthenticated && req.isAuthenticated()) {
    const fullUser = req.session?.passport?.user;
    const id = fullUser?._id || fullUser?.id;
    if (id) return id;
  }
  return null;
}

function requireUser(req, res) {
  const userId = getUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    res.status(401).json({ error: 'עליך להתחבר כדי לשמור תזכורות.' });
    return null;
  }
  return String(userId);
}

/** True when `instant` falls within Shabbat in the given time zone. */
function isShabbatAt(instant, timeZone) {
  try {
    return shabbatService.isRestTime(instant, buildLocation({ timeZone })); // Shabbat and Jewish holidays
  } catch (e) {
    return false;
  }
}

function nextFireFor(reminder, after = new Date()) {
  return schedule.computeNextFire(reminder, after, {
    isBlocked: instant => isShabbatAt(instant, reminder.timezone) // never on Shabbat
  });
}

const INVALID_MESSAGES = {
  title: 'חסר תוכן לתזכורת.',
  time: 'שעה לא תקינה.',
  frequency: 'תדירות לא תקינה.',
  daysOfWeek: 'בחר לפחות יום אחד.',
  dayOfMonth: 'יום בחודש לא תקין.',
  date: 'תאריך לא תקין.'
};

/**
 * Create reminders for a user from already-sanitized-or-raw specs.
 * Used by the routes below and by /api/parse-schedule for AI-created reminders.
 */
async function createReminders(userId, specs, { timeZone, source = 'manual', sourceText, kind = 'reminder' } = {}) {
  // "שלח לי התראה" = one ping; otherwise a reminder repeats until confirmed.
  const singlePing = isSinglePingText(sourceText);
  const count = await Reminder.countDocuments({ userId });
  const room = Math.max(0, MAX_REMINDERS_PER_USER - count);
  const created = [];
  for (const spec of specs.slice(0, room)) {
    // A choice made on the preview card (spec.nag) wins over the wording.
    const input = typeof spec.nag === 'boolean' ? spec : (singlePing ? { ...spec, nag: false } : spec);
    const { value } = schedule.sanitizeReminderInput(input, { timeZone });
    if (!value) continue;
    const nextFireAt = nextFireFor(value);
    if (!nextFireAt) continue;
    const doc = await Reminder.create({
      ...value,
      userId,
      rrule: schedule.toRRule(value),
      nextFireAt,
      source,
      kind: kind === 'task' ? 'task' : 'reminder',
      sourceText: sourceText ? String(sourceText).slice(0, 500) : undefined
    });
    created.push(serialize(doc));
  }
  return created;
}

function serialize(doc) {
  const r = doc && typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(r._id),
    title: r.title,
    emoji: r.emoji || '🔔',
    time: r.time,
    frequency: r.frequency,
    daysOfWeek: r.daysOfWeek || [],
    dayOfMonth: r.dayOfMonth || null,
    date: r.date || null,
    timezone: r.timezone,
    rrule: r.rrule || null,
    skipShabbat: r.skipShabbat !== false,
    active: r.active !== false,
    nextFireAt: r.nextFireAt || null,
    lastFiredAt: r.lastFiredAt || null,
    source: r.source || 'manual',
    kind: r.kind === 'task' ? 'task' : 'reminder',
    nag: wantsNag(r),
    skipDates: Array.isArray(r.skipDates) ? r.skipDates : [],
    // The occurrence still repeating (not yet confirmed), if any.
    nagFireAt: r.nagFireAt && r.nextNagAt && !isAcked(r, r.nagFireAt) ? r.nagFireAt : null,
    ackedFireAt: r.ackedFireAt || null,
    createdAt: r.createdAt
  };
}

// GET /api/reminders — the user's reminders, soonest first, plus push status
router.get('/', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  try {
    const docs = await Reminder.find({ userId }).lean();
    // The native app schedules the coming pings on the phone itself (it has no
    // Web Push), so each active reminder carries its next fire times. A task's
    // ping is left out once its task is gone from the calendar.
    const hasTasks = docs.some(d => d.active !== false && d.kind === 'task');
    const owner = hasTasks ? await User.findById(userId).select('schedule').lean() : null;
    const now = new Date();
    const upcomingFor = d => {
      if (d.active === false || !d.nextFireAt) return [];
      if (d.kind === 'task' && owner && !scheduleHasTask(owner.schedule, d.title)) return [];
      return [new Date(d.nextFireAt), ...schedule.upcomingFireTimes(d, new Date(d.nextFireAt), {
        limit: 7, days: 8, isBlocked: instant => isShabbatAt(instant, d.timezone)
      })].filter(t => t > now).map(t => t.toISOString());
    };
    const list = docs.map(d => ({ ...serialize(d), upcoming: upcomingFor(d) })).sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return (a.nextFireAt ? new Date(a.nextFireAt).getTime() : Infinity) - (b.nextFireAt ? new Date(b.nextFireAt).getTime() : Infinity);
    });
    const subscriptions = await PushSubscription.countDocuments({ userId, platform: { $ne: 'ios' } });
    res.json({ reminders: list, push: { available: webPush.isConfigured(), publicKey: webPush.getPublicKey(), subscriptions } });
  } catch (err) {
    console.error('List reminders error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת התזכורות.' });
  }
});

// GET /api/reminders/evening-digest — the "tomorrow's schedule" evening push settings
router.get('/evening-digest', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  try {
    const user = await User.findById(userId, { eveningDigest: 1 }).lean();
    const d = (user && user.eveningDigest) || {};
    res.json({ digest: { enabled: d.enabled === true, time: d.time || DIGEST_DEFAULT_TIME, nextFireAt: d.enabled ? d.nextFireAt || null : null } });
  } catch (err) {
    console.error('Get evening digest error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת ההגדרות.' });
  }
});

// PUT /api/reminders/evening-digest — { enabled, time: "HH:mm", lang }
router.put('/evening-digest', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  try {
    const body = req.body || {};
    const time = schedule.normalizeTime(body.time || DIGEST_DEFAULT_TIME);
    if (!time) return res.status(400).json({ error: INVALID_MESSAGES.time, field: 'time' });
    const enabled = body.enabled === true;
    const timezone = getRequestTimeZone(req) || DEFAULT_TIMEZONE;
    const digest = { enabled, time, timezone, lang: body.lang === 'en' ? 'en' : 'he' };
    digest.nextFireAt = enabled ? nextDigestFire(digest, new Date(), isShabbatAt) : null;
    const user = await User.findByIdAndUpdate(userId, {
      $set: {
        'eveningDigest.enabled': digest.enabled,
        'eveningDigest.time': digest.time,
        'eveningDigest.timezone': digest.timezone,
        'eveningDigest.lang': digest.lang,
        'eveningDigest.nextFireAt': digest.nextFireAt
      }
    }, { new: true, projection: { _id: 1 } });
    if (!user) return res.status(404).json({ error: 'משתמש לא נמצא.' });
    res.json({ digest: { enabled, time, nextFireAt: digest.nextFireAt } });
  } catch (err) {
    console.error('Save evening digest error:', err);
    res.status(500).json({ error: 'שגיאה בשמירת ההגדרות.' });
  }
});

// GET /api/reminders/morning-brief — the "today's schedule" morning push (Pro)
router.get('/morning-brief', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  try {
    const user = await User.findById(userId, { morningBrief: 1, proExpiresAt: 1 }).lean();
    const d = (user && user.morningBrief) || {};
    const pro = isProActive(user);
    res.json({ brief: { enabled: d.enabled === true, time: d.time || MORNING_DEFAULT_TIME, nextFireAt: d.enabled && pro ? d.nextFireAt || null : null, pro } });
  } catch (err) {
    console.error('Get morning brief error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת ההגדרות.' });
  }
});

// PUT /api/reminders/morning-brief — { enabled, time: "HH:mm", lang }. Turning it on needs Pro.
router.put('/morning-brief', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  try {
    const body = req.body || {};
    const time = schedule.normalizeTime(body.time || MORNING_DEFAULT_TIME);
    if (!time) return res.status(400).json({ error: INVALID_MESSAGES.time, field: 'time' });
    const owner = await User.findById(userId, { proExpiresAt: 1 }).lean();
    if (!owner) return res.status(404).json({ error: 'משתמש לא נמצא.' });
    const pro = isProActive(owner);
    const enabled = body.enabled === true;
    if (enabled && !pro) {
      return res.status(402).json({ error: 'סיכום הבוקר זמין במנוי Pro.', code: 'pro_required' });
    }
    const timezone = getRequestTimeZone(req) || DEFAULT_TIMEZONE;
    const brief = { enabled, time, timezone, lang: body.lang === 'en' ? 'en' : 'he' };
    brief.nextFireAt = enabled ? nextDigestFire(brief, new Date(), isShabbatAt, MORNING_DEFAULT_TIME) : null;
    await User.updateOne({ _id: userId }, {
      $set: {
        'morningBrief.enabled': brief.enabled,
        'morningBrief.time': brief.time,
        'morningBrief.timezone': brief.timezone,
        'morningBrief.lang': brief.lang,
        'morningBrief.nextFireAt': brief.nextFireAt
      }
    });
    res.json({ brief: { enabled, time, nextFireAt: brief.nextFireAt, pro } });
  } catch (err) {
    console.error('Save morning brief error:', err);
    res.status(500).json({ error: 'שגיאה בשמירת ההגדרות.' });
  }
});

// POST /api/reminders — create one reminder
router.post('/', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  try {
    const timeZone = getRequestTimeZone(req) || DEFAULT_TIMEZONE;
    const { value, error } = schedule.sanitizeReminderInput(req.body || {}, { timeZone });
    if (error) return res.status(400).json({ error: INVALID_MESSAGES[error] || 'תזכורת לא תקינה.', field: error });
    if (await Reminder.countDocuments({ userId }) >= MAX_REMINDERS_PER_USER) {
      return res.status(400).json({ error: `אפשר לשמור עד ${MAX_REMINDERS_PER_USER} תזכורות.` });
    }
    const nextFireAt = nextFireFor(value);
    if (!nextFireAt) return res.status(400).json({ error: 'המועד שבחרת כבר עבר.', field: 'date' });
    const doc = await Reminder.create({ ...value, userId, rrule: schedule.toRRule(value), nextFireAt, source: 'manual' });
    res.status(201).json({ reminder: serialize(doc) });
  } catch (err) {
    console.error('Create reminder error:', err);
    res.status(500).json({ error: 'שגיאה ביצירת התזכורת.' });
  }
});

// PATCH /api/reminders/:id — edit fields and/or pause (active: false) / resume
router.patch('/:id', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'התזכורת לא נמצאה.' });
  try {
    const doc = await Reminder.findOne({ _id: req.params.id, userId });
    if (!doc) return res.status(404).json({ error: 'התזכורת לא נמצאה.' });

    const merged = { ...serialize(doc) };
    for (const key of EDITABLE) if (req.body && req.body[key] !== undefined) merged[key] = req.body[key];
    // Editing keeps the reminder in the zone it was made in, unless the app sends a new one.
    const timeZone = getRequestTimeZone(req) || doc.timezone;
    const { value, error } = schedule.sanitizeReminderInput(merged, { timeZone });
    if (error) return res.status(400).json({ error: INVALID_MESSAGES[error] || 'תזכורת לא תקינה.', field: error });

    const active = typeof req.body?.active === 'boolean' ? req.body.active : doc.active;
    const nextFireAt = active ? nextFireFor({ ...value, skipDates: doc.skipDates }) : null;
    if (active && !nextFireAt) return res.status(400).json({ error: 'המועד שבחרת כבר עבר.', field: 'date' });

    Object.assign(doc, value, { active, nextFireAt, rrule: schedule.toRRule(value) });
    await doc.save();
    res.json({ reminder: serialize(doc) });
  } catch (err) {
    console.error('Update reminder error:', err);
    res.status(500).json({ error: 'שגיאה בעדכון התזכורת.' });
  }
});

/**
 * Confirm ("done") an occurrence so it stops repeating. `fireAt` is the
 * occurrence; without it, the one repeating now (or the last one fired).
 */
async function ackReminder(doc, fireAt) {
  const at = fireAt && !Number.isNaN(new Date(fireAt).getTime()) ? new Date(fireAt) : (doc.nagFireAt || doc.lastFiredAt || new Date());
  const acked = doc.ackedFireAt && new Date(doc.ackedFireAt) > at ? doc.ackedFireAt : at;
  const $set = { ackedFireAt: acked };
  if (!doc.nagFireAt || new Date(doc.nagFireAt) <= acked) $set.nextNagAt = null;
  await Reminder.updateOne({ _id: doc._id }, { $set });
  return { ...doc, ...$set };
}

/** Confirm the task pings of a task the user just marked done (by title). */
async function ackTaskByTitle(userId, title) {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId) || !title) return 0;
  const wanted = String(title).trim().toLowerCase();
  const docs = await Reminder.find({ userId, kind: 'task', nextNagAt: { $ne: null } }).lean();
  let n = 0;
  for (const d of docs) {
    if (String(d.title || '').trim().toLowerCase() !== wanted) continue;
    await ackReminder(d);
    n++;
  }
  return n;
}

// POST /api/reminders/:id/ack — { fireAt? } the user confirmed the ping: stop repeating it
router.post('/:id/ack', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'התזכורת לא נמצאה.' });
  try {
    const doc = await Reminder.findOne({ _id: req.params.id, userId }).lean();
    if (!doc) return res.status(404).json({ error: 'התזכורת לא נמצאה.' });
    const updated = await ackReminder(doc, req.body && req.body.fireAt);
    res.json({ reminder: serialize(updated) });
  } catch (err) {
    console.error('Ack reminder error:', err);
    res.status(500).json({ error: 'שגיאה באישור התזכורת.' });
  }
});

// DELETE /api/reminders/:id
router.delete('/:id', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'התזכורת לא נמצאה.' });
  try {
    const result = await Reminder.deleteOne({ _id: req.params.id, userId });
    if (!result.deletedCount) return res.status(404).json({ error: 'התזכורת לא נמצאה.' });
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete reminder error:', err);
    res.status(500).json({ error: 'שגיאה במחיקת התזכורת.' });
  }
});

// POST /api/reminders/push/subscribe — save this browser's push subscription
router.post('/push/subscribe', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  const sub = req.body && req.body.subscription;
  const endpoint = sub && typeof sub.endpoint === 'string' ? sub.endpoint : '';
  const keys = sub && sub.keys;
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
    return res.status(400).json({ error: 'Invalid push subscription.' });
  }
  if (!webPush.isConfigured()) return res.status(503).json({ error: 'Push notifications are not configured on the server.' });
  try {
    await PushSubscription.findOneAndUpdate(
      { endpoint },
      { $set: { userId, endpoint, keys: { p256dh: keys.p256dh.slice(0, 200), auth: keys.auth.slice(0, 200) }, userAgent: String(req.get('user-agent') || '').slice(0, 300) } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    // Keep only the newest few browsers per user.
    const extra = await PushSubscription.find({ userId }).sort({ updatedAt: -1 }).skip(MAX_SUBSCRIPTIONS_PER_USER).select('_id').lean();
    if (extra.length) await PushSubscription.deleteMany({ _id: { $in: extra.map(s => s._id) } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Push subscribe error:', err);
    res.status(500).json({ error: 'Could not save push subscription.' });
  }
});

// POST /api/reminders/push/unsubscribe — forget this browser
router.post('/push/unsubscribe', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  const endpoint = req.body && typeof req.body.endpoint === 'string' ? req.body.endpoint : '';
  try {
    await PushSubscription.deleteOne({ userId, endpoint });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Could not remove push subscription.' });
  }
});

// POST /api/reminders/push/native-register — save this iPhone app's APNs device token
router.post('/push/native-register', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  const token = req.body && typeof req.body.token === 'string' ? req.body.token.trim() : '';
  if (!/^[0-9a-fA-F]{32,200}$/.test(token)) return res.status(400).json({ error: 'Invalid device token.' });
  // 503 tells the app to keep scheduling its own local pings until the server can push.
  if (!apns.isConfigured()) return res.status(503).json({ error: 'Push notifications for the app are not configured on the server.' });
  try {
    const lower = token.toLowerCase();
    await PushSubscription.findOneAndUpdate(
      { endpoint: `apns:${lower}` },
      { $set: { userId, platform: 'ios', deviceToken: lower, endpoint: `apns:${lower}`, userAgent: String(req.get('user-agent') || '').slice(0, 300) } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    // One phone, one account: drop this token from anyone else who used it before.
    await PushSubscription.deleteMany({ platform: 'ios', deviceToken: lower, userId: { $ne: userId } });
    const extra = await PushSubscription.find({ userId }).sort({ updatedAt: -1 }).skip(MAX_SUBSCRIPTIONS_PER_USER).select('_id').lean();
    if (extra.length) await PushSubscription.deleteMany({ _id: { $in: extra.map(s => s._id) } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Native push register error:', err);
    res.status(500).json({ error: 'Could not save the device token.' });
  }
});

// POST /api/reminders/push/native-unregister — forget this iPhone (sign-out)
router.post('/push/native-unregister', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  const token = req.body && typeof req.body.token === 'string' ? req.body.token.trim().toLowerCase() : '';
  try {
    await PushSubscription.deleteOne({ userId, platform: 'ios', deviceToken: token });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Could not remove the device token.' });
  }
});

// POST /api/reminders/push/test — send a test ping to all the user's browsers and phones
router.post('/push/test', async (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  if (!webPush.isAnyConfigured()) return res.status(503).json({ error: 'Push notifications are not configured on the server.' });
  try {
    const subs = await PushSubscription.find({ userId }).lean();
    const lang = req.body && req.body.lang === 'he' ? 'he' : 'en';
    let sent = 0;
    for (const sub of subs) {
      const result = await webPush.send(sub, {
        type: 'test',
        title: lang === 'he' ? '🔔 CalendAI' : '🔔 CalendAI',
        body: lang === 'he' ? 'ההתראות עובדות. כך תיראה תזכורת.' : 'Notifications work. This is how a reminder looks.',
        tag: `reminder-test-${Date.now()}`,
        url: '/?reminders=1'
      });
      if (result.ok) sent++;
      else if (result.gone) await PushSubscription.deleteOne({ _id: sub._id }).catch(() => {});
    }
    res.json({ ok: sent > 0, sent });
  } catch (err) {
    console.error('Push test error:', err);
    res.status(500).json({ error: 'Could not send a test notification.' });
  }
});

module.exports = router;
module.exports.createReminders = createReminders;
module.exports.isShabbatAt = isShabbatAt;
module.exports.serialize = serialize;
module.exports.ackTaskByTitle = ackTaskByTitle;
