// ──────────────────────────────────────────────
// Owner-only: what the owner's own AI requests cost
// ──────────────────────────────────────────────
// GET /api/admin/my-ai-costs
//
// Only accounts in OWNER_EMAILS (Google-linked, see services/ownerCredits.js)
// get an answer; everyone else gets a plain 404, as if the route did not exist.
// It returns ONLY the signed-in owner's own ledger. Request text is stored only
// for owner accounts (deductAICredit), so other users' requests are never
// stored, let alone shown here.
// ──────────────────────────────────────────────
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const JWT_SECRET = require('../config/jwtSecret');
const User = require('../models/User');
const { isOwnerAccount } = require('../services/ownerCredits');

const MAX_ROWS = 200;

function getAuthenticatedUserId(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
      if (decoded && (decoded.id || decoded._id)) return decoded.id || decoded._id;
    } catch (err) {
      // fall through to the session
    }
  }
  if (req.isAuthenticated && req.isAuthenticated()) {
    const sessionUser = req.session?.passport?.user;
    const id = sessionUser?._id || sessionUser?.id;
    if (id) return id;
  }
  return null;
}

const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

router.get('/my-ai-costs', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const notFound = () => res.status(404).json({ error: 'Not found' });
  try {
    const userId = getAuthenticatedUserId(req);
    if (!userId || !mongoose.Types.ObjectId.isValid(String(userId))) return notFound();
    const user = await User.findById(userId).select('email googleId aiCreditsLedger').lean();
    if (!isOwnerAccount(user)) return notFound();

    const ledger = Array.isArray(user.aiCreditsLedger) ? user.aiCreditsLedger : [];
    const totals = { count: 0, realCostUSD: 0, estimatedCostUSD: 0, chargedUSD: 0, credits: 0, tokens: 0 };
    for (const e of ledger) {
      totals.count += 1;
      totals.realCostUSD += num(e.providerCostUSD ?? e.rawCostUSD);
      totals.estimatedCostUSD += num(e.rawCostUSD);
      totals.chargedUSD += num(e.costUSD);
      totals.credits += num(e.costCredits);
      totals.tokens += num(e.totalTokens);
    }

    const requests = ledger.slice(0, MAX_ROWS).map(e => ({
      timestamp: e.timestamp,
      action: e.action,
      requestText: typeof e.requestText === 'string' ? e.requestText : null,
      modelName: e.modelName,
      promptTokens: num(e.promptTokens),
      completionTokens: num(e.completionTokens),
      totalTokens: num(e.totalTokens),
      // OpenRouter's real charge when it reported one, otherwise our token-based estimate.
      realCostUSD: Number.isFinite(e.providerCostUSD) ? e.providerCostUSD : num(e.rawCostUSD),
      realCostIsExact: Number.isFinite(e.providerCostUSD),
      chargedUSD: num(e.costUSD),
      credits: num(e.costCredits)
    }));

    res.json({ totals, requests });
  } catch (err) {
    console.error('[admin] my-ai-costs failed:', err.message);
    res.status(500).json({ error: 'Failed to load costs' });
  }
});

// ──────────────────────────────────────────────
// Owner-only: aggregate AI cost per account group (promo vs. others)
// GET /api/admin/promo-cost-report
// Numbers only: counts, sums and averages per group. No emails, no request
// text and no per-user rows ever leave the database.
// ──────────────────────────────────────────────
const PAID_SOURCES = ['paddle', 'lemonsqueezy', 'app_store', 'play_store'];

function groupOf(u) {
  if (u.friendPromo) return 'promo';
  if (u.friendInviteRedeemedAt) return 'friendInvite';
  if (PAID_SOURCES.includes(u.proSource)) return 'paid';
  return 'free';
}

router.get('/promo-cost-report', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const notFound = () => res.status(404).json({ error: 'Not found' });
  try {
    const userId = getAuthenticatedUserId(req);
    if (!userId || !mongoose.Types.ObjectId.isValid(String(userId))) return notFound();
    const me = await User.findById(userId).select('email googleId').lean();
    if (!isOwnerAccount(me)) return notFound();

    const rows = await User.aggregate([
      { $project: {
          friendPromo: 1, friendInviteRedeemedAt: 1, proSource: 1, proExpiresAt: 1, friendProEndsAt: 1, createdAt: 1,
          n: { $size: { $ifNull: ['$aiCreditsLedger', []] } },
          real: { $sum: { $map: { input: { $ifNull: ['$aiCreditsLedger', []] }, as: 'e',
            in: { $convert: { input: { $ifNull: ['$$e.providerCostUSD', '$$e.rawCostUSD'] }, to: 'double', onError: 0, onNull: 0 } } } } },
          exactN: { $size: { $filter: { input: { $ifNull: ['$aiCreditsLedger', []] }, as: 'e', cond: { $ne: [{ $type: '$$e.providerCostUSD' }, 'missing'] } } } }
      } }
    ]);

    const now = Date.now();
    const mk = () => ({ accounts: 0, activeAccounts: 0, requests: 0, exactRequests: 0, totalCostUSD: 0, maxAccountCostUSD: 0 });
    const groups = { promo: mk(), friendInvite: mk(), paid: mk(), free: mk() };
    const conv = { promoAccounts: 0, promoMonthEnded: 0, endedAndPaid: 0, stillInFreeMonth: 0, earliestEnd: null };
    for (const u of rows) {
      const g = groups[groupOf(u)];
      g.accounts += 1;
      if (u.n > 0) g.activeAccounts += 1;
      g.requests += u.n;
      g.exactRequests += u.exactN;
      g.totalCostUSD += u.real;
      g.maxAccountCostUSD = Math.max(g.maxAccountCostUSD, u.real);
      if (u.friendPromo) {
        conv.promoAccounts += 1;
        const end = u.friendProEndsAt ? new Date(u.friendProEndsAt).getTime() : null;
        if (end && end > now) conv.stillInFreeMonth += 1;
        else if (end) {
          conv.promoMonthEnded += 1;
          if (PAID_SOURCES.includes(u.proSource) && u.proExpiresAt && new Date(u.proExpiresAt).getTime() > now) conv.endedAndPaid += 1;
        }
        if (end && (!conv.earliestEnd || end < conv.earliestEnd)) conv.earliestEnd = end;
      }
    }
    for (const g of Object.values(groups)) {
      g.avgCostPerAccountUSD = g.accounts ? g.totalCostUSD / g.accounts : 0;
      g.avgCostPerActiveAccountUSD = g.activeAccounts ? g.totalCostUSD / g.activeAccounts : 0;
    }
    conv.earliestEnd = conv.earliestEnd ? new Date(conv.earliestEnd).toISOString() : null;
    res.json({ generatedAt: new Date().toISOString(), groups, conversion: conv });
  } catch (err) {
    console.error('[admin] promo-cost-report failed:', err.message);
    res.status(500).json({ error: 'Failed to build report' });
  }
});

module.exports = router;
