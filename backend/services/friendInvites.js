/**
 * Friend invites: a free Pro month for close friends, then a Paddle discount.
 *
 * The owner (OWNER_EMAILS) makes one personal link per friend on
 * /admin/invites. The friend opens www.calendai.org/?invite=<code>, signs in
 * with Google or Apple, and the app redeems the code:
 *   - 30 days of Pro (proSource 'friend'), and the AI points topped up to the
 *     Pro monthly allowance, like a paid month
 *   - no card, no automatic charge
 * After that, when the friend buys Pro on the website, the checkout carries
 * PADDLE_FRIEND_DISCOUNT_CODE (a Paddle discount, e.g. 50% for 3 months),
 * for FRIEND_DISCOUNT_WINDOW_DAYS after the free month ends.
 *
 * Guards against misuse:
 *   - one link = one friend: the first account that redeems it closes it
 *   - links expire LINK_VALID_DAYS after they are made
 *   - one friend invite per account, ever
 *   - only Google / Apple accounts (the provider checked the email), so
 *     throw-away email sign-ups cannot farm free months
 *   - an account that already pays for Pro is not given a free month
 *
 * Open promotion ("a free month for everyone who signs up"): switched on with
 * FRIEND_PROMO_ACTIVE=true. A brand-new Google/Apple account claims the month
 * without a link (claimPromo). Same free month and friend discount as a link,
 * with extra limits: only accounts created in the last PROMO_NEW_ACCOUNT_DAYS
 * days, at most FRIEND_PROMO_PER_IP_PER_DAY per network per day, at most
 * FRIEND_PROMO_MAX_TOTAL in all. Turn it off by removing/falsing the env var.
 *
 * Env (Render):
 *   PADDLE_FRIEND_DISCOUNT_CODE   optional; the Paddle discount code friends get at checkout
 *   FRIEND_PROMO_ACTIVE           'true' = open promotion on (default off)
 *   FRIEND_PROMO_MAX_TOTAL        total free months the promotion may give (default 200)
 *   FRIEND_PROMO_PER_IP_PER_DAY   claims per network per day (default 3)
 */
const crypto = require('crypto');
const pricing = require('../config/pricing');
const { isProActive } = require('./subscriptions');

const DAY_MS = 24 * 60 * 60 * 1000;
const FREE_DAYS = 30;
const LINK_VALID_DAYS = 30;
const FRIEND_DISCOUNT_WINDOW_DAYS = 60;
const MAX_OPEN_LINKS = 50;

// No 0/O/1/I/L, so a code read aloud or retyped is not mistaken.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

function generateCode() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

