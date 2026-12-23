// ──────────────────────────────────────────────
// Community Meeting Routes — a recurring meeting a community shares by link.
// Mounted at /api/meetings.
//
// Organizer: create (day, time, length, place), share /m/<code>, edit the
// series, cancel or move a single date, message everyone (optionally as a
// push), remove messages. Member: join (the meeting lands in their calendar
// every week), answer coming / maybe / not per date, see who is coming
// (first names only), read and write messages, report, leave.
// Pushes never go out on Shabbat or a holiday.
// ──────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const CommunityMeeting = require('../models/CommunityMeeting');
const MeetingMessage = require('../models/MeetingMessage');
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const { notifyUser } = require('../services/userNotify');
const { publicName, checkPostText, israelDate, addDays } = require('../services/challengeCommunity');
const cm = require('../services/communityMeetings');

const JWT_SECRET = require('../config/jwtSecret');
const { ObjectId } = mongoose.Types;
const validId = id => typeof id === 'string' && ObjectId.isValid(id);

function getUserId(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
      if (decoded && decoded.id && ObjectId.isValid(decoded.id)) return String(decoded.id);
    } catch (err) {
      return null;
    }
  }
  if (req.isAuthenticated && req.isAuthenticated()) {
    const fullUser = req.session?.passport?.user;
    const id = fullUser?._id || fullUser?.id;
    if (id && ObjectId.isValid(id)) return String(id);
  }
  return null;
}

function requireUser(req, res) {
  const id = getUserId(req);
  if (!id) res.status(401).json({ error: 'עליך להתחבר.', code: 'login' });
  return id;
}

const isOrganizer = (m, userId) => String(m.organizerId?._id || m.organizerId) === String(userId);
const isMember = (m, userId) => (m.members || []).some(x => String(x.userId) === String(userId));
const isIn = (m, userId) => isOrganizer(m, userId) || isMember(m, userId);
const everyoneOf = m => [String(m.organizerId?._id || m.organizerId), ...(m.members || []).map(x => String(x.userId))];

async function newUniqueCode() {
  for (let i = 0; i < 6; i += 1) {
    const code = cm.makeJoinCode();
    if (!(await CommunityMeeting.exists({ code }))) return code;
  }
  throw new Error('no free code');
}

async function loadMeeting(req, res, userId, { organizerOnly = false } = {}) {
  if (!validId(req.params.id)) { res.status(404).json({ error: 'המפגש לא נמצא.', code: 'not_found' }); return null; }
  const meeting = await CommunityMeeting.findOne({ _id: req.params.id, archived: false }).lean();
  if (!meeting) { res.status(404).json({ error: 'המפגש לא נמצא.', code: 'not_found' }); return null; }
  if (!isIn(meeting, userId)) { res.status(403).json({ error: 'המפגש פתוח רק למצטרפים.', code: 'not_member' }); return null; }
  if (organizerOnly && !isOrganizer(meeting, userId)) { res.status(403).json({ error: 'רק מארגן המפגש יכול לעשות את זה.', code: 'organizer_only' }); return null; }
  return meeting;
}

async function namesFor(ids) {
  const users = await User.find({ _id: { $in: ids } }).select('displayName').lean();
  const map = new Map(users.map(u => [String(u._id), publicName(u.displayName) || 'משתמש']));
  return id => map.get(String(id)) || 'משתמש';
}

// ── calendar entries ──────────────────────────────────────────────
/** Rewrites this meeting's entries in one person's schedule (saved through the normal path, so Google/Outlook follow). */
async function writeSchedule(req, userId, mutate) {
  const save = req.app.get('saveScheduleToMongo');
  const syncToday = req.app.get('syncTodayWithCurrentDay');
  if (!save || !validId(String(userId))) return false;
  const user = await User.findById(userId).select('schedule').lean();
  if (!user || !user.schedule) return false;
  const schedule = JSON.parse(JSON.stringify(user.schedule));
  mutate(schedule);
  if (syncToday) syncToday(schedule);
  await save(String(userId), schedule);
  return true;
}

