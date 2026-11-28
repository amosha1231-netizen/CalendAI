// ──────────────────────────────────────────────
// Community Routes — a page per challenge: completion %, official CalendAI
// posts, participants' posts and comments, likes, reports and hiding.
// Mounted at /api/community.
// Privacy: an author is shown only as "First L." — never an email, a photo
// or a user id. Moderation: report (3 → hidden until the owner checks),
// hide an author for yourself, delete your own post; the owner (OWNER_EMAILS)
// approves official posts and restores or removes hidden ones.
// ──────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Goal = require('../models/Goal');
const ChallengePost = require('../models/ChallengePost');
const TaskCheckin = require('../models/TaskCheckin');
const User = require('../models/User');
const { isOwnerAccount, getOwnerEmails } = require('../services/ownerCredits');
const { notifyUser } = require('../services/userNotify');
const cc = require('../services/challengeCommunity');

const JWT_SECRET = require('../config/jwtSecret');
const { ObjectId } = mongoose.Types;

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

async function loadViewer(req) {
  const userId = getUserId(req);
  if (!userId) return null;
  const user = await User.findById(userId).select('email googleId displayName communityMuted communityRulesAcceptedAt').lean();
  if (!user) return null;
  return { id: userId, user, isOwner: isOwnerAccount(user), muted: new Set((user.communityMuted || []).map(String)) };
}

const validId = id => typeof id === 'string' && ObjectId.isValid(id);

/** What the page shows for a post. No user ids, no emails, no photos. */
function toPublicPost(p, viewer, names, comments = []) {
  const authorId = p.authorId ? String(p.authorId) : null;
  return {
    id: String(p._id),
    official: !!p.official,
    author: p.official ? 'CalendAI' : (names.get(authorId) || ''),
    title: p.title || '', titleEn: p.titleEn || '',
    text: p.text, textEn: p.textEn || '',
    at: p.publishAt || p.createdAt,
    likes: (p.likes || []).length,
    liked: !!viewer && (p.likes || []).some(id => String(id) === viewer.id),
    mine: !!viewer && authorId === viewer.id,
    hidden: !!p.hidden,
    reports: viewer?.isOwner ? (p.reports || []).length : undefined,
    reported: !!viewer && (p.reports || []).some(r => String(r.userId) === viewer.id),
    comments
  };
}

/** Mongo filter for what a viewer may see on a page. */
function visibleFilter(goalId, viewer) {
  const now = new Date();
  const or = [
    { official: true, status: 'approved', publishAt: { $lte: now } },
    { official: { $ne: true }, hidden: { $ne: true } }
  ];
  if (viewer?.isOwner) or.push({ official: { $ne: true }, hidden: true });
  else if (viewer) or.push({ official: { $ne: true }, hidden: true, authorId: new ObjectId(viewer.id) });
  const filter = { goalId, removed: { $ne: true }, $or: or };
  if (viewer?.muted.size) filter.authorId = { $nin: [...viewer.muted].map(id => new ObjectId(id)) };
  return filter;
}

async function namesFor(posts) {
  const ids = [...new Set(posts.map(p => p.authorId && String(p.authorId)).filter(Boolean))];
  if (!ids.length) return new Map();
  const users = await User.find({ _id: { $in: ids } }).select('displayName').lean();
  return new Map(users.map(u => [String(u._id), cc.publicName(u.displayName)]));
}

