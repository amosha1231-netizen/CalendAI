const assert = require('node:assert/strict');
const { test, before, after, beforeEach } = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

const JWT_SECRET = require('../config/jwtSecret');
const User = require('../models/User');
const FriendInvite = require('../models/FriendInvite');
const routes = require('../routes/friendInviteRoutes');

const DAY = 24 * 60 * 60 * 1000;

// ── Routes with a real database ──

let replSet;
let server;
let baseUrl;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replSet.getUri());
  await FriendInvite.init();
  const app = express();
  app.set('frontendUrl', 'https://www.calendai.org');
  app.use(express.json());
  app.use('/api/friend-invites', routes);
  await new Promise(resolve => { server = app.listen(0, resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  process.env.OWNER_EMAILS = 'owner@example.com';
  await User.deleteMany({});
  await FriendInvite.deleteMany({});
});

const tokenFor = user => jwt.sign({ id: String(user._id) }, JWT_SECRET);
const call = (method, path, token, body) => fetch(`${baseUrl}/api/friend-invites${path}`, {
  method,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body ? JSON.stringify(body) : undefined
});

async function makeOwner() {
  return User.create({ email: 'owner@example.com', googleId: 'g-owner', displayName: 'Amos Owner', aiCredits: 300 });
}

test('only the owner can make and list links', async () => {
  const owner = await makeOwner();
  const other = await User.create({ email: 'x@example.com', googleId: 'g-x' });

  assert.equal((await call('POST', '/', tokenFor(other), { label: 'x' })).status, 404);
  assert.equal((await call('GET', '/', tokenFor(other))).status, 404);
  assert.equal((await call('GET', '/', null)).status, 404);

  const res = await call('POST', '/', tokenFor(owner), { label: 'גל' });
  assert.equal(res.status, 201);
  const made = await res.json();
  assert.equal(made.url, `https://www.calendai.org/?invite=${made.code}`);
  assert.equal(made.label, 'גל');

  const list = await (await call('GET', '/', tokenFor(owner))).json();
  assert.equal(list.invites.length, 1);
  assert.equal(list.invites[0].status, 'open');

  const check = await (await call('GET', `/check/${made.code.toLowerCase()}`)).json();
  assert.deepEqual(check, { valid: true, freeDays: 30, inviterName: 'Amos' });
});

test('a friend redeems once: 30 days Pro, Pro points, link closed', async () => {
  const owner = await makeOwner();
  const { code } = await (await call('POST', '/', tokenFor(owner), { label: 'Liat' })).json();
  const friend = await User.create({ email: 'f@example.com', googleId: 'g-f', displayName: 'Liat Friend', aiCredits: 300 });

  const before = Date.now();
  const res = await call('POST', '/redeem', tokenFor(friend), { code });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);

  const saved = await User.findById(friend._id).lean();
  assert.equal(saved.proSource, 'friend');
  assert.equal(saved.isPro, true);
  assert.equal(saved.aiCredits, 3000);
  const days = (saved.proExpiresAt.getTime() - before) / DAY;
  assert.ok(days > 29.9 && days < 30.1, `expected ~30 days, got ${days}`);
  assert.equal(saved.friendProEndsAt.getTime(), saved.proExpiresAt.getTime());

  // the same friend cannot redeem again, and the link is used
  const again = await (await call('POST', '/redeem', tokenFor(friend), { code })).json();
  assert.equal(again.reason, 'already_used_one');
  const second = await User.create({ email: 's@example.com', googleId: 'g-s' });
  const taken = await (await call('POST', '/redeem', tokenFor(second), { code })).json();
  assert.equal(taken.reason, 'used');
  assert.equal((await (await call('GET', `/check/${code}`)).json()).valid, false);

  const list = await (await call('GET', '/', tokenFor(owner))).json();
  assert.equal(list.invites[0].status, 'used');
  assert.equal(list.invites[0].redeemedByName, 'Liat');
});

test('email-only accounts, expired links, the owner himself and bad codes are refused', async () => {
  const owner = await makeOwner();
  const { code } = await (await call('POST', '/', tokenFor(owner), {})).json();

  const emailOnly = await User.create({ email: 'e@example.com', password: 'x'.repeat(20) });
  assert.equal((await (await call('POST', '/redeem', tokenFor(emailOnly), { code })).json()).reason, 'sign_in_with_google');

  assert.equal((await (await call('POST', '/redeem', tokenFor(owner), { code })).json()).reason, 'own_link');

  const friend = await User.create({ email: 'f@example.com', googleId: 'g-f' });
  assert.equal((await (await call('POST', '/redeem', tokenFor(friend), { code: 'nope' })).json()).reason, 'not_found');

  await FriendInvite.updateOne({ code }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await (await call('POST', '/redeem', tokenFor(friend), { code })).json()).reason, 'expired');

  assert.equal((await call('POST', '/redeem', null, { code })).status, 401);
});

test('two accounts racing for one link: exactly one gets it', async () => {
  const owner = await makeOwner();
  const { code } = await (await call('POST', '/', tokenFor(owner), {})).json();
  const a = await User.create({ email: 'a@example.com', googleId: 'g-a' });
  const b = await User.create({ email: 'b@example.com', googleId: 'g-b' });
  const results = await Promise.all([a, b].map(u => call('POST', '/redeem', tokenFor(u), { code }).then(r => r.json())));
  assert.equal(results.filter(r => r.ok).length, 1);
  assert.equal(await User.countDocuments({ proSource: 'friend' }), 1);
});