const putInCalendar = (req, userId, meeting) =>
  writeSchedule(req, userId, schedule => cm.applyMeeting(schedule, meeting, israelDate()));
const takeFromCalendar = (req, userId, meetingId) =>
  writeSchedule(req, userId, schedule => cm.removeMeetingEntries(schedule, meetingId));

/** Updates everyone's calendar after the organizer changed something (after the response, one by one). */
function refreshEveryone(req, meeting) {
  setImmediate(async () => {
    for (const uid of everyoneOf(meeting)) {
      try { await putInCalendar(req, uid, meeting); } catch (e) { console.warn('[Meetings] calendar refresh failed:', e.message); }
    }
  });
}

function pushBlockedNow() {
  try {
    const { isShabbatAt } = require('./reminderRoutes');
    return cm.isShabbatOrHolidayNow(new Date(), isShabbatAt);
  } catch (e) {
    return cm.isYomTov(israelDate());
  }
}

/** Fire-and-forget push to everyone but `skip`. Returns false when it was held back (Shabbat / holiday). */
function pushToAll(meeting, text, tag, skip = new Set()) {
  if (pushBlockedNow()) return false;
  setImmediate(async () => {
    for (const uid of everyoneOf(meeting)) {
      if (skip.has(String(uid))) continue;
      try { await notifyUser(uid, { ...text, url: `/?meeting=${meeting._id}`, tag }); } catch (e) { /* best effort */ }
    }
  });
  return true;
}

function summary(meeting, viewerId, nameOf, today) {
  const next = cm.occurrences(meeting, today, 1)[0] || null;
  return {
    id: String(meeting._id), title: meeting.title, emoji: meeting.emoji || '👥',
    day: meeting.day, startTime: meeting.startTime, endTime: cm.endOf(meeting.startTime, meeting.durationMin),
    durationMin: meeting.durationMin, place: meeting.place || '', note: meeting.note || '',
    remindMinutes: meeting.remindMinutes, skipHolidays: meeting.skipHolidays !== false,
    memberCount: (meeting.members || []).length + 1,
    organizer: nameOf ? nameOf(meeting.organizerId?._id || meeting.organizerId) : undefined,
    mine: isOrganizer(meeting, viewerId),
    next, ...(next ? { nextRsvp: cm.rsvpSummary(meeting, next.date, nameOf || (() => ''), viewerId) } : {})
  };
}

// GET /api/meetings/mine → { organizing, joined }
router.get('/mine', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const uid = new ObjectId(userId);
    const [organizing, joined] = await Promise.all([
      CommunityMeeting.find({ organizerId: uid, archived: false }).sort({ createdAt: -1 }).lean(),
      CommunityMeeting.find({ 'members.userId': uid, archived: false }).sort({ createdAt: -1 }).lean()
    ]);
    const today = israelDate();
    const nameOf = await namesFor([...organizing, ...joined].flatMap(m => [m.organizerId, ...(m.members || []).map(x => x.userId)]));
    res.json({
      organizing: organizing.map(m => ({ ...summary(m, userId, nameOf, today), code: m.code })),
      joined: joined.map(m => summary(m, userId, nameOf, today))
    });
  } catch (err) {
    console.error('My meetings error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת המפגשים.' });
  }
});

// POST /api/meetings → a new meeting, I am its organizer (it goes into my calendar too)
router.post('/', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const input = cm.checkMeetingInput(req.body);
    if (input.error) return res.status(400).json(input);
    const timeError = cm.checkMeetingTime(input.values);
    if (timeError) return res.status(400).json(timeError);
    const count = await CommunityMeeting.countDocuments({ organizerId: new ObjectId(userId), archived: false });
    if (count >= cm.MAX_MEETINGS_PER_ORGANIZER) return res.status(429).json({ error: `אפשר עד ${cm.MAX_MEETINGS_PER_ORGANIZER} מפגשים קבועים.`, code: 'limit' });
    const meeting = await CommunityMeeting.create({ ...input.values, organizerId: new ObjectId(userId), code: await newUniqueCode(), members: [] });
    const plain = meeting.toObject();
    try { await putInCalendar(req, userId, plain); } catch (e) { console.warn('[Meetings] organizer calendar failed:', e.message); }
    const nameOf = await namesFor([userId]);
    res.status(201).json({ ok: true, meeting: { ...summary(plain, userId, nameOf, israelDate()), code: plain.code } });
  } catch (err) {
    console.error('Create meeting error:', err);
    res.status(500).json({ error: 'שגיאה ביצירת המפגש.' });
  }
});

