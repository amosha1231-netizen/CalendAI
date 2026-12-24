const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const JWT_SECRET = require('../config/jwtSecret');
const User = require('../models/User');
const { TERMS_VERSION } = require('../config/legal');
const accountRoutes = require('../routes/accountRoutes');

function start() {
  const app = express();
  app.use(express.json());
  app.use('/api/account', accountRoutes);
  const server = app.listen(0);
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

const auth = (id) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ id: String(id) }, JWT_SECRET)}` });

test('accept-terms: signed-out requests are refused', async () => {
  const { server, base } = start();
  try {
    const res = await fetch(`${base}/api/account/accept-terms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: TERMS_VERSION }) });
    assert.equal(res.status, 401);
  } finally { server.close(); }
});

test('accept-terms: an old version is refused and nothing is saved', async (t) => {
  const update = t.mock.method(User, 'findByIdAndUpdate', () => { throw new Error('must not be reached'); });
  const { server, base } = start();
  try {
    const res = await fetch(`${base}/api/account/accept-terms`, { method: 'POST', headers: auth(new mongoose.Types.ObjectId()), body: JSON.stringify({ version: '2000-01-01' }) });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).currentTermsVersion, TERMS_VERSION);
    assert.equal(update.mock.callCount(), 0);
  } finally { server.close(); }
});

test('accept-terms: the current version is stored with the time', async (t) => {
  let captured = null;
  t.mock.method(User, 'findByIdAndUpdate', (id, u) => { captured = u; return { select: () => ({ lean: async () => ({ _id: id }) }) }; });
  const { server, base } = start();
  try {
    const res = await fetch(`${base}/api/account/accept-terms`, { method: 'POST', headers: auth(new mongoose.Types.ObjectId()), body: JSON.stringify({ version: TERMS_VERSION }) });
    assert.equal(res.status, 200);
    assert.equal(captured.$set.termsVersion, TERMS_VERSION);
    assert.ok(captured.$set.termsAcceptedAt instanceof Date);
  } finally { server.close(); }
});
