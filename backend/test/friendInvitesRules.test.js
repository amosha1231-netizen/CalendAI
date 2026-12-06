const assert = require('node:assert/strict');
const { test } = require('node:test');

const friendInvites = require('../services/friendInvites');

const DAY = 24 * 60 * 60 * 1000;

// ── Pure rules ──

test('codes are 8 unambiguous characters and normalize case', () => {
  const code = friendInvites.generateCode();
  assert.match(code, /^[A-HJKMNP-Z2-9]{8}$/);
  assert.equal(friendInvites.normalizeCode(code.toLowerCase()), code);
  assert.equal(friendInvites.normalizeCode('ABC'), '');
  assert.equal(friendInvites.normalizeCode('ABCDEFG0'), ''); // 0 is not in the alphabet
});

test('only Google/Apple accounts that never used an invite and do not pay can redeem', () => {
  const now = Date.now();
  assert.equal(friendInvites.redeemBlockReason({ email: 'a@b.c' }, now), 'sign_in_with_google');
  assert.equal(friendInvites.redeemBlockReason({ googleId: 'g' }, now), '');
  assert.equal(friendInvites.redeemBlockReason({ appleId: 'a' }, now), '');
  assert.equal(friendInvites.redeemBlockReason({ googleId: 'g', friendInviteRedeemedAt: new Date() }, now), 'already_used_one');
  assert.equal(friendInvites.redeemBlockReason({ googleId: 'g', proSource: 'paddle', proExpiresAt: new Date(now + DAY) }, now), 'already_pro');
  // a lapsed paid subscription may take a friend month
  assert.equal(friendInvites.redeemBlockReason({ googleId: 'g', proSource: 'paddle', proExpiresAt: new Date(now - DAY) }, now), '');
});

test('friend discount: only friends who have not paid yet, until 60 days after the free month', () => {
  const now = Date.now();
  const env = { PADDLE_FRIEND_DISCOUNT_CODE: 'FRIENDS50' };
  const friend = { proSource: 'friend', friendInviteRedeemedAt: new Date(now - 10 * DAY), friendProEndsAt: new Date(now + 20 * DAY) };
  assert.equal(friendInvites.discountCodeFor(friend, now, env), 'FRIENDS50');
  assert.equal(friendInvites.discountCodeFor(friend, now, {}), '');
  assert.equal(friendInvites.discountCodeFor({ ...friend, proSource: 'paddle' }, now, env), '');
  assert.equal(friendInvites.discountCodeFor({ ...friend, friendProEndsAt: new Date(now - 61 * DAY) }, now, env), '');
  assert.equal(friendInvites.discountCodeFor({ proSource: 'paddle' }, now, env), '');
  assert.equal(friendInvites.discountCodeFor(friend, now, { PADDLE_FRIEND_DISCOUNT_CODE: 'bad code!' }), '');
});

// ── redeemInvite with in-memory stand-ins for the two models ──
// (The route tests in friendInvites.test.js use a real MongoDB.)

function fakeModels({ users, invites }) {
  const q = value => ({ select: () => ({ lean: async () => value && { ...value } }), lean: async () => value && { ...value } });
  const User = {
    findById: id => q(users.find(u => u._id === id)),
    findOneAndUpdate: async (filter, pipeline) => {
      const u = users.find(x => x._id === filter._id && !x.friendInviteRedeemedAt);
      if (!u) return null;
      const set = pipeline[0].$set;
      Object.assign(u, { ...set, aiCredits: Math.max(u.aiCredits || 0, set.aiCredits.$max[1]) });
      return u;
    }
  };
  const FriendInvite = {
    findOne: ({ code }) => q(invites.find(i => i.code === code)),
    findOneAndUpdate: async (filter, update) => {
      const i = invites.find(x => x._id === filter._id && x.redeemedBy === null && x.expiresAt > filter.expiresAt.$gt);
      if (!i) return null;
      Object.assign(i, update.$set);
      return i;
    },
    updateOne: async (filter, update) => {
      const i = invites.find(x => x._id === filter._id && x.redeemedBy === filter.redeemedBy);
      if (i) Object.assign(i, update.$set);
    }
  };
  return { User, FriendInvite };
}

test('redeemInvite gives 30 days and Pro points, then closes the link', async () => {
  const now = Date.now();
  const users = [{ _id: 'owner', googleId: 'g0' }, { _id: 'friend', googleId: 'g1', aiCredits: 300 }, { _id: 'other', appleId: 'a2' }];
  const invites = [{ _id: 'i1', code: 'ABCDEFGH', createdBy: 'owner', redeemedBy: null, expiresAt: new Date(now + DAY) }];
  const models = fakeModels({ users, invites });

  const ok = await friendInvites.redeemInvite({ ...models, userId: 'friend', code: 'abcdefgh', now });
  assert.equal(ok.ok, true);
  assert.equal(ok.proExpiresAt.getTime(), now + 30 * DAY);
  assert.equal(users[1].proSource, 'friend');
  assert.equal(users[1].aiCredits, 3000);
  assert.equal(invites[0].redeemedBy, 'friend');

  assert.deepEqual(await friendInvites.redeemInvite({ ...models, userId: 'other', code: 'ABCDEFGH', now }), { ok: false, reason: 'used' });
  assert.deepEqual(await friendInvites.redeemInvite({ ...models, userId: 'friend', code: 'ABCDEFGH', now }), { ok: false, reason: 'already_used_one' });
});

test('redeemInvite refuses the owner, expired links, and releases the link if the account changed meanwhile', async () => {
  const now = Date.now();
  const users = [{ _id: 'owner', googleId: 'g0' }, { _id: 'friend', googleId: 'g1' }];
  const invites = [
    { _id: 'i1', code: 'ABCDEFGH', createdBy: 'owner', redeemedBy: null, expiresAt: new Date(now + DAY) },
    { _id: 'i2', code: 'HGFEDCBA', createdBy: 'owner', redeemedBy: null, expiresAt: new Date(now - 1) }
  ];
  const models = fakeModels({ users, invites });
  assert.equal((await friendInvites.redeemInvite({ ...models, userId: 'owner', code: 'ABCDEFGH', now })).reason, 'own_link');
  assert.equal((await friendInvites.redeemInvite({ ...models, userId: 'friend', code: 'HGFEDCBA', now })).reason, 'expired');

  // The account redeems another invite between our checks: the claimed link goes back.
  const racing = { ...models, User: { ...models.User, findOneAndUpdate: async () => null } };
  assert.equal((await friendInvites.redeemInvite({ ...racing, userId: 'friend', code: 'ABCDEFGH', now })).reason, 'already_used_one');
  assert.equal(invites[0].redeemedBy, null);
});

test('a friend month added to a Pro period that is still running starts when it ends', () => {
  const now = Date.now();
  const end = friendInvites.friendProEnd({ proExpiresAt: new Date(now + 5 * DAY) }, now);
  assert.equal(end.getTime(), now + 35 * DAY);
});
