// ──────────────────────────────────────────────
// Friend invites: a free Pro month for close friends (services/friendInvites.js)
// ──────────────────────────────────────────────
//   GET  /api/friend-invites            owner: the links made so far
//   POST /api/friend-invites            owner: make a link { label }
//   GET  /api/friend-invites/check/:code public: is this link still good (for the landing banner)
//   POST /api/friend-invites/redeem     signed in: use a link { code }
//   GET  /api/friend-invites/promo       public: is the open "free month for new sign-ups" promotion on
//   POST /api/friend-invites/promo/claim signed in: a new Google/Apple account claims it
//
// Owner routes answer 404 to everyone else, as if they did not exist.
// ──────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');

const JWT_SECRET = require('../config/jwtSecret');
const User = require('../models/User');
const FriendInvite = require('../models/FriendInvite');
const { isOwnerAccount } = require('../services/ownerCredits');
const friendInvites = require('../services/friendInvites');

router.use(express.json({ limit: '8kb' }));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests' }
});

function getAuthenticatedUserId(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
      if (decoded && (decoded.id || decoded._id)) return String(decoded.id || decoded._id);
    } catch (err) {
      // fall through to the session
    }
  }
  if (req.isAuthenticated && req.isAuthenticated()) {
    const sessionUser = req.session?.passport?.user;
    const id = sessionUser?._id || sessionUser?.id;
    if (id) return String(id);
  }
  return null;
}

async function loadOwner(req) {
  const userId = getAuthenticatedUserId(req);
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return null;
  const user = await User.findById(userId).select('email googleId').lean();
  return isOwnerAccount(user) ? user : null;
}

function inviteUrl(req, code) {
  const base = String(req.app.get('frontendUrl') || 'https://www.calendai.org').replace(/\/+$/, '');
  return `${base}/?invite=${code}`;
}

function firstName(displayName) {
  return String(displayName || '').trim().split(/\s+/)[0].slice(0, 30);
}

router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const owner = await loadOwner(req);
    if (!owner) return res.status(404).json({ error: 'Not found' });
    const invites = await FriendInvite.find({ createdBy: owner._id })
      .sort({ createdAt: -1 }).limit(200)
      .populate('redeemedBy', 'displayName')
      .lean();
    const now = Date.now();
    res.json({
      freeDays: friendInvites.FREE_DAYS,
      discountReady: !!friendInvites.friendDiscountCode(),
      invites: invites.map(inv => ({
        id: String(inv._id),
        code: inv.code,
        url: inviteUrl(req, inv.code),
        label: inv.label || '',
        createdAt: inv.createdAt,
        expiresAt: inv.expiresAt,
        status: inv.redeemedBy ? 'used' : (new Date(inv.expiresAt).getTime() <= now ? 'expired' : 'open'),
        redeemedAt: inv.redeemedAt,
        redeemedByName: inv.redeemedBy ? firstName(inv.redeemedBy.displayName) : ''
      }))
    });
  } catch (err) {
    console.error('[friend-invites] list', err.message);
    res.status(500).json({ error: 'Failed to load invites' });
  }
});

router.post('/', limiter, async (req, res) => {
  try {
    const owner = await loadOwner(req);
    if (!owner) return res.status(404).json({ error: 'Not found' });
    const now = new Date();
    const open = await FriendInvite.countDocuments({ createdBy: owner._id, redeemedBy: null, expiresAt: { $gt: now } });
    if (open >= friendInvites.MAX_OPEN_LINKS) {
      return res.status(400).json({ error: `יש כבר ${open} קישורים פתוחים. חכה שישתמשו בהם או שיפוג תוקפם.` });
    }
    const label = String(req.body?.label || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
    const expiresAt = new Date(now.getTime() + friendInvites.LINK_VALID_DAYS * friendInvites.DAY_MS);
    let invite = null;
    for (let attempt = 0; attempt < 5 && !invite; attempt++) {
      try {
        invite = await FriendInvite.create({ code: friendInvites.generateCode(), createdBy: owner._id, label, expiresAt });
      } catch (err) {
        if (err?.code !== 11000) throw err; // code collision: try another
      }
    }
    if (!invite) throw new Error('could not make a unique code');
    res.status(201).json({
      id: String(invite._id),
      code: invite.code,
      url: inviteUrl(req, invite.code),
      label: invite.label,
      createdAt: invite.createdAt,
      expiresAt: invite.expiresAt,
      status: 'open'
    });
  } catch (err) {
    console.error('[friend-invites] create', err.message);
    res.status(500).json({ error: 'Failed to create invite' });
  }
});

router.get('/check/:code', limiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const code = friendInvites.normalizeCode(req.params.code);
    if (!code) return res.json({ valid: false, reason: 'not_found' });
    const invite = await FriendInvite.findOne({ code }).populate('createdBy', 'displayName').lean();
    const reason = friendInvites.inviteBlockReason(invite);
    if (reason) return res.json({ valid: false, reason });
    res.json({ valid: true, freeDays: friendInvites.FREE_DAYS, inviterName: firstName(invite.createdBy?.displayName) });
  } catch (err) {
    console.error('[friend-invites] check', err.message);
    res.status(500).json({ error: 'Failed to check invite' });
  }
});

// Is the open promotion on? Public, for the landing-page banner.
router.get('/promo', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const settings = friendInvites.promoSettings();
    let active = settings.active;
    // Stop advertising it once the total cap is used up.
    if (active) active = (await User.countDocuments({ friendPromo: true })) < settings.maxTotal;
    res.json({ active, freeDays: friendInvites.FREE_DAYS });
  } catch (err) {
    res.json({ active: false, freeDays: friendInvites.FREE_DAYS });
  }
});

// A brand-new Google/Apple account claims the open promotion's free month.
router.post('/promo/claim', limiter, async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req);
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return res.status(401).json({ error: 'Not authenticated' });
    const ipHash = friendInvites.hashIp(req.ip, JWT_SECRET);
    const result = await friendInvites.claimPromo({ User, userId, ipHash });
    if (!result.ok) return res.status(400).json({ ok: false, reason: result.reason });
    res.json({ ok: true, freeDays: friendInvites.FREE_DAYS, proExpiresAt: result.proExpiresAt });
  } catch (err) {
    console.error('[friend-invites] promo claim', err.message);
    res.status(500).json({ error: 'Failed to claim promotion' });
  }
});

router.post('/redeem', limiter, async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req);
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return res.status(401).json({ error: 'Not authenticated' });
    const result = await friendInvites.redeemInvite({ FriendInvite, User, userId, code: req.body?.code });
    if (!result.ok) return res.status(400).json({ ok: false, reason: result.reason });
    res.json({ ok: true, freeDays: friendInvites.FREE_DAYS, proExpiresAt: result.proExpiresAt });
  } catch (err) {
    console.error('[friend-invites] redeem', err.message);
    res.status(500).json({ error: 'Failed to redeem invite' });
  }
});

module.exports = router;
