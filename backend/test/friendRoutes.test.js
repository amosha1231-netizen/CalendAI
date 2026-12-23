// Friend requests between members of a shared meeting (models stubbed, no database).
const assert = require('node:assert/strict');
const { test, beforeEach, after } = require('node:test');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');

const chain = value => {
  const q = { select: () => q, sort: () => q, limit: () => q, lean: async () => (typeof value === 'function' ? value() : value) };
  return q;
};
const state = {};
const stub = (rel, value) => { require.cache[path.join(__dirname, '..', rel)] = { exports: value, loaded: true, id: rel }; };
const A = '64b000000000000000000001';
const B = '64b000000000000000000002';
const C = '64b000000000000000000003';
const MEETING = '64b0000000000000000000d1';
const FR = '64b0000000000000000000f1';

stub('models/User.js', { find: () => chain([{ _id: A, displayName: 'Dana Levi' }, { _id: B, displayName: 'Yair Cohen' }]) });
stub('models/CommunityMeeting.js', { findOne: () => chain(() => state.meeting) });
stub('models/Friendship.js', {
  find: () => chain(() => state.rows),
  findOne: () => chain(() => state.existing),
  countDocuments: async () => 0,
  create: async doc => { state.created.push(doc); return doc; },
  updateOne: async (...a) => { state.updates.push(a); },
  deleteOne: async (...a) => { state.deleted.push(a); }
});
stub('services/userNotify.js', { notifyUser: async (id, msg) => { state.pushes.push([String(id), msg.title]); return { sent: 1 }; } });

const router = require('../routes/friendRoutes');
const JWT_SECRET = require('../config/jwtSecret');
let server;
async function call(method, url, body, as = A) {
  if (!server) { const app = express(); app.use(express.json()); app.use('/api/friends', router); server = app.listen(0); }
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ id: as }, JWT_SECRET)}` };
  const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
after(() => { if (server) server.close(); });
beforeEach(() => {
  Object.assign(state, { meeting: { _id: MEETING, title: 'מפגש', organizerId: A, members: [{ userId: B }] }, rows: [], existing: null, created: [], updates: [], deleted: [], pushes: [] });
});

test('a request needs a shared meeting and cannot be to yourself', async () => {
  let r = await call('POST', '/api/friends/request', { userId: A, meetingId: MEETING }, A);
  assert.equal(r.body.code, 'self');
  r = await call('POST', '/api/friends/request', { userId: C, meetingId: MEETING }, A); // C is not in the meeting
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'not_shared');
  assert.equal(state.created.length, 0);
});

test('a request is stored once and the other person is told', async () => {
  const r = await call('POST', '/api/friends/request', { userId: B, meetingId: MEETING }, A);
  assert.equal(r.status, 201);
  assert.equal(r.body.status, 'requested');
  assert.equal(String(state.created[0].recipientId), B);
  assert.equal(state.pushes[0][0], B);
  state.existing = { _id: FR, status: 'pending', requesterId: A, recipientId: B };
  assert.equal((await call('POST', '/api/friends/request', { userId: B, meetingId: MEETING }, A)).body.status, 'requested');
  assert.equal(state.created.length, 1);
});

test('asking back someone who already asked you makes you friends', async () => {
  state.existing = { _id: FR, status: 'pending', requesterId: B, recipientId: A };
  const r = await call('POST', '/api/friends/request', { userId: B, meetingId: MEETING }, A);
  assert.equal(r.body.status, 'friends');
  assert.equal(state.updates[0][1].$set.status, 'accepted');
});

test('only the person asked can accept; either side can remove', async () => {
  state.existing = { _id: FR, status: 'pending', requesterId: A, recipientId: B, pair: `${A}:${B}` };
  // findOne is shared by the stub, so the same row answers the lookup by id
  let r = await call('POST', `/api/friends/${FR}/accept`, null, A);
  assert.equal(r.status, 403);
  r = await call('POST', `/api/friends/${FR}/accept`, null, B);
  assert.equal(r.status, 200);
  assert.equal(state.updates[0][1].$set.status, 'accepted');
  assert.equal(state.pushes.at(-1)[0], A);
  r = await call('DELETE', `/api/friends/${FR}`, null, A);
  assert.equal(r.status, 200);
  assert.equal(state.deleted.length, 1);
  r = await call('DELETE', `/api/friends/${FR}`, null, C);
  assert.equal(r.status, 404);
});

test('the list splits friends, incoming and outgoing', async () => {
  state.rows = [
    { _id: 'f1', status: 'accepted', requesterId: A, recipientId: B },
    { _id: 'f2', status: 'pending', requesterId: B, recipientId: A },
    { _id: 'f3', status: 'pending', requesterId: A, recipientId: C }
  ];
  const r = await call('GET', '/api/friends', null, A);
  assert.equal(r.body.friends.length, 1);
  assert.equal(r.body.incoming.length, 1);
  assert.equal(r.body.outgoing.length, 1);
  assert.equal(r.body.friends[0].name, 'Yair C.');
});