// GET /api/meetings/join/:code → what the join screen shows (works signed out too)
router.get('/join/:code', async (req, res) => {
  try {
    const code = cm.normalizeCode(req.params.code);
    const meeting = code && await CommunityMeeting.findOne({ code, archived: false }).lean();
    if (!meeting) return res.status(404).json({ error: 'הקישור לא נמצא. בדקו אותו מול המארגן.', code: 'not_found' });
    const userId = getUserId(req);
    const nameOf = await namesFor([meeting.organizerId]);
    const s = summary(meeting, userId, nameOf, israelDate());
    delete s.nextRsvp; // who is coming is for members
    res.json({ meeting: s, joined: !!userId && isMember(meeting, userId), mine: !!userId && isOrganizer(meeting, userId) });
  } catch (err) {
    console.error('Meeting preview error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת המפגש.' });
  }
});

// POST /api/meetings/join/:code → join (idempotent); the meeting enters my calendar
router.post('/join/:code', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const code = cm.normalizeCode(req.params.code);
    const meeting = code && await CommunityMeeting.findOne({ code, archived: false }).lean();
    if (!meeting) return res.status(404).json({ error: 'הקישור לא נמצא. בדקו אותו מול המארגן.', code: 'not_found' });
    if (isOrganizer(meeting, userId)) return res.status(409).json({ error: 'זה המפגש שלך. שלחו את הקישור לחברי הקהילה.', code: 'own' });
    if (isMember(meeting, userId)) {
      return res.json({ ok: true, already: true, id: String(meeting._id) });
    }
    if ((meeting.members || []).length >= cm.MAX_MEMBERS) return res.status(409).json({ error: 'המפגש מלא.', code: 'full' });
    await CommunityMeeting.updateOne(
      { _id: meeting._id, 'members.userId': { $ne: new ObjectId(userId) } },
      { $push: { members: { userId: new ObjectId(userId), joinedAt: new Date() } } }
    );
    let inCalendar = true;
    try { inCalendar = await putInCalendar(req, userId, meeting); } catch (e) { inCalendar = false; console.warn('[Meetings] join calendar failed:', e.message); }
    res.json({ ok: true, id: String(meeting._id), inCalendar });
  } catch (err) {
    console.error('Join meeting error:', err);
    res.status(500).json({ error: 'שגיאה בהצטרפות למפגש.' });
  }
});

// GET /api/meetings/:id → the meeting page: details, next dates, who is coming
router.get('/:id', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId);
    if (!meeting) return;
    const today = israelDate();
    const upcoming = cm.occurrences(meeting, today, 6);
    const ids = [meeting.organizerId, ...(meeting.rsvps || []).filter(r => r.status === 'yes').map(r => r.userId)];
    const nameOf = await namesFor(ids);
    const mine = isOrganizer(meeting, userId);
    res.json({
      meeting: { ...summary(meeting, userId, nameOf, today), ...(mine ? { code: meeting.code } : {}) },
      upcoming: upcoming.map(o => ({ ...o, rsvp: cm.rsvpSummary(meeting, o.date, nameOf, userId) })),
      cancelledDates: mine ? (meeting.cancelledDates || []).filter(d => d >= today) : undefined
    });
  } catch (err) {
    console.error('Meeting page error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת המפגש.' });
  }
});