// GET /api/community/:goalId?before=<iso> → page header, stats, my status, posts
router.get('/:goalId', async (req, res) => {
  try {
    if (!validId(req.params.goalId)) return res.status(404).json({ error: 'האתגר לא נמצא.' });
    const goal = await Goal.findById(req.params.goalId)
      .select('title titleEn description descriptionEn emoji category durationDays kind featuredKey isPublic participants createdAt')
      .lean();
    if (!goal || goal.kind === 'task') return res.status(404).json({ error: 'האתגר לא נמצא.' });
    const viewer = await loadViewer(req);

    const participants = (goal.participants || []).filter(p => p.status !== 'left');
    const today = cc.israelDate();
    const marks = participants.length ? await TaskCheckin.find({
      key: `goal:${goal._id}`, status: 'done',
      date: { $gte: cc.addDays(today, -6), $lte: today },
      userId: { $in: participants.map(p => p.userId) }
    }).select('userId date').lean() : [];
    const stats = cc.completionStats(participants, marks, today);

    let me = null;
    if (viewer) {
      const mine = participants.find(p => String(p.userId) === viewer.id);
      if (mine) {
        const joinedDay = cc.israelDate(new Date(mine.joinedAt || goal.createdAt));
        const dayN = Math.max(1, Math.round((Date.parse(today) - Date.parse(joinedDay)) / 86400000) + 1);
        me = {
          joined: true,
          day: dayN,
          doneToday: marks.some(m => String(m.userId) === viewer.id && m.date === today),
          streak: mine.currentStreak || 0
        };
      }
    }

    const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : null;
    const filter = { ...visibleFilter(goal._id, viewer), parentId: null };
    if (before) filter.$and = [{ $or: [{ publishAt: { $lt: before } }, { publishAt: null, createdAt: { $lt: before } }] }];
    const posts = await ChallengePost.find(filter).sort({ publishAt: -1, createdAt: -1 }).limit(30).lean();
    const comments = posts.length ? await ChallengePost.find({
      ...visibleFilter(goal._id, viewer), parentId: { $in: posts.map(p => p._id) }
    }).sort({ createdAt: 1 }).limit(300).lean() : [];
    const names = await namesFor([...posts, ...comments]);
    const byParent = new Map();
    for (const c of comments) {
      const k = String(c.parentId);
      if (!byParent.has(k)) byParent.set(k, []);
      byParent.get(k).push(toPublicPost(c, viewer, names));
    }

    let pendingReview = 0;
    if (viewer?.isOwner) {
      pendingReview = await ChallengePost.countDocuments({
        $or: [{ official: true, status: 'pending' }, { official: { $ne: true }, hidden: true, removed: { $ne: true } }]
      });
    }

    res.json({
      challenge: {
        id: String(goal._id),
        title: goal.title, titleEn: goal.titleEn || '',
        description: goal.description || '', descriptionEn: goal.descriptionEn || '',
        emoji: goal.emoji || '', category: goal.category || 'general',
        durationDays: goal.durationDays || null,
        featured: !!goal.featuredKey,
        participantCount: participants.length
      },
      stats,
      me,
      signedIn: !!viewer,
      isOwner: !!viewer?.isOwner,
      pendingReview,
      rulesAccepted: !!viewer?.user.communityRulesAcceptedAt,
      posts: posts.map(p => toPublicPost(p, viewer, names, byParent.get(String(p._id)) || [])),
      hasMore: posts.length === 30
    });
  } catch (err) {
    console.error('[GET /api/community/:goalId]', err.message);
    res.status(500).json({ error: 'שגיאה בטעינת העמוד.' });
  }
});

