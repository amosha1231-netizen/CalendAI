// Route-level checks with the models stubbed (no database needed).
const assert = require('node:assert/strict');
const { test, beforeEach, after } = require('node:test');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');

const chain = value => {
  const q = { select: () => q, lean: async () => value, sort: () => q, limit: () => q };
  return q;
};
const state = {};
const stub = (rel, value) => { require.cache[path.join(__dirname, '..', rel)] = { exports: value, loaded: true, id: rel }; };

const USER = '64b000000000000000000001';
const GOAL = '64b0000000000000000000aa';

stub('models/User.js', {
  findById: () => chain(state.user),
  updateOne: async (...a) => { state.userUpdates.push(a); }
});
stub('models/Goal.js', { findById: () => chain(state.goal) });
stub('models/TaskCheckin.js', { find: () => chain([]) });
stub('models/ChallengePost.js', {
  countDocuments: async () => state.recent,
  create: async doc => { state.created.push(doc); return { toObject: () => ({ _id: 'p1', likes: [], reports: [], ...doc }) }; }
});
const router = require('../routes/communityRoutes');
const JWT_SECRET = require('../config/jwtSecret');

let server;
async function call(method, url, body) {
  if (!server) {
    const app = express();
    app.use(express.json());
    app.use('/api/community', router);
    server = app.listen(0);
  }
  const token = jwt.sign({ id: USER }, JWT_SECRET);
  const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body)
  });
  return { status: res.status, body: await res.json() };
}

after(() => { if (server) server.close(); });

beforeEach(() => {
  Object.assign(state, {
    user: { _id: USER, email: 'a@b.c', displayName: 'Dana Levi', communityMuted: [] },
    goal: { _id: GOAL, kind: 'challenge', participants: [{ userId: USER }] },
    recent: 0, created: [], userUpdates: []
  });
});

test('first post needs the community rules, then saves with a public name only', async () => {
  let r = await call('POST', `/api/community/${GOAL}/posts`, { text: 'יום 3 ✓' });
  assert.equal(r.status, 428);
  assert.equal(r.body.code, 'rules');
  r = await call('POST', `/api/community/${GOAL}/posts`, { text: 'יום 3 ✓', acceptRules: true });
  assert.equal(r.status, 201);
  assert.equal(r.body.post.author, 'Dana L.');
  assert.equal(r.body.post.mine, true);
  assert.equal(state.userUpdates.length, 1);
  assert.equal(state.created[0].status, 'approved');
});

test('only participants can post, and bad text is refused', async () => {
  state.user.communityRulesAcceptedAt = new Date();
  state.goal.participants = [];
  let r = await call('POST', `/api/community/${GOAL}/posts`, { text: 'hi' });
  assert.equal(r.status, 403);
  state.goal.participants = [{ userId: USER }];
  r = await call('POST', `/api/community/${GOAL}/posts`, { text: 'call me 0501234567' });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'contact');
  state.recent = 20;
  r = await call('POST', `/api/community/${GOAL}/posts`, { text: 'hi' });
  assert.equal(r.status, 429);
});

test('the review queue is for the owner only', async () => {
  const r = await call('GET', '/api/community/admin/queue');
  assert.equal(r.status, 403);
});