// GET /api/meetings/:id/members → who is in the meeting (first name + initial), with my friendship state
router.get('/:id/members', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId);
    if (!meeting) return;
    const ids = everyoneOf(meeting);
    const nameOf = await namesFor(ids);
    const uid = new ObjectId(userId);
    const rows = await Friendship.find({ $or: [{ requesterId: uid }, { recipientId: uid }] }).lean();
    const byOther = new Map(rows.map(f => [String(String(f.requesterId) === userId ? f.recipientId : f.requesterId), f]));
    const organizerId = String(meeting.organizerId?._id || meeting.organizerId);
    res.json({
      members: ids.map(id => {
        const f = byOther.get(String(id));
        let friend = 'none';
        if (String(id) === userId) friend = 'me';
        else if (f) friend = f.status === 'accepted' ? 'friends' : (String(f.requesterId) === userId ? 'requested' : 'incoming');
        return { userId: String(id), name: nameOf(id), organizer: String(id) === organizerId, friend, ...(friend === 'incoming' ? { requestId: String(f._id) } : {}) };
      })
    });
  } catch (err) {
    console.error('Meeting members error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת המשתתפים.' });
  }
});

// PUT /api/meetings/:id/rsvp { date, status: yes|maybe|no|clear }
router.put('/:id/rsvp', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId);
    if (!meeting) return;
    const { date, status } = req.body || {};
    if (!['yes', 'maybe', 'no', 'clear'].includes(status)) return res.status(400).json({ error: 'תשובה לא תקינה.', code: 'status' });
    const today = israelDate();
    if (!cm.validDateKey(date) || !cm.occurrences(meeting, today, 12).some(o => o.date === date)) {
      return res.status(400).json({ error: 'אין מפגש בתאריך הזה.', code: 'date' });
    }
    const uid = new ObjectId(userId);
    await CommunityMeeting.updateOne({ _id: meeting._id }, { $pull: { rsvps: { userId: uid, date } } });
    await CommunityMeeting.updateOne({ _id: meeting._id }, { $pull: { rsvps: { date: { $lt: addDays(today, -14) } } } }); // old answers
    if (status !== 'clear') await CommunityMeeting.updateOne({ _id: meeting._id }, { $push: { rsvps: { userId: uid, date, status } } });
    const fresh = await CommunityMeeting.findById(meeting._id).lean();
    const nameOf = await namesFor((fresh.rsvps || []).filter(r => r.status === 'yes').map(r => r.userId));
    res.json({ ok: true, rsvp: cm.rsvpSummary(fresh, date, nameOf, userId) });
  } catch (err) {
    console.error('RSVP error:', err);
    res.status(500).json({ error: 'שגיאה בשמירת התשובה.' });
  }
});

// PATCH /api/meetings/:id (organizer) → change the whole series
router.patch('/:id', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId, { organizerOnly: true });
    if (!meeting) return;
    const input = cm.checkMeetingInput(req.body, { partial: true });
    if (input.error) return res.status(400).json(input);
    const merged = { ...meeting, ...input.values };
    const timeError = cm.checkMeetingTime(merged);
    if (timeError) return res.status(400).json(timeError);
    const timeChanged = ['day', 'startTime', 'durationMin', 'place', 'title'].some(k => input.values[k] !== undefined && input.values[k] !== meeting[k]);
    // A new weekday or time makes old cancelled/moved dates meaningless.
    const reset = (input.values.day && input.values.day !== meeting.day) ? { cancelledDates: [], moves: [], remindedDates: [] } : {};
    await CommunityMeeting.updateOne({ _id: meeting._id }, { $set: { ...input.values, ...reset } });
    const fresh = await CommunityMeeting.findById(meeting._id).lean();
    refreshEveryone(req, fresh);
    if (timeChanged) pushToAll(fresh, cm.pushText('changed', { meeting: fresh }), `meeting-changed-${fresh._id}`, new Set([userId]));
    const nameOf = await namesFor([userId]);
    res.json({ ok: true, meeting: { ...summary(fresh, userId, nameOf, israelDate()), code: fresh.code } });
  } catch (err) {
    console.error('Update meeting error:', err);
    res.status(500).json({ error: 'שגיאה בעדכון המפגש.' });
  }
});