// POST /api/community/:goalId/posts { text, parentId?, acceptRules? } — participants only
router.post('/:goalId/posts', async (req, res) => {
  try {
    const viewer = await loadViewer(req);
    if (!viewer) return res.status(401).json({ error: 'עליך להתחבר כדי לכתוב.' });
    if (!validId(req.params.goalId)) return res.status(404).json({ error: 'האתגר לא נמצא.' });
    const goal = await Goal.findById(req.params.goalId).select('kind participants').lean();
    if (!goal || goal.kind === 'task') return res.status(404).json({ error: 'האתגר לא נמצא.' });
    const isParticipant = (goal.participants || []).some(p => String(p.userId) === viewer.id);
    if (!isParticipant && !viewer.isOwner) return res.status(403).json({ error: 'הצטרפו לאתגר כדי לשתף.' });

    const body = req.body || {};
    if (!viewer.user.communityRulesAcceptedAt) {
      if (body.acceptRules !== true) return res.status(428).json({ error: 'יש לאשר את כללי הקהילה.', code: 'rules' });
      await User.updateOne({ _id: viewer.id }, { $set: { communityRulesAcceptedAt: new Date() } });
    }

    const checked = cc.checkPostText(body.text);
    if (checked.error) return res.status(400).json({ error: checked.error, code: checked.code });

    let parentId = null;
    if (body.parentId) {
      if (!validId(body.parentId)) return res.status(400).json({ error: 'פוסט לא נמצא.' });
      const parent = await ChallengePost.findOne({ _id: body.parentId, goalId: goal._id, parentId: null, removed: { $ne: true } }).select('_id').lean();
      if (!parent) return res.status(404).json({ error: 'פוסט לא נמצא.' });
      parentId = parent._id;
    }

    const since = new Date(Date.now() - 86400000);
    const recent = await ChallengePost.countDocuments({ authorId: viewer.id, createdAt: { $gte: since } });
    if (recent >= cc.DAILY_POST_LIMIT) return res.status(429).json({ error: 'הגעת למספר הפוסטים היומי. נמשיך מחר.' });

    const now = new Date();
    const post = await ChallengePost.create({
      goalId: goal._id, parentId, authorId: viewer.id, text: checked.text,
      status: 'approved', publishAt: now, createdAt: now
    });
    const names = new Map([[viewer.id, cc.publicName(viewer.user.displayName)]]);
    res.status(201).json({ ok: true, post: toPublicPost(post.toObject(), viewer, names) });
  } catch (err) {
    console.error('[POST /api/community/:goalId/posts]', err.message);
    res.status(500).json({ error: 'שגיאה בשליחה.' });
  }
});

async function findPost(req, res) {
  if (!validId(req.params.postId)) { res.status(404).json({ error: 'פוסט לא נמצא.' }); return null; }
  const post = await ChallengePost.findOne({ _id: req.params.postId, removed: { $ne: true } });
  if (!post) { res.status(404).json({ error: 'פוסט לא נמצא.' }); return null; }
  return post;
}

// POST /api/community/posts/:postId/like → toggles
router.post('/posts/:postId/like', async (req, res) => {
  try {
    const viewer = await loadViewer(req);
    if (!viewer) return res.status(401).json({ error: 'עליך להתחבר.' });
    const post = await findPost(req, res);
    if (!post) return;
    const me = new ObjectId(viewer.id);
    const liked = post.likes.some(id => String(id) === viewer.id);
    await ChallengePost.updateOne({ _id: post._id }, liked ? { $pull: { likes: me } } : { $addToSet: { likes: me } });
    res.json({ ok: true, liked: !liked, likes: post.likes.length + (liked ? -1 : 1) });
  } catch (err) {
    console.error('[POST like]', err.message);
    res.status(500).json({ error: 'שגיאה.' });
  }
});

/** Push the owner(s) when a post is hidden, so reports are reviewed quickly. Best effort. */
async function notifyOwners(goalId) {
  const emails = getOwnerEmails();
  if (!emails.length) return;
  const owners = await User.find({ email: { $in: emails }, googleId: { $exists: true, $ne: null } }).select('_id').lean();
  for (const o of owners) {
    await notifyUser(o._id, {
      title: 'פוסט הוסתר אחרי דיווחים',
      body: 'יש פוסט בעמוד קהילה שמחכה לבדיקה שלך.',
      url: '/', tag: `community-hidden-${goalId}`
    });
  }
}