/** Upper-cased code, or '' when it cannot be one of ours. */
function normalizeCode(input) {
  const code = String(input || '').trim().toUpperCase();
  return new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`).test(code) ? code : '';
}

/**
 * Why this account cannot take a friend month, or '' when it can.
 * 'sign_in_with_google' | 'already_used_one' | 'already_pro'
 */
function redeemBlockReason(user, now = Date.now()) {
  if (!user) return 'sign_in_with_google';
  if (!user.googleId && !user.appleId) return 'sign_in_with_google';
  if (user.friendInviteRedeemedAt) return 'already_used_one';
  if (isProActive(user, now) && user.proSource !== 'friend') return 'already_pro';
  return '';
}

/** Why this invite cannot be used now, or '' when it can. 'not_found' | 'used' | 'expired' */
function inviteBlockReason(invite, now = Date.now()) {
  if (!invite) return 'not_found';
  if (invite.redeemedBy) return 'used';
  if (!invite.expiresAt || new Date(invite.expiresAt).getTime() <= now) return 'expired';
  return '';
}

/** When the free month ends: 30 days from now, or from the end of a Pro period still running. */
function friendProEnd(user, now = Date.now()) {
  const current = user?.proExpiresAt ? new Date(user.proExpiresAt).getTime() : 0;
  const start = Number.isFinite(current) && current > now ? current : now;
  return new Date(start + FREE_DAYS * DAY_MS);
}

function friendDiscountCode(source = process.env) {
  const code = String(source.PADDLE_FRIEND_DISCOUNT_CODE || '').trim();
  return /^[A-Za-z0-9_-]{1,32}$/.test(code) ? code : '';
}

/**
 * The Paddle discount code for this user's Pro checkout, or ''.
 * Only for friends who have not paid for Pro yet (proSource still 'friend'),
 * until FRIEND_DISCOUNT_WINDOW_DAYS after the free month ends.
 */
function discountCodeFor(user, now = Date.now(), source = process.env) {
  const code = friendDiscountCode(source);
  if (!code || !user?.friendInviteRedeemedAt || user.proSource !== 'friend') return '';
  const ends = user.friendProEndsAt ? new Date(user.friendProEndsAt).getTime() : 0;
  if (!Number.isFinite(ends) || ends <= 0) return '';
  return now < ends + FRIEND_DISCOUNT_WINDOW_DAYS * DAY_MS ? code : '';
}

/**
 * Redeem `code` for `user`. Claims the invite first (atomically, so two
 * accounts cannot both take one link), then gives the month; if the account
 * changed in between and can no longer take it, the invite is released again.
 * @returns {Promise<{ ok: true, proExpiresAt: Date } | { ok: false, reason: string }>}
 */
async function redeemInvite({ FriendInvite, User, userId, code, now = Date.now() }) {
  const normalized = normalizeCode(code);
  if (!normalized) return { ok: false, reason: 'not_found' };

  const user = await User.findById(userId).select('googleId appleId friendInviteRedeemedAt proExpiresAt proSource aiCredits').lean();
  const userReason = redeemBlockReason(user, now);
  if (userReason) return { ok: false, reason: userReason };

  const invite = await FriendInvite.findOne({ code: normalized }).lean();
  const inviteReason = inviteBlockReason(invite, now);
  if (inviteReason) return { ok: false, reason: inviteReason };
  if (String(invite.createdBy) === String(user._id)) return { ok: false, reason: 'own_link' };

  const at = new Date(now);
  const claimed = await FriendInvite.findOneAndUpdate(
    { _id: invite._id, redeemedBy: null, expiresAt: { $gt: at } },
    { $set: { redeemedBy: user._id, redeemedAt: at } },
    { new: true }
  );
  if (!claimed) return { ok: false, reason: 'used' };

  const ends = friendProEnd(user, now);
  const updated = await User.findOneAndUpdate(
    { _id: user._id, friendInviteRedeemedAt: { $exists: false } },
    [{
      $set: {
        isPro: true,
        proExpiresAt: ends,
        proSource: 'friend',
        friendInviteRedeemedAt: at,
        friendProEndsAt: ends,
        aiCredits: { $max: [{ $ifNull: ['$aiCredits', 0] }, pricing.proMonthlyPoints] }
      }
    }],
    { new: true }
  );
  if (!updated) {
    await FriendInvite.updateOne({ _id: invite._id, redeemedBy: user._id }, { $set: { redeemedBy: null, redeemedAt: null } });
    return { ok: false, reason: 'already_used_one' };
  }
  return { ok: true, proExpiresAt: ends };
}

// ── Open promotion ──

const PROMO_NEW_ACCOUNT_DAYS = 3;

function envInt(source, name, fallback) {
  const n = Number(source[name]);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function promoSettings(source = process.env) {
  return {
    active: String(source.FRIEND_PROMO_ACTIVE || '').trim().toLowerCase() === 'true',
    maxTotal: envInt(source, 'FRIEND_PROMO_MAX_TOTAL', 200),
    perIpPerDay: envInt(source, 'FRIEND_PROMO_PER_IP_PER_DAY', 3)
  };
}

/** Why this account cannot claim the open promotion, or ''. Adds 'not_new' to redeemBlockReason's list. */
function promoBlockReason(user, now = Date.now()) {
  const base = redeemBlockReason(user, now);
  if (base) return base;
  const created = user?.createdAt ? new Date(user.createdAt).getTime() : 0;
  if (!Number.isFinite(created) || created <= 0 || now - created > PROMO_NEW_ACCOUNT_DAYS * DAY_MS) return 'not_new';
  return '';
}

function hashIp(ip, secret) {
  return crypto.createHash('sha256').update(`${secret}|${String(ip || '')}`).digest('hex').slice(0, 32);
}

/**
 * Claim the open promotion for a new account.
 * @returns {Promise<{ ok: true, proExpiresAt: Date } | { ok: false, reason: string }>}
 *   reasons: 'promo_off' | 'promo_full' | 'ip_limit' | redeemBlockReason / 'not_new'
 */
async function claimPromo({ User, userId, ipHash, now = Date.now(), source = process.env }) {
  const settings = promoSettings(source);
  if (!settings.active) return { ok: false, reason: 'promo_off' };

  const user = await User.findById(userId).select('googleId appleId createdAt friendInviteRedeemedAt proExpiresAt proSource aiCredits').lean();
  const reason = promoBlockReason(user, now);
  if (reason) return { ok: false, reason };

  const given = await User.countDocuments({ friendPromo: true });
  if (given >= settings.maxTotal) return { ok: false, reason: 'promo_full' };
  if (ipHash) {
    const since = new Date(now - DAY_MS);
    const fromIp = await User.countDocuments({ friendPromoIpHash: ipHash, friendInviteRedeemedAt: { $gt: since } });
    if (fromIp >= settings.perIpPerDay) return { ok: false, reason: 'ip_limit' };
  }

  const at = new Date(now);
  const ends = friendProEnd(user, now);
  const updated = await User.findOneAndUpdate(
    { _id: user._id, friendInviteRedeemedAt: { $exists: false } },
    [{
      $set: {
        isPro: true,
        proExpiresAt: ends,
        proSource: 'friend',
        friendInviteRedeemedAt: at,
        friendProEndsAt: ends,
        friendPromo: true,
        friendPromoIpHash: ipHash || null,
        aiCredits: { $max: [{ $ifNull: ['$aiCredits', 0] }, pricing.proMonthlyPoints] }
      }
    }],
    { new: true }
  );
  if (!updated) return { ok: false, reason: 'already_used_one' };
  return { ok: true, proExpiresAt: ends };
}

module.exports = {
  PROMO_NEW_ACCOUNT_DAYS,
  promoSettings,
  promoBlockReason,
  hashIp,
  claimPromo,
  FREE_DAYS,
  LINK_VALID_DAYS,
  FRIEND_DISCOUNT_WINDOW_DAYS,
  MAX_OPEN_LINKS,
  DAY_MS,
  generateCode,
  normalizeCode,
  redeemBlockReason,
  inviteBlockReason,
  friendProEnd,
  friendDiscountCode,
  discountCodeFor,
  redeemInvite
};