// POST /api/meetings/:id/cancel-date { date } (organizer) → this date only
router.post('/:id/cancel-date', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId, { organizerOnly: true });
    if (!meeting) return;
    const { date } = req.body || {};
    const today = israelDate();
    const occ = cm.validDateKey(date) && cm.occurrences(meeting, today, 12).find(o => o.date === date);
    if (!occ) return res.status(400).json({ error: 'אין מפגש בתאריך הזה.', code: 'date' });
    const update = occ.moved
      ? { $pull: { moves: { to: date } } }
      : { $addToSet: { cancelledDates: date } };
    await CommunityMeeting.updateOne({ _id: meeting._id }, update);
    // a moved occurrence being cancelled also cancels its original date
    if (occ.moved && occ.movedFrom) await CommunityMeeting.updateOne({ _id: meeting._id }, { $addToSet: { cancelledDates: occ.movedFrom } });
    const fresh = await CommunityMeeting.findById(meeting._id).lean();
    refreshEveryone(req, fresh);
    const pushed = pushToAll(fresh, cm.pushText('cancelled', { meeting: fresh, occurrence: occ }), `meeting-cancel-${fresh._id}-${date}`, new Set([userId]));
    res.json({ ok: true, pushed });
  } catch (err) {
    console.error('Cancel date error:', err);
    res.status(500).json({ error: 'שגיאה בביטול המפגש.' });
  }
});

// POST /api/meetings/:id/move-date { from, to, startTime } (organizer) → this date only
router.post('/:id/move-date', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId, { organizerOnly: true });
    if (!meeting) return;
    const { from, to } = req.body || {};
    const startTime = req.body?.startTime || meeting.startTime;
    const today = israelDate();
    const occ = cm.validDateKey(from) && cm.occurrences(meeting, today, 12).find(o => o.date === from && !o.moved);
    if (!occ) return res.status(400).json({ error: 'אין מפגש רגיל בתאריך הזה.', code: 'date' });
    if (!cm.validDateKey(to) || to < today) return res.status(400).json({ error: 'תאריך חדש לא תקין.', code: 'to' });
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) return res.status(400).json({ error: 'שעה לא תקינה.', code: 'time' });
    const shabbat = cm.checkShabbatTime(cm.weekdayIndex(to), startTime, meeting.durationMin);
    if (shabbat) return res.status(400).json({ error: shabbat, code: 'shabbat' });
    if (cm.isYomTov(to)) return res.status(400).json({ error: 'התאריך החדש חל בחג.', code: 'holiday' });
    await CommunityMeeting.updateOne({ _id: meeting._id }, { $pull: { moves: { from } } });
    await CommunityMeeting.updateOne({ _id: meeting._id }, { $push: { moves: { from, to, startTime } } });
    const fresh = await CommunityMeeting.findById(meeting._id).lean();
    refreshEveryone(req, fresh);
    const moved = { date: to, startTime };
    const pushed = pushToAll(fresh, cm.pushText('moved', { meeting: fresh, occurrence: moved }), `meeting-move-${fresh._id}-${from}`, new Set([userId]));
    res.json({ ok: true, pushed });
  } catch (err) {
    console.error('Move date error:', err);
    res.status(500).json({ error: 'שגיאה בהזזת המפגש.' });
  }
});

// POST /api/meetings/:id/leave → members leave (their calendar entries go)
router.post('/:id/leave', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId);
    if (!meeting) return;
    if (isOrganizer(meeting, userId)) return res.status(409).json({ error: 'המארגן לא יכול לעזוב. אפשר לסגור את המפגש.', code: 'own' });
    await CommunityMeeting.updateOne({ _id: meeting._id }, { $pull: { members: { userId: new ObjectId(userId) }, rsvps: { userId: new ObjectId(userId) } } });
    try { await takeFromCalendar(req, userId, meeting._id); } catch (e) { console.warn('[Meetings] leave calendar failed:', e.message); }
    res.json({ ok: true });
  } catch (err) {
    console.error('Leave meeting error:', err);
    res.status(500).json({ error: 'שגיאה ביציאה מהמפגש.' });
  }
});

