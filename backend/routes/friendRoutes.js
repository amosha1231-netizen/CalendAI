// ──────────────────────────────────────────────
// Friend Routes — a mutual friends list. Mounted at /api/friends.
// People meet in a community meeting; either member can send a request to
// another member of the same meeting, and the friendship exists only after the
// other person accepts. Only first name + last initial are ever shown.
// ──────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Friendship = require('../models/Friendship');
const CommunityMeeting = require('../models/CommunityMeeting');
const User = require('../models/User');
const { notifyUser } = require('../services/userNotify');
const { publicName } = require('../services/challengeCommunity');

const JWT_SECRET = require('../config/jwtSecret');
const { ObjectId } = mongoose.Types;
const validId = id => typeof id === 'string' && ObjectId.isValid(id);
const MAX_PENDING_OUT = 50;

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

const pairOf = (a, b) => [String(a), String(b)].sort().join(':');
const other = (f, me) => (String(f.requesterId) === String(me) ? f.recipientId : f.requesterId);
const inMeeting = (m, userId) => String(m.organizerId) === String(userId) || (m.members || []).some(x => String(x.userId) === String(userId));

async function namesFor(ids) {
  const users = await User.find({ _id: { $in: ids } }).select('displayName').lean();
  const map = new Map(users.map(u => [String(u._id), publicName(u.displayName) || 'משתמש']));
  return id => map.get(String(id)) || 'משתמש';
}

// GET /api/friends → { friends, incoming, outgoing }
router.get('/', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const uid = new ObjectId(userId);
    const rows = await Friendship.find({ $or: [{ requesterId: uid }, { recipientId: uid }] }).sort({ createdAt: -1 }).limit(500).lean();
    const nameOf = await namesFor(rows.map(f => other(f, userId)));
    const view = f => ({ id: String(f._id), userId: String(other(f, userId)), name: nameOf(other(f, userId)) });
    res.json({
      friends: rows.filter(f => f.status === 'accepted').map(view),
      incoming: rows.filter(f => f.status === 'pending' && String(f.recipientId) === userId).map(view),
      outgoing: rows.filter(f => f.status === 'pending' && String(f.requesterId) === userId).map(view)
    });
  } catch (err) {
    console.error('Friends list error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת החברים.' });
  }
});

// POST /api/friends/request { userId, meetingId } → ask a member of a shared meeting to be friends
router.post('/request', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const { userId: targetId, meetingId } = req.body || {};
    if (!validId(targetId) || !validId(meetingId)) return res.status(400).json({ error: 'בקשה לא תקינה.', code: 'bad_request' });
    if (targetId === userId) return res.status(400).json({ error: 'אי אפשר להוסיף את עצמך.', code: 'self' });
    const meeting = await CommunityMeeting.findOne({ _id: meetingId, archived: false }).lean();
    if (!meeting || !inMeeting(meeting, userId) || !inMeeting(meeting, targetId)) {
      return res.status(403).json({ error: 'אפשר להוסיף חברים רק מתוך מפגש משותף.', code: 'not_shared' });
    }
    const pair = pairOf(userId, targetId);
    const existing = await Friendship.findOne({ pair }).lean();
    if (existing) {
      if (existing.status === 'accepted') return res.json({ ok: true, status: 'friends' });
      if (String(existing.requesterId) === userId) return res.json({ ok: true, status: 'requested' });
      // they already asked me: asking back is the same as accepting
      await Friendship.updateOne({ _id: existing._id, status: 'pending' }, { $set: { status: 'accepted', acceptedAt: new Date() } });
      return res.json({ ok: true, status: 'friends' });
    }
    const pending = await Friendship.countDocuments({ requesterId: new ObjectId(userId), status: 'pending' });
    if (pending >= MAX_PENDING_OUT) return res.status(429).json({ error: 'יש יותר מדי בקשות שממתינות.', code: 'limit' });
    await Friendship.create({ pair, requesterId: new ObjectId(userId), recipientId: new ObjectId(targetId), viaMeetingId: meeting._id });
    const nameOf = await namesFor([userId]);
    notifyUser(targetId, { title: 'בקשת חברות', body: `${nameOf(userId)} מהמפגש "${meeting.title}" רוצה להוסיף אותך כחבר.`, url: '/?friends=1', tag: `friend-${pair}` }).catch(() => {});
    res.status(201).json({ ok: true, status: 'requested' });
  } catch (err) {
    if (err && err.code === 11000) return res.json({ ok: true, status: 'requested' }); // a double tap
    console.error('Friend request error:', err);
    res.status(500).json({ error: 'שגיאה בשליחת הבקשה.' });
  }
});

async function loadMine(req, res, userId) {
  if (!validId(req.params.id)) { res.status(404).json({ error: 'הבקשה לא נמצאה.', code: 'not_found' }); return null; }
  const f = await Friendship.findOne({ _id: req.params.id }).lean();
  if (!f || (String(f.requesterId) !== userId && String(f.recipientId) !== userId)) { res.status(404).json({ error: 'הבקשה לא נמצאה.', code: 'not_found' }); return null; }
  return f;
}

// POST /api/friends/:id/accept → only the person who was asked
router.post('/:id/accept', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const f = await loadMine(req, res, userId);
    if (!f) return;
    if (String(f.recipientId) !== userId) return res.status(403).json({ error: 'רק מי שנשלחה אליו הבקשה יכול לאשר.', code: 'forbidden' });
    if (f.status !== 'accepted') {
      await Friendship.updateOne({ _id: f._id }, { $set: { status: 'accepted', acceptedAt: new Date() } });
      const nameOf = await namesFor([userId]);
      notifyUser(f.requesterId, { title: 'בקשת החברות אושרה', body: `${nameOf(userId)} אישר/ה את בקשת החברות שלך.`, url: '/?friends=1', tag: `friend-ok-${f.pair}` }).catch(() => {});
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('Accept friend error:', err);
    res.status(500).json({ error: 'שגיאה באישור הבקשה.' });
  }
});

// DELETE /api/friends/:id → decline a request, cancel mine, or remove a friend (either side)
router.delete('/:id', async (req, res) => {
  try {
    const userId = requireUser(req, res);
    if (!userId) return;
    const f = await loadMine(req, res, userId);
    if (!f) return;
    await Friendship.deleteOne({ _id: f._id });
    res.json({ ok: true });
  } catch (err) {
    console.error('Remove friend error:', err);
    res.status(500).json({ error: 'שגיאה בהסרה.' });
  }
});

module.exports = router;
module.exports.pairOf = pairOf;