// POST /api/community/posts/:postId/report { reason } — 3 reports hide a user post
router.post('/posts/:postId/report', async (req, res) => {
  try {
    const viewer = await loadViewer(req);
    if (!viewer) return res.status(401).json({ error: 'עליך להתחבר.' });
    const post = await findPost(req, res);
    if (!post) return;
    if (post.official) return res.status(400).json({ error: 'זה פוסט רשמי. אפשר לכתוב לנו דרך יצירת קשר.' });
    if (post.reports.some(r => String(r.userId) === viewer.id)) return res.json({ ok: true, hidden: post.hidden });
    const reason = String(req.body?.reason || '').slice(0, 200);
    const updated = await ChallengePost.findOneAndUpdate(
      { _id: post._id, 'reports.userId': { $ne: new ObjectId(viewer.id) } },
      { $push: { reports: { userId: viewer.id, reason, at: new Date() } } },
      { new: true }
    );
    const count = updated ? updated.reports.length : post.reports.length;
    if (count >= cc.REPORTS_TO_HIDE && !post.hidden) {
      await ChallengePost.updateOne({ _id: post._id }, { $set: { hidden: true } });
      notifyOwners(post.goalId).catch(() => {});
    }
    console.log(`[community] post ${post._id} reported (${count})`);
    res.json({ ok: true, hidden: count >= cc.REPORTS_TO_HIDE });
  } catch (err) {
    console.error('[POST report]', err.message);
    res.status(500).json({ error: 'שגיאה.' });
  }
});

// POST /api/community/posts/:postId/mute-author — hide this author's posts for me
router.post('/posts/:postId/mute-author', async (req, res) => {
  try {
    const viewer = await loadViewer(req);
    if (!viewer) return res.status(401).json({ error: 'עליך להתחבר.' });
    const post = await findPost(req, res);
    if (!post) return;
    if (!post.authorId || String(post.authorId) === viewer.id) return res.status(400).json({ error: 'אי אפשר להסתיר את הפוסט הזה.' });
    await User.updateOne({ _id: viewer.id }, { $addToSet: { communityMuted: post.authorId } });
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST mute]', err.message);
    res.status(500).json({ error: 'שגיאה.' });
  }
});

// DELETE /api/community/posts/:postId — the author, or the owner
router.delete('/posts/:postId', async (req, res) => {
  try {
    const viewer = await loadViewer(req);
    if (!viewer) return res.status(401).json({ error: 'עליך להתחבר.' });
    const post = await findPost(req, res);
    if (!post) return;
    const isAuthor = post.authorId && String(post.authorId) === viewer.id;
    if (!isAuthor && !viewer.isOwner) return res.status(403).json({ error: 'אין הרשאה.' });
    if (post.official) await ChallengePost.updateOne({ _id: post._id }, { $set: { status: 'rejected' } });
    else await ChallengePost.updateMany({ $or: [{ _id: post._id }, { parentId: post._id }] }, { $set: { removed: true } });
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE post]', err.message);
    res.status(500).json({ error: 'שגיאה.' });
  }
});

// ── Owner: the review queue ──

async function requireOwner(req, res) {
  const viewer = await loadViewer(req);
  if (!viewer || !viewer.isOwner) { res.status(403).json({ error: 'רק לבעלים.' }); return null; }
  return viewer;
}

// GET /api/community/admin/queue → pending official posts and hidden user posts
router.get('/admin/queue', async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    const [pending, scheduled, hidden] = await Promise.all([
      ChallengePost.find({ official: true, status: 'pending' }).sort({ order: 1 }).lean(),
      ChallengePost.find({ official: true, status: 'approved', publishAt: { $gt: new Date() } }).sort({ publishAt: 1 }).lean(),
      ChallengePost.find({ official: { $ne: true }, hidden: true, removed: { $ne: true } }).sort({ createdAt: -1 }).limit(100).lean()
    ]);
    const goalIds = [...new Set([...pending, ...scheduled, ...hidden].map(p => String(p.goalId)))];
    const goals = await Goal.find({ _id: { $in: goalIds } }).select('title emoji').lean();
    const goalById = new Map(goals.map(g => [String(g._id), g]));
    const names = await namesFor(hidden);
    const row = p => ({
      id: String(p._id),
      challenge: goalById.get(String(p.goalId))?.title || '',
      emoji: goalById.get(String(p.goalId))?.emoji || '',
      goalId: String(p.goalId),
      title: p.title || '', text: p.text, order: p.order || 0,
      publishAt: p.publishAt || null,
      author: p.official ? 'CalendAI' : (names.get(String(p.authorId)) || ''),
      reports: (p.reports || []).map(r => r.reason).filter(Boolean)
    });
    res.json({ pending: pending.map(row), scheduled: scheduled.map(row), hidden: hidden.map(row) });
  } catch (err) {
    console.error('[GET admin/queue]', err.message);
    res.status(500).json({ error: 'שגיאה.' });
  }
});