// DELETE /api/meetings/:id (organizer) → close the meeting for everyone
router.delete('/:id', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId, { organizerOnly: true });
    if (!meeting) return;
    await CommunityMeeting.updateOne({ _id: meeting._id }, { $set: { archived: true } });
    setImmediate(async () => {
      for (const uid of everyoneOf(meeting)) {
        try { await takeFromCalendar(req, uid, meeting._id); } catch (e) { console.warn('[Meetings] close calendar failed:', e.message); }
      }
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Close meeting error:', err);
    res.status(500).json({ error: 'שגיאה בסגירת המפגש.' });
  }
});

// DELETE /api/meetings/:id/members/:memberId (organizer) → remove a member
router.delete('/:id/members/:memberId', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId, { organizerOnly: true });
    if (!meeting) return;
    if (!validId(req.params.memberId) || !isMember(meeting, req.params.memberId)) return res.status(404).json({ error: 'החבר לא נמצא.', code: 'not_found' });
    const target = new ObjectId(req.params.memberId);
    await CommunityMeeting.updateOne({ _id: meeting._id }, { $pull: { members: { userId: target }, rsvps: { userId: target } } });
    try { await takeFromCalendar(req, req.params.memberId, meeting._id); } catch (e) { /* best effort */ }
    res.json({ ok: true });
  } catch (err) {
    console.error('Remove member error:', err);
    res.status(500).json({ error: 'שגיאה בהסרת החבר.' });
  }
});

// ── messages ──────────────────────────────────────────────────────
function messageView(msg, viewerId, organizerId, nameOf) {
  const authorId = String(msg.authorId);
  return {
    id: String(msg._id), text: msg.text, announce: !!msg.announce,
    author: nameOf(msg.authorId), byOrganizer: authorId === String(organizerId),
    mine: authorId === String(viewerId), at: msg.createdAt,
    hidden: !!msg.hidden, reported: (msg.reports || []).some(r => String(r) === String(viewerId))
  };
}

// GET /api/meetings/:id/messages?before=<iso> → newest first, 30 at a time
router.get('/:id/messages', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId);
    if (!meeting) return;
    const organizer = isOrganizer(meeting, userId);
    const query = { meetingId: meeting._id, removed: false };
    const before = req.query.before && new Date(String(req.query.before));
    if (before && !Number.isNaN(before.getTime())) query.createdAt = { $lt: before };
    const rows = await MeetingMessage.find(query).sort({ createdAt: -1 }).limit(31).lean();
    const visible = rows.filter(m => !m.hidden || organizer || String(m.authorId) === userId);
    const page = visible.slice(0, 30);
    const nameOf = await namesFor(page.map(m => m.authorId));
    const user = await User.findById(userId).select('communityRulesAcceptedAt').lean();
    res.json({
      messages: page.map(m => messageView(m, userId, meeting.organizerId, nameOf)),
      hasMore: rows.length > 30,
      rulesAccepted: !!user?.communityRulesAcceptedAt
    });
  } catch (err) {
    console.error('Meeting messages error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת ההודעות.' });
  }
});

// POST /api/meetings/:id/messages { text, announce, push, acceptRules }
router.post('/:id/messages', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const meeting = await loadMeeting(req, res, userId);
    if (!meeting) return;
    const user = await User.findById(userId).select('communityRulesAcceptedAt').lean();
    if (!user?.communityRulesAcceptedAt) {
      if (!req.body?.acceptRules) return res.status(400).json({ error: 'צריך לאשר את כללי הקהילה.', code: 'rules' });
      await User.updateOne({ _id: userId }, { $set: { communityRulesAcceptedAt: new Date() } });
    }
    const checked = checkPostText(req.body?.text);
    if (checked.error) return res.status(400).json(checked);
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const recent = await MeetingMessage.countDocuments({ authorId: new ObjectId(userId), createdAt: { $gte: since } });
    if (recent >= cm.MESSAGE_DAILY_LIMIT) return res.status(429).json({ error: 'הגעתם למגבלת ההודעות היומית.', code: 'limit' });
    const organizer = isOrganizer(meeting, userId);
    const announce = organizer && req.body?.announce === true;
    const msg = await MeetingMessage.create({ meetingId: meeting._id, authorId: new ObjectId(userId), text: checked.text, announce });
    let pushed = false;
    if (announce && req.body?.push === true) {
      pushed = pushToAll(meeting, cm.pushText('message', { meeting, text: checked.text }), `meeting-msg-${msg._id}`, new Set([userId]));
    }
    const nameOf = await namesFor([userId]);
    res.status(201).json({ ok: true, message: messageView(msg.toObject(), userId, meeting.organizerId, nameOf), pushed, pushHeldBack: !!(announce && req.body?.push === true && !pushed) });
  } catch (err) {
    console.error('Post meeting message error:', err);
    res.status(500).json({ error: 'שגיאה בשליחת ההודעה.' });
  }
});

// POST /api/meetings/messages/:mid/report → three reports hide it for the organizer to check
router.post('/messages/:mid/report', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    if (!validId(req.params.mid)) return res.status(404).json({ error: 'ההודעה לא נמצאה.', code: 'not_found' });
    const msg = await MeetingMessage.findOne({ _id: req.params.mid, removed: false }).lean();
    const meeting = msg && await CommunityMeeting.findOne({ _id: msg.meetingId, archived: false }).lean();
    if (!meeting || !isIn(meeting, userId)) return res.status(404).json({ error: 'ההודעה לא נמצאה.', code: 'not_found' });
    if (String(msg.authorId) === userId) return res.status(400).json({ error: 'אי אפשר לדווח על הודעה שלכם.', code: 'own' });
    const updated = await MeetingMessage.findOneAndUpdate(
      { _id: msg._id, reports: { $ne: new ObjectId(userId) } },
      { $addToSet: { reports: new ObjectId(userId) } },
      { new: true }
    ).lean();
    if (updated && updated.reports.length >= cm.REPORTS_TO_HIDE && !updated.hidden) {
      await MeetingMessage.updateOne({ _id: msg._id }, { $set: { hidden: true } });
      notifyUser(meeting.organizerId, { title: `${meeting.emoji || '👥'} ${meeting.title}`, body: 'הודעה הוסתרה אחרי כמה דיווחים. אפשר לבדוק אותה בעמוד המפגש.', url: `/?meeting=${meeting._id}`, tag: `meeting-hidden-${msg._id}` }).catch(() => {});
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('Report message error:', err);
    res.status(500).json({ error: 'שגיאה בשליחת הדיווח.' });
  }
});

// POST /api/meetings/messages/:mid/restore (organizer) → show a hidden message again
router.post('/messages/:mid/restore', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    if (!validId(req.params.mid)) return res.status(404).json({ error: 'ההודעה לא נמצאה.', code: 'not_found' });
    const msg = await MeetingMessage.findOne({ _id: req.params.mid, removed: false }).lean();
    const meeting = msg && await CommunityMeeting.findOne({ _id: msg.meetingId, archived: false }).lean();
    if (!meeting || !isOrganizer(meeting, userId)) return res.status(404).json({ error: 'ההודעה לא נמצאה.', code: 'not_found' });
    await MeetingMessage.updateOne({ _id: msg._id }, { $set: { hidden: false, reports: [] } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Restore message error:', err);
    res.status(500).json({ error: 'שגיאה בשחזור ההודעה.' });
  }
});

// DELETE /api/meetings/messages/:mid → the author or the organizer removes it
router.delete('/messages/:mid', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    if (!validId(req.params.mid)) return res.status(404).json({ error: 'ההודעה לא נמצאה.', code: 'not_found' });
    const msg = await MeetingMessage.findOne({ _id: req.params.mid, removed: false }).lean();
    const meeting = msg && await CommunityMeeting.findOne({ _id: msg.meetingId, archived: false }).lean();
    if (!meeting || !isIn(meeting, userId)) return res.status(404).json({ error: 'ההודעה לא נמצאה.', code: 'not_found' });
    if (String(msg.authorId) !== userId && !isOrganizer(meeting, userId)) return res.status(403).json({ error: 'אין הרשאה.', code: 'forbidden' });
    await MeetingMessage.updateOne({ _id: msg._id }, { $set: { removed: true } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete message error:', err);
    res.status(500).json({ error: 'שגיאה במחיקת ההודעה.' });
  }
});

module.exports = router;