/** The next Monday/Thursday slot after the last post already scheduled for this challenge. */
async function slotFor(goalId) {
  const last = await ChallengePost.findOne({ goalId, official: true, status: 'approved', publishAt: { $ne: null } })
    .sort({ publishAt: -1 }).select('publishAt').lean();
  const after = last && last.publishAt > new Date() ? last.publishAt : new Date();
  return cc.nextSlot(after);
}

// POST /api/community/admin/official/:postId/approve { title?, text? }
router.post('/admin/official/:postId/approve', async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    if (!validId(req.params.postId)) return res.status(404).json({ error: 'לא נמצא.' });
    const post = await ChallengePost.findOne({ _id: req.params.postId, official: true, status: 'pending' }).lean();
    if (!post) return res.status(404).json({ error: 'לא נמצא או כבר אושר.' });
    const set = { status: 'approved', publishAt: await slotFor(post.goalId) };
    if (typeof req.body?.text === 'string' && req.body.text.trim()) set.text = req.body.text.trim().slice(0, 1500);
    if (typeof req.body?.title === 'string' && req.body.title.trim()) set.title = req.body.title.trim().slice(0, 120);
    await ChallengePost.updateOne({ _id: post._id }, { $set: set });
    res.json({ ok: true, publishAt: set.publishAt });
  } catch (err) {
    console.error('[POST approve]', err.message);
    res.status(500).json({ error: 'שגיאה.' });
  }
});

// POST /api/community/admin/official/approve-all { goalId? } — in order, one slot each
router.post('/admin/official/approve-all', async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    const filter = { official: true, status: 'pending' };
    if (req.body?.goalId) {
      if (!validId(req.body.goalId)) return res.status(400).json({ error: 'שגיאה.' });
      filter.goalId = req.body.goalId;
    }
    const pending = await ChallengePost.find(filter).sort({ order: 1 }).select('_id goalId').lean();
    for (const p of pending) {
      await ChallengePost.updateOne({ _id: p._id, status: 'pending' }, { $set: { status: 'approved', publishAt: await slotFor(p.goalId) } });
    }
    res.json({ ok: true, approved: pending.length });
  } catch (err) {
    console.error('[POST approve-all]', err.message);
    res.status(500).json({ error: 'שגיאה.' });
  }
});

// POST /api/community/admin/official/:postId/reject — never published
router.post('/admin/official/:postId/reject', async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    if (!validId(req.params.postId)) return res.status(404).json({ error: 'לא נמצא.' });
    await ChallengePost.updateOne({ _id: req.params.postId, official: true }, { $set: { status: 'rejected' } });
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST reject]', err.message);
    res.status(500).json({ error: 'שגיאה.' });
  }
});

// POST /api/community/admin/posts/:postId/restore — show a hidden post again
router.post('/admin/posts/:postId/restore', async (req, res) => {
  try {
    if (!(await requireOwner(req, res))) return;
    if (!validId(req.params.postId)) return res.status(404).json({ error: 'לא נמצא.' });
    await ChallengePost.updateOne({ _id: req.params.postId }, { $set: { hidden: false, reports: [] } });
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST restore]', err.message);
    res.status(500).json({ error: 'שגיאה.' });
  }
});

module.exports = router;
module.exports.toPublicPost = toPublicPost;
module.exports.visibleFilter = visibleFilter;
