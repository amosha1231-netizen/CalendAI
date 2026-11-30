// ──────────────────────────────────────────────
// Characterization tests for mutualRoutes.js' HTTP-level request validation
// on POST /api/mutual/sessions and POST /api/mutual/sessions/:id/confirm.
//
// mutualBooking.test.js already covers the DB-backed atomic-claim invariants
// (via MongoMemoryReplSet) and cancelMutualSession's rollback race.
// rateLimiting.test.js covers the abuse limiters. Neither exercises the
// routes' own input validation and authorization branches over HTTP — this
// file does, following providerSearch.test.js/rateLimiting.test.js' pattern
// of mocking the Mongoose model statics instead of needing a live DB.
//
// Run with: npm test  (from backend/)
// ──────────────────────────────────────────────
const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { google } = require('googleapis');

const JWT_SECRET = require('../config/jwtSecret');
const User = require('../models/User');
const MutualBooking = require('../models/MutualBooking');
const mutualAvailability = require('../services/mutualAvailability');
const googleCalendarService = require('../services/googleCalendar');
const mutualRoutesPath = require.resolve('../routes/mutualRoutes');

// mutualAbuseLimiter (POST /sessions) and the module-level JWT/session auth
// helper are shared per require — re-requiring fresh per test matches the
// isolation trick rateLimiting.test.js/providerSearch.test.js already use,
// so no test here can be flipped to 429 by an earlier test's requests.
function freshMutualRoutes() {
  delete require.cache[mutualRoutesPath];
  return require(mutualRoutesPath);
}

function startApp(router, { getUserSchedule, saveSchedulesNow } = {}) {
  const app = express();
  app.use(express.json());
  if (getUserSchedule) app.set('getUserSchedule', getUserSchedule);
  if (saveSchedulesNow) app.set('saveSchedulesNow', saveSchedulesNow);
  app.use('/api/mutual', router);
  const server = app.listen(0);
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

function tokenFor(id) {
  return jwt.sign({ id: String(id) }, JWT_SECRET);
}

function authed(id) {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenFor(id)}` };
}

// ── POST /api/mutual/sessions ──
test('POST /sessions: a missing inviteeEmail is rejected before any DB lookup', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', () => { throw new Error('must not be reached'); });

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions`, {
      method: 'POST', headers: authed(hostId), body: JSON.stringify({ duration: 30 })
    });
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.match(data.error, /inviteeEmail is required/);
  } finally {
    server.close();
  }
});

test('POST /sessions: a duration outside 1..1440 is rejected before any DB lookup', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', () => { throw new Error('must not be reached'); });

  const { server, base } = startApp(freshMutualRoutes());
  try {
    for (const duration of [0, 1441, 'abc']) {
      const res = await fetch(`${base}/api/mutual/sessions`, {
        method: 'POST', headers: authed(hostId), body: JSON.stringify({ inviteeEmail: 'x@test.com', duration })
      });
      assert.equal(res.status, 400, `duration ${JSON.stringify(duration)} must be rejected`);
    }
  } finally {
    server.close();
  }
});

test('POST /sessions: a host without Google Calendar connected is refused before an invitee lookup', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', async () => ({ _id: hostId, googleAccessToken: null }));
  t.mock.method(User, 'findOne', () => { throw new Error('must not reach invitee lookup'); });

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions`, {
      method: 'POST', headers: authed(hostId), body: JSON.stringify({ inviteeEmail: 'x@test.com', duration: 30 })
    });
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.match(data.error, /Connect your Google Calendar/);
  } finally {
    server.close();
  }
});

test('POST /sessions: inviting yourself is rejected', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const email = 'self@test.com';
  t.mock.method(User, 'findById', async () => ({ _id: hostId, email, googleAccessToken: 'tok' }));
  t.mock.method(User, 'findOne', async () => ({ _id: hostId, email, googleAccessToken: 'tok' }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions`, {
      method: 'POST', headers: authed(hostId), body: JSON.stringify({ inviteeEmail: email, duration: 30 })
    });
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.match(data.error, /cannot schedule a mutual meeting with yourself/);
  } finally {
    server.close();
  }
});

test('POST /sessions: an invitee with no Google Calendar connected is refused', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', async () => ({ _id: hostId, email: 'host@test.com', googleAccessToken: 'tok' }));
  t.mock.method(User, 'findOne', async () => ({ _id: inviteeId, email: 'invitee@test.com', googleAccessToken: null }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions`, {
      method: 'POST', headers: authed(hostId), body: JSON.stringify({ inviteeEmail: 'invitee@test.com', duration: 30 })
    });
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.match(data.error, /has not connected Google Calendar/);
  } finally {
    server.close();
  }
});

test("POST /sessions: the host's own selected locationId is forwarded to the created session; omitted falls back to the default", async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', async () => ({ _id: hostId, email: 'host@test.com', googleAccessToken: 'tok' }));
  t.mock.method(User, 'findOne', async () => ({ _id: inviteeId, email: 'invitee@test.com', googleAccessToken: 'tok' }));
  const createCalls = [];
  t.mock.method(MutualBooking, 'create', async (doc) => { createCalls.push(doc); return doc; });

  const { server, base } = startApp(freshMutualRoutes());
  try {
    // The client (MutualScheduler.jsx) sends the host's own selectedLocation
    // preference as `locationId` — without that wiring, every mutual session
    // would silently use the 'jerusalem' default regardless of where either
    // party actually is, misjudging "today"/Shabbat cutoffs for both.
    const res1 = await fetch(`${base}/api/mutual/sessions`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ inviteeEmail: 'invitee@test.com', duration: 30, locationId: 'newyork' })
    });
    assert.equal(res1.status, 200);
    assert.equal(createCalls[0].locationId, 'newyork');

    const res2 = await fetch(`${base}/api/mutual/sessions`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ inviteeEmail: 'invitee@test.com', duration: 30 })
    });
    assert.equal(res2.status, 200);
    assert.equal(createCalls[1].locationId, 'jerusalem', 'an omitted locationId must still fall back to the default');
  } finally {
    server.close();
  }
});

test('POST /sessions: a non-string locationId (object or array body value) falls back to the default instead of reaching MutualBooking.create as a non-string', async (t) => {
  // MutualBooking.locationId is a Mongoose String-typed field — handing it an
  // object or array (e.g. a JSON body with `"locationId": {"$ne": null}`, or
  // Express's own bracket-notation query parsing on a different route) throws
  // a CastError/ValidationError inside MutualBooking.create() in real usage.
  // This test mocks create() (same as the test above), so it can't observe
  // that throw directly — instead it asserts the route's own typeof guard
  // converts the value to a safe string *before* create() is ever called,
  // which is what actually prevents the throw in production. Same bug class
  // already fixed for `category`/`q` in providerRoutes.js.
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', async () => ({ _id: hostId, email: 'host@test.com', googleAccessToken: 'tok' }));
  t.mock.method(User, 'findOne', async () => ({ _id: inviteeId, email: 'invitee@test.com', googleAccessToken: 'tok' }));
  const createCalls = [];
  t.mock.method(MutualBooking, 'create', async (doc) => { createCalls.push(doc); return doc; });

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res1 = await fetch(`${base}/api/mutual/sessions`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ inviteeEmail: 'invitee@test.com', duration: 30, locationId: { $ne: null } })
    });
    assert.equal(res1.status, 200);
    assert.equal(typeof createCalls[0].locationId, 'string');
    assert.equal(createCalls[0].locationId, 'jerusalem');

    const res2 = await fetch(`${base}/api/mutual/sessions`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ inviteeEmail: 'invitee@test.com', duration: 30, locationId: ['newyork'] })
    });
    assert.equal(res2.status, 200);
    assert.equal(typeof createCalls[1].locationId, 'string');
    assert.equal(createCalls[1].locationId, 'jerusalem');
  } finally {
    server.close();
  }
});

// ── POST /api/mutual/sessions/:id/confirm ──
test('POST /sessions/:id/confirm: an invalid date is rejected before any DB lookup', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(MutualBooking, 'findOne', () => { throw new Error('must not be reached'); });

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(userId),
      body: JSON.stringify({ date: '2026-02-30', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.match(data.error, /valid ISO date/);
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/confirm: endTime at or before startTime is rejected before any DB lookup', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(MutualBooking, 'findOne', () => { throw new Error('must not be reached'); });

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(userId),
      body: JSON.stringify({ date: '2026-12-01', startTime: '10:30 AM', endTime: '10:00 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.match(data.error, /Invalid time range/);
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/confirm: a non-existent session is a 404', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(MutualBooking, 'findOne', async () => null);

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_missing/confirm`, {
      method: 'POST', headers: authed(userId),
      body: JSON.stringify({ date: '2026-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 404);
    assert.match(data.error, /Session not found/);
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/confirm: a user who is neither host nor invitee is refused with 403', async (t) => {
  const outsiderId = new mongoose.Types.ObjectId();
  const existing = {
    sessionId: 'mut_x', duration: 30, locationId: 'jerusalem',
    hostId: new mongoose.Types.ObjectId(), inviteeId: new mongoose.Types.ObjectId()
  };
  t.mock.method(MutualBooking, 'findOne', async () => existing);

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(outsiderId),
      body: JSON.stringify({ date: '2026-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 403);
    assert.match(data.error, /Not authorized/);
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/confirm: a window whose length does not match the session duration is rejected', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const existing = {
    sessionId: 'mut_x', duration: 30, locationId: 'jerusalem',
    hostId, inviteeId: new mongoose.Types.ObjectId()
  };
  t.mock.method(MutualBooking, 'findOne', async () => existing);

  const { server, base } = startApp(freshMutualRoutes());
  try {
    // 60-minute window against a 30-minute session.
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2026-12-01', startTime: '10:00 AM', endTime: '11:00 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.match(data.error, /exactly 30 minutes long/);
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/confirm: already-claimed (active -> processing lost the race) surfaces as 409, not a 500', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const existing = {
    sessionId: 'mut_x', duration: 30, locationId: 'jerusalem',
    hostId, inviteeId: new mongoose.Types.ObjectId()
  };
  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async () => null); // another request claimed it first

  const { server, base } = startApp(freshMutualRoutes());
  try {
    // Use a far-future date so the "past date" check never fires first.
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 409);
    assert.match(data.error, /already been claimed or cancelled/);
  } finally {
    server.close();
  }
});

// No other test file drives POST /sessions/:id/confirm all the way through to
// a 200 — mutualBooking.test.js only exercises the atomic claim/cancel races
// directly against MutualBooking, never the full route (which also calls
// isSlotMutuallyFree, inserts two Google Calendar events, and pushes both
// users' local schedules). createOAuth2ClientWithRefresh and isSlotMutuallyFree
// are destructured by mutualRoutes.js at require time, so they're mocked on
// their source modules *before* freshMutualRoutes() forces a re-require (the
// same ordering mutualRoutes.js' own destructuring of mutualAvailability
// relies on elsewhere in this file); google.calendar is mutated on the shared
// googleapis singleton instead, which needs no re-require since mutualRoutes.js
// holds a reference to that same object, not a copy of the function.
test('POST /sessions/:id/confirm: a fully successful confirmation inserts both calendar events, pushes both schedules, and completes the session', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_x', duration: 30, locationId: 'jerusalem', hostId, inviteeId, subject: 'Sync' };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter, update) => {
    if (filter.status === 'active') return claimedSession;
    if (filter.status === 'processing') {
      return { ...claimedSession, status: 'completed', hostEventId: update.$set.hostEventId, inviteeEventId: update.$set.inviteeEventId, confirmedAt: update.$set.confirmedAt, lockedSlot: update.$set.lockedSlot };
    }
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });

  const hostUser = { _id: hostId, email: 'host@test.com', displayName: 'Host', googleAccessToken: 'tok-host', scheduleRevision: 0 };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', displayName: 'Invitee', googleAccessToken: 'tok-invitee', scheduleRevision: 0 };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  const updateOneMock = t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));

  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => ({ free: true, timeZone: 'Asia/Jerusalem' }));
  t.mock.method(googleCalendarService, 'createOAuth2ClientWithRefresh', async () => ({}));

  const insertedEventIds = [];
  t.mock.method(google, 'calendar', () => ({
    events: {
      insert: async () => {
        const id = `evt-${insertedEventIds.length + 1}`;
        insertedEventIds.push(id);
        return { data: { id } };
      }
    }
  }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.session.status, 'completed');
    assert.equal(insertedEventIds.length, 2, 'both the host and invitee calendar events must be inserted');
    assert.equal(updateOneMock.mock.callCount(), 2, 'both the host and invitee schedules must be pushed');
  } finally {
    server.close();
  }
});

// User.displayName (models/User.js) is a plain, uncapped String — the only
// non-OAuth write path (POST /api/auth/register) never length-validates the
// submitted name. Without safeDisplayName() truncating it at the point this
// feature consumes it, a user with a huge stored displayName would make
// Google's events.insert reject the oversized summary/description on every
// single mutual-meeting confirm involving them, with no way to retry out of
// it (see the comment above safeDisplayName's definition).
test('POST /sessions/:id/confirm: an oversized displayName is truncated before being sent to Google Calendar, not forwarded verbatim', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_long', duration: 30, locationId: 'jerusalem', hostId, inviteeId, subject: 'Sync' };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter, update) => {
    if (filter.status === 'active') return claimedSession;
    if (filter.status === 'processing') {
      return { ...claimedSession, status: 'completed', hostEventId: update.$set.hostEventId, inviteeEventId: update.$set.inviteeEventId, confirmedAt: update.$set.confirmedAt, lockedSlot: update.$set.lockedSlot };
    }
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });

  const hugeDisplayName = 'A'.repeat(20000);
  const hostUser = { _id: hostId, email: 'host@test.com', displayName: hugeDisplayName, googleAccessToken: 'tok-host', scheduleRevision: 0 };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', displayName: 'Invitee', googleAccessToken: 'tok-invitee', scheduleRevision: 0 };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));

  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => ({ free: true, timeZone: 'Asia/Jerusalem' }));
  t.mock.method(googleCalendarService, 'createOAuth2ClientWithRefresh', async () => ({}));

  const insertedBodies = [];
  t.mock.method(google, 'calendar', () => ({
    events: {
      insert: async ({ requestBody }) => {
        insertedBodies.push(requestBody);
        return { data: { id: `evt-${insertedBodies.length}` } };
      }
    }
  }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_long/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 200, `confirm must still succeed: ${JSON.stringify(data)}`);
    assert.equal(insertedBodies.length, 2, 'both calendar events must still be inserted');
    for (const body of insertedBodies) {
      assert.ok(body.summary.length < 300, `event title must stay short even when a party's stored displayName is huge: got ${body.summary.length} chars`);
      assert.ok(body.description.length < 200, `event description must stay short even when a party's stored displayName is huge: got ${body.description.length} chars`);
    }
  } finally {
    server.close();
  }
});

// providerRoutes.js' POST /:id/book and the legacy /api/booking/:id/confirm
// both mirror their MongoDB schedule push into server.js' in-memory
// getUserSchedule() cache (so a route that reads it without first reloading
// from Mongo, e.g. GET /api/schedule/expanded, doesn't serve stale data) —
// confirm must do the same for BOTH the host and the invitee, not just one.
test('POST /sessions/:id/confirm: a fully successful confirmation also syncs both the host\'s and invitee\'s in-memory schedule cache', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_cache', duration: 30, locationId: 'jerusalem', hostId, inviteeId, subject: 'Sync' };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter, update) => {
    if (filter.status === 'active') return claimedSession;
    if (filter.status === 'processing') {
      return { ...claimedSession, status: 'completed', hostEventId: update.$set.hostEventId, inviteeEventId: update.$set.inviteeEventId, confirmedAt: update.$set.confirmedAt, lockedSlot: update.$set.lockedSlot };
    }
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });

  const hostUser = { _id: hostId, email: 'host@test.com', displayName: 'Host', googleAccessToken: 'tok-host', scheduleRevision: 0 };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', displayName: 'Invitee', googleAccessToken: 'tok-invitee', scheduleRevision: 0 };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => ({ free: true, timeZone: 'Asia/Jerusalem' }));
  t.mock.method(googleCalendarService, 'createOAuth2ClientWithRefresh', async () => ({}));
  t.mock.method(google, 'calendar', () => ({ events: { insert: async () => ({ data: { id: 'evt-cache' } }) } }));

  // Seeded with an unrelated pre-existing event (not left all-empty) so this
  // represents an already-warm cache, the realistic case — syncPushedEventIntoCache
  // (services/scheduleCache.js) treats an all-empty cache as cold and reloads
  // it from Mongo instead of pushing onto it directly, which this test's
  // User.findById mock (a plain resolved value, not a chainable
  // .select().lean() query) doesn't support; a warm cache skips that reload
  // and takes the cheap incremental-push path exercised below instead.
  const cacheByUser = {
    [String(hostId)]: { Sunday: [{ title: 'Unrelated pre-existing event' }], Tuesday: [] },
    [String(inviteeId)]: { Sunday: [{ title: 'Unrelated pre-existing event' }], Tuesday: [] }
  };
  const getUserSchedule = (id) => cacheByUser[String(id)];
  let saveCalls = 0;
  const saveSchedulesNow = () => { saveCalls++; };

  const { server, base } = startApp(freshMutualRoutes(), { getUserSchedule, saveSchedulesNow });
  try {
    // 2099-12-01 is a Tuesday — the shared dayOfWeek pushToSchedule computes
    // from the ISO date, matching the cache entries seeded above.
    const res = await fetch(`${base}/api/mutual/sessions/mut_cache/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(cacheByUser[String(hostId)].Tuesday.length, 1, 'the host\'s cached Tuesday bucket must get the new event');
    assert.equal(cacheByUser[String(inviteeId)].Tuesday.length, 1, 'the invitee\'s cached Tuesday bucket must get the new event');
    assert.equal(cacheByUser[String(hostId)].Sunday.length, 1, 'the unrelated pre-existing cached event must survive the sync');
    assert.equal(cacheByUser[String(inviteeId)].Sunday.length, 1, 'the unrelated pre-existing cached event must survive the sync');
    assert.ok(cacheByUser[String(hostId)].Tuesday[0].title.includes('Invitee'), 'the host sees the invitee\'s name in the event title');
    assert.ok(cacheByUser[String(inviteeId)].Tuesday[0].title.includes('Host'), 'the invitee sees the host\'s name in the event title');
    assert.ok(saveCalls >= 1, 'saveSchedulesNow must be called after syncing the cache');
  } finally {
    server.close();
  }
});

// Regression test: the cache-sync step above runs AFTER the MutualBooking
// document is already committed to 'completed' with real Google Calendar
// events inserted and both schedules persisted to MongoDB. It used to run
// unwrapped, so a throw from it (e.g. the auto-vivifying getUserSchedule()
// cache accessor itself throwing on a cold entry) fell into this route's
// own outer catch — which assumes a still-'processing' claim and responds
// by deleting the real calendar events/schedule mirrors via
// rollbackCompletedSession, even though the confirmation had already fully
// succeeded. The session's own status-reset-to-'active' can't even undo
// that: its filter only matches status:'processing', which no longer
// matches a document already sitting at 'completed'. See the try/catch
// this test guards in mutualRoutes.js.
test('POST /sessions/:id/confirm: a cache-sync failure after the session is already completed is swallowed, not treated as a failed confirmation', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_cachefail', duration: 30, locationId: 'jerusalem', hostId, inviteeId, subject: 'Sync' };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter, update) => {
    if (filter.status === 'active') return claimedSession;
    if (filter.status === 'processing') {
      return { ...claimedSession, status: 'completed', hostEventId: update.$set.hostEventId, inviteeEventId: update.$set.inviteeEventId, confirmedAt: update.$set.confirmedAt, lockedSlot: update.$set.lockedSlot };
    }
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });
  const mutualUpdateOneMock = t.mock.method(MutualBooking, 'updateOne', async () => ({}));

  const hostUser = { _id: hostId, email: 'host@test.com', displayName: 'Host', googleAccessToken: 'tok-host', scheduleRevision: 0 };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', displayName: 'Invitee', googleAccessToken: 'tok-invitee', scheduleRevision: 0 };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  const userUpdateOneMock = t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => ({ free: true, timeZone: 'Asia/Jerusalem' }));
  t.mock.method(googleCalendarService, 'createOAuth2ClientWithRefresh', async () => ({}));
  t.mock.method(google, 'calendar', () => ({ events: { insert: async () => ({ data: { id: 'evt-cachefail' } }) } }));

  // A cold-cache read inside syncPushedEventIntoCache calls the real
  // getUserSchedule() app helper, whose auto-vivify path can itself throw
  // (e.g. saveSchedulesNow() hitting a disk error) — simulated directly here
  // without needing to reproduce that exact plumbing.
  const getUserSchedule = () => { throw new Error('simulated cache accessor failure'); };

  const { server, base } = startApp(freshMutualRoutes(), { getUserSchedule });
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_cachefail/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.ok, true);
    assert.equal(data.session.status, 'completed', 'the already-successful confirmation must not be reported as failed just because the cache sync hiccuped');
    assert.equal(mutualUpdateOneMock.mock.callCount(), 0, 'the status must not be reset — the claim was never left stuck, there is nothing to release');
    for (const call of userUpdateOneMock.mock.calls) {
      assert.ok(!('$pull' in call.arguments[1]), 'rollbackCompletedSession must never run for an already-completed, successfully-confirmed session');
    }
  } finally {
    server.close();
  }
});

// Neither the success test above nor mutualBooking.test.js' atomic-claim
// tests ever drive /confirm into its own failure/rollback branch — the one
// that re-checks isSlotMutuallyFree right before writing anything, and the
// claimed-session cleanup in the outer catch (rollbackCompletedSession +
// resetting status back to 'active'). Without this, a regression that made
// the race-guard rejection leak the claim (leaving the session stuck in
// 'processing' forever) would pass every other test in this suite.
test('POST /sessions/:id/confirm: the server-side race guard finding the slot no longer free surfaces as 409 and releases the claim back to active', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_x', duration: 30, locationId: 'jerusalem', hostId, inviteeId };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter) => {
    if (filter.status === 'active') return claimedSession;
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });
  const mutualUpdateOneMock = t.mock.method(MutualBooking, 'updateOne', async () => ({}));

  const hostUser = { _id: hostId, email: 'host@test.com', googleAccessToken: 'tok-host' };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', googleAccessToken: 'tok-invitee' };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  const userUpdateOneMock = t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));

  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => ({ free: false, timeZone: 'Asia/Jerusalem' }));
  const insertMock = t.mock.fn(async () => { throw new Error('must not insert a Google Calendar event once the race guard rejects the slot'); });
  t.mock.method(google, 'calendar', () => ({ events: { insert: insertMock } }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 409);
    assert.match(data.error, /no longer available on both calendars/);
    assert.equal(insertMock.mock.callCount(), 0, 'no calendar event must be inserted once the race guard rejects the slot');
    assert.equal(mutualUpdateOneMock.mock.callCount(), 1, 'the claim must be released back to active, not left stuck in processing');
    assert.deepEqual(mutualUpdateOneMock.mock.calls[0].arguments[1], { $set: { status: 'active' } });
    assert.equal(userUpdateOneMock.mock.callCount(), 2, 'rollback must still attempt the schedule pull on both sides (a no-op here, since neither was ever pushed)');
  } finally {
    server.close();
  }
});

// isSlotMutuallyFree's own fail-closed handling (tested in
// mutualAvailability.test.js) only covers Google answering HTTP 200 with a
// degenerate body. If freebusy.query() itself *rejects* instead (quota,
// API-disabled, revoked grant), the raw googleapis/OAuth error must never
// reach the client verbatim — unlike the sibling GET /availability route's
// catch-all, this route's outer catch forwards err.message as-is, so the
// race-guard call itself must sanitize before that outer catch ever sees it.
test('POST /sessions/:id/confirm: a raw rejection from the freebusy race guard (quota/auth failure, not the handled errors-field case) surfaces as a sanitized 502, not the raw Google error', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_x', duration: 30, locationId: 'jerusalem', hostId, inviteeId };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter) => {
    if (filter.status === 'active') return claimedSession;
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });
  const mutualUpdateOneMock = t.mock.method(MutualBooking, 'updateOne', async () => ({}));

  const hostUser = { _id: hostId, email: 'host@test.com', googleAccessToken: 'tok-host' };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', googleAccessToken: 'tok-invitee' };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  const userUpdateOneMock = t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));

  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => {
    throw new Error('invalid_grant: Token has been expired or revoked. (project 123456789012, console.developers.google.com)');
  });
  const insertMock = t.mock.fn(async () => { throw new Error('must not insert a Google Calendar event once the race guard itself fails'); });
  t.mock.method(google, 'calendar', () => ({ events: { insert: insertMock } }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 502);
    assert.equal(data.error, 'Could not verify both calendars right now. Please try again.');
    assert.doesNotMatch(data.error, /invalid_grant|console\.developers\.google\.com|123456789012/);
    assert.equal(insertMock.mock.callCount(), 0, 'no calendar event must be inserted once the race guard itself fails');
    assert.equal(mutualUpdateOneMock.mock.callCount(), 1, 'the claim must be released back to active, not left stuck in processing');
    assert.deepEqual(mutualUpdateOneMock.mock.calls[0].arguments[1], { $set: { status: 'active' } });
    assert.equal(userUpdateOneMock.mock.callCount(), 2, 'rollback must still attempt the schedule pull on both sides (a no-op here, since neither was ever pushed)');
  } finally {
    server.close();
  }
});

// This route's outer catch sanitizes the specific errors it anticipates
// (freebusy/Google-insert failures above, the two stale-schedule checks,
// etc.) by hand-writing a safe .message on each. But an UNEXPECTED error —
// one this code never anticipated, like a Mongo driver failure with no
// .status of its own — must not have its raw .message forwarded verbatim,
// since that text can carry internal hostnames/ports/driver details. Only
// err.status being set should unlock forwarding err.message.
test('POST /sessions/:id/confirm: an unanticipated error with no .status (e.g. a raw Mongo driver failure) returns a generic message, not the raw error text', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_x', duration: 30, locationId: 'jerusalem', hostId, inviteeId, subject: 'Sync' };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter) => {
    if (filter.status === 'active') return claimedSession;
    if (filter.status === 'processing') {
      throw new Error('MongoNetworkError: connection 4 to 10.0.0.5:27017 closed');
    }
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });
  const mutualUpdateOneMock = t.mock.method(MutualBooking, 'updateOne', async () => ({}));

  const hostUser = { _id: hostId, email: 'host@test.com', displayName: 'Host', googleAccessToken: 'tok-host', scheduleRevision: 0 };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', displayName: 'Invitee', googleAccessToken: 'tok-invitee', scheduleRevision: 0 };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));

  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => ({ free: true, timeZone: 'Asia/Jerusalem' }));
  t.mock.method(googleCalendarService, 'createOAuth2ClientWithRefresh', async () => ({}));
  t.mock.method(google, 'calendar', () => ({
    events: {
      insert: async () => ({ data: { id: 'evt-1' } }),
      delete: async () => {}
    }
  }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 500);
    assert.equal(data.error, 'Failed to confirm mutual session.');
    assert.doesNotMatch(data.error, /MongoNetworkError|10\.0\.0\.5|27017/);
    assert.equal(mutualUpdateOneMock.mock.callCount(), 1, 'the claim must still be released back to active');
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/confirm: a Google Calendar insertion failure deletes the already-inserted host event and releases the claim back to active', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_x', duration: 30, locationId: 'jerusalem', hostId, inviteeId };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter) => {
    if (filter.status === 'active') return claimedSession;
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });
  const mutualUpdateOneMock = t.mock.method(MutualBooking, 'updateOne', async () => ({}));

  const hostUser = { _id: hostId, email: 'host@test.com', googleAccessToken: 'tok-host' };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', googleAccessToken: 'tok-invitee' };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));

  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => ({ free: true, timeZone: 'Asia/Jerusalem' }));
  t.mock.method(googleCalendarService, 'createOAuth2ClientWithRefresh', async () => ({}));

  const deletedEventIds = [];
  let insertCallCount = 0;
  t.mock.method(google, 'calendar', () => ({
    events: {
      insert: async () => {
        insertCallCount += 1;
        if (insertCallCount === 1) return { data: { id: 'evt-host-1' } }; // host's insert succeeds
        throw new Error('Google API rate limit exceeded'); // invitee's insert fails
      },
      delete: async ({ eventId }) => { deletedEventIds.push(eventId); }
    }
  }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 502);
    // The raw googleapis error ("Google API rate limit exceeded") must not
    // reach the client — mirrors the sibling isSlotMutuallyFree catch a few
    // lines above it in the route, and providerRoutes.js' own sanitized
    // syncResult.error message for the same reason (quota/revoked-grant/
    // project details are internal, not something to hand to a logged-in
    // host or invitee).
    assert.equal(data.error, 'Could not create the calendar events for this meeting. Please try again.');
    assert.doesNotMatch(data.error, /rate limit/i, 'the raw Google error detail must not leak to the client');
    assert.deepEqual(deletedEventIds, ['evt-host-1'], 'the host event that was already inserted must be rolled back, never left orphaned on their calendar');
    assert.equal(mutualUpdateOneMock.mock.callCount(), 1, 'the claim must be released back to active, not left stuck in processing');
    assert.deepEqual(mutualUpdateOneMock.mock.calls[0].arguments[1], { $set: { status: 'active' } });
  } finally {
    server.close();
  }
});

// Neither of the two tests above ever reaches pushToSchedule's own
// optimistic-concurrency check (both calendar events insert fine in the
// first, and the gcal failure in the second happens before any push is
// attempted) — so a regression that let a lost scheduleRevision race fall
// through silently (never throwing, or throwing but leaking the claim/
// orphaning the already-inserted calendar events) would pass every other
// test in this suite. Covers both the host's push losing the race (invitee's
// push never even attempted) and the invitee's push losing it after the
// host's already landed.
test('POST /sessions/:id/confirm: the host schedule push losing its optimistic-concurrency race deletes both calendar events and releases the claim back to active', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_x', duration: 30, locationId: 'jerusalem', hostId, inviteeId };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter) => {
    if (filter.status === 'active') return claimedSession;
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });
  const mutualUpdateOneMock = t.mock.method(MutualBooking, 'updateOne', async () => ({}));

  const hostUser = { _id: hostId, email: 'host@test.com', googleAccessToken: 'tok-host', scheduleRevision: 0 };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', googleAccessToken: 'tok-invitee', scheduleRevision: 0 };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  // Both calendar inserts succeed before either schedule push is attempted —
  // the host's push below is the first thing to fail.
  const userUpdateOneMock = t.mock.method(User, 'updateOne', async () => ({ matchedCount: 0 }));

  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => ({ free: true, timeZone: 'Asia/Jerusalem' }));
  t.mock.method(googleCalendarService, 'createOAuth2ClientWithRefresh', async () => ({}));

  const insertedEventIds = [];
  const deletedEventIds = [];
  t.mock.method(google, 'calendar', () => ({
    events: {
      insert: async () => {
        const id = `evt-${insertedEventIds.length + 1}`;
        insertedEventIds.push(id);
        return { data: { id } };
      },
      delete: async ({ eventId }) => { deletedEventIds.push(eventId); }
    }
  }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 409);
    assert.match(data.error, /host schedule changed/);
    assert.equal(insertedEventIds.length, 2, 'both calendar events must already have been inserted before the host push runs');
    assert.deepEqual(new Set(deletedEventIds), new Set(insertedEventIds), 'both already-inserted calendar events must be rolled back, never left orphaned');
    assert.equal(userUpdateOneMock.mock.callCount(), 3, '1 failed host push + 2 rollback schedule pulls (host and invitee)');
    assert.equal(mutualUpdateOneMock.mock.callCount(), 1, 'the claim must be released back to active, not left stuck in processing');
    assert.deepEqual(mutualUpdateOneMock.mock.calls[0].arguments[1], { $set: { status: 'active' } });
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/confirm: the invitee schedule push losing its optimistic-concurrency race (after the host\'s already landed) still rolls everything back', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_x', duration: 30, locationId: 'jerusalem', hostId, inviteeId };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter) => {
    if (filter.status === 'active') return claimedSession;
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });
  const mutualUpdateOneMock = t.mock.method(MutualBooking, 'updateOne', async () => ({}));

  const hostUser = { _id: hostId, email: 'host@test.com', googleAccessToken: 'tok-host', scheduleRevision: 0 };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', googleAccessToken: 'tok-invitee', scheduleRevision: 0 };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));

  let updateOneCallCount = 0;
  const userUpdateOneMock = t.mock.method(User, 'updateOne', async () => {
    updateOneCallCount += 1;
    // 1st call: the host's own push, succeeds. 2nd call: the invitee's push,
    // loses its race. Later calls are the rollback's schedule pulls.
    if (updateOneCallCount === 2) return { matchedCount: 0 };
    return { matchedCount: 1 };
  });

  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => ({ free: true, timeZone: 'Asia/Jerusalem' }));
  t.mock.method(googleCalendarService, 'createOAuth2ClientWithRefresh', async () => ({}));

  const insertedEventIds = [];
  const deletedEventIds = [];
  t.mock.method(google, 'calendar', () => ({
    events: {
      insert: async () => {
        const id = `evt-${insertedEventIds.length + 1}`;
        insertedEventIds.push(id);
        return { data: { id } };
      },
      delete: async ({ eventId }) => { deletedEventIds.push(eventId); }
    }
  }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 409);
    assert.match(data.error, /invitee schedule changed/);
    assert.deepEqual(new Set(deletedEventIds), new Set(insertedEventIds), 'both already-inserted calendar events must be rolled back, even though the host\'s own push had already succeeded');
    assert.equal(userUpdateOneMock.mock.callCount(), 4, '1 successful host push + 1 failed invitee push + 2 rollback schedule pulls');
    assert.equal(mutualUpdateOneMock.mock.callCount(), 1, 'the claim must be released back to active, not left stuck in processing');
    assert.deepEqual(mutualUpdateOneMock.mock.calls[0].arguments[1], { $set: { status: 'active' } });
  } finally {
    server.close();
  }
});

// This branch has twice fixed the bug class "a status-mutating write loses a
// race against a concurrent cancel" on the *provider*-booking side (the
// cancel-vs-/:id/book lost-update race, then the activeSlot pre-save-hook
// bypass that followed it) — this is the same shape on the *mutual*-session
// side: a concurrent POST /sessions/:id/cancel landing after both Google
// Calendar events are inserted and both schedules are pushed, but *before*
// this route's own final findOneAndUpdate({status:'processing'} ->
// {status:'completed'}). That update's filter requires status:'processing',
// so a session already flipped to 'cancelled' by the concurrent cancel makes
// it return null — covered here to prove the route treats that as a genuine
// failure (rolls back both calendar events and both schedule pushes) rather
// than silently "succeeding" with a stale response or resurrecting the
// session back to 'active' over the top of the real cancellation.
test('POST /sessions/:id/confirm: a concurrent cancel winning the race just before the final completion update rolls back both calendar events and both schedule pushes', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const existing = { sessionId: 'mut_x', duration: 30, locationId: 'jerusalem', hostId, inviteeId };
  const claimedSession = { ...existing, status: 'processing' };

  t.mock.method(MutualBooking, 'findOne', async () => existing);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter) => {
    if (filter.status === 'active') return claimedSession;
    // The final completion step: a concurrent cancel already flipped the
    // session to 'cancelled', so the 'processing' filter no longer matches.
    if (filter.status === 'processing') return null;
    throw new Error('unexpected findOneAndUpdate filter: ' + JSON.stringify(filter));
  });
  const mutualUpdateOneMock = t.mock.method(MutualBooking, 'updateOne', async () => ({}));

  const hostUser = { _id: hostId, email: 'host@test.com', googleAccessToken: 'tok-host', scheduleRevision: 0 };
  const inviteeUser = { _id: inviteeId, email: 'invitee@test.com', googleAccessToken: 'tok-invitee', scheduleRevision: 0 };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  // Both schedule pushes succeed — the race is only lost at the very last step.
  const userUpdateOneMock = t.mock.method(User, 'updateOne', async () => ({ matchedCount: 1 }));

  t.mock.method(mutualAvailability, 'isSlotMutuallyFree', async () => ({ free: true, timeZone: 'Asia/Jerusalem' }));
  t.mock.method(googleCalendarService, 'createOAuth2ClientWithRefresh', async () => ({}));

  const insertedEventIds = [];
  const deletedEventIds = [];
  t.mock.method(google, 'calendar', () => ({
    events: {
      insert: async () => {
        const id = `evt-${insertedEventIds.length + 1}`;
        insertedEventIds.push(id);
        return { data: { id } };
      },
      delete: async ({ eventId }) => { deletedEventIds.push(eventId); }
    }
  }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/confirm`, {
      method: 'POST', headers: authed(hostId),
      body: JSON.stringify({ date: '2099-12-01', startTime: '10:00 AM', endTime: '10:30 AM' })
    });
    const data = await res.json();
    assert.equal(res.status, 503);
    assert.match(data.error, /Could not finalize/);
    assert.equal(insertedEventIds.length, 2, 'both calendar events must already have been inserted before the final completion step runs');
    assert.deepEqual(new Set(deletedEventIds), new Set(insertedEventIds), 'both just-inserted calendar events must be rolled back using the real event ids, not left orphaned on either calendar');
    assert.equal(userUpdateOneMock.mock.callCount(), 4, '2 successful schedule pushes + 2 rollback schedule pulls (host and invitee)');
    assert.equal(mutualUpdateOneMock.mock.callCount(), 1, 'the route must still attempt to release the claim back to active');
    assert.deepEqual(
      mutualUpdateOneMock.mock.calls[0].arguments[0],
      { sessionId: 'mut_x', status: 'processing' },
      'the release-back-to-active update must itself be filtered on status:processing, so in real MongoDB it is a no-op against the already-cancelled document rather than resurrecting it'
    );
  } finally {
    server.close();
  }
});

// ── GET /api/mutual/lookup ──
// No test file touches this route directly today: rateLimiting.test.js only
// exercises its abuse limiter (unauthenticated, so every request it sends
// gets a 401 before `lookup`'s own found/hasGoogle branches ever run), and
// mutualBooking.test.js never calls the HTTP route at all. The actual
// found/not-found/hasGoogle response shape is this route's whole job (it's
// the account-enumeration-oracle surface the mutualAbuseLimiter comment in
// mutualRoutes.js is about), so it deserves its own coverage.
test('GET /lookup: a missing email is rejected before any DB lookup', async (t) => {
  const callerId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/lookup?email=`, { headers: authed(callerId) });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('GET /lookup: an unknown email resolves found:false without leaking anything else', async (t) => {
  const callerId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => ({ select: () => ({ lean: async () => null }) }));
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/lookup?email=nobody@example.com`, { headers: authed(callerId) });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data, { found: false, hasGoogle: false });
  } finally {
    server.close();
  }
});

test('GET /lookup: a known email with no Google Calendar connected resolves found:true, hasGoogle:false', async (t) => {
  const callerId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => ({
    select: () => ({ lean: async () => ({ displayName: 'Dana', email: 'dana@example.com', googleAccessToken: null }) })
  }));
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/lookup?email=dana@example.com`, { headers: authed(callerId) });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data, { found: true, hasGoogle: false, displayName: 'Dana' });
  } finally {
    server.close();
  }
});

test('GET /lookup: a known, Google-connected email resolves found:true, hasGoogle:true — never the raw token', async (t) => {
  const callerId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => ({
    select: () => ({ lean: async () => ({ displayName: 'Dana', email: 'dana@example.com', googleAccessToken: 'secret-token-value' }) })
  }));
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/lookup?email=dana@example.com`, { headers: authed(callerId) });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data, { found: true, hasGoogle: true, displayName: 'Dana' });
    assert.ok(!JSON.stringify(data).includes('secret-token-value'), 'the access token itself must never be exposed to the client');
  } finally {
    server.close();
  }
});

// ── GET /api/mutual/sessions/:id/availability ──
// Nothing else in test/ exercises this route over HTTP: mutualAvailability.test.js
// only unit-tests getMutualFreeSlots' pure math, and rateLimiting.test.js only
// drives it unauthenticated (every request there 401s before reaching any of
// these branches). The session-state/authorization/Google-connection gates and
// the success response shape are untested without this.
test('GET /sessions/:id/availability: a non-existent session is a 404', async (t) => {
  const callerId = new mongoose.Types.ObjectId();
  t.mock.method(MutualBooking, 'findOne', async () => null);
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_missing/availability`, { headers: authed(callerId) });
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('GET /sessions/:id/availability: a user who is neither host nor invitee is refused with 403', async (t) => {
  const callerId = new mongoose.Types.ObjectId();
  const session = {
    sessionId: 'mut_x', status: 'active',
    hostId: new mongoose.Types.ObjectId(), inviteeId: new mongoose.Types.ObjectId()
  };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  t.mock.method(User, 'findById', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/availability`, { headers: authed(callerId) });
    assert.equal(res.status, 403);
  } finally {
    server.close();
  }
});

test('GET /sessions/:id/availability: a session still being confirmed (processing) is a 409, not a stale slot list', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const session = { sessionId: 'mut_x', status: 'processing', hostId, inviteeId: new mongoose.Types.ObjectId() };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/availability`, { headers: authed(hostId) });
    const data = await res.json();
    assert.equal(res.status, 409);
    assert.match(data.error, /being confirmed/);
  } finally {
    server.close();
  }
});

test('GET /sessions/:id/availability: a completed or cancelled session is a 409', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const session = { sessionId: 'mut_x', status: 'completed', hostId, inviteeId: new mongoose.Types.ObjectId() };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/availability`, { headers: authed(hostId) });
    const data = await res.json();
    assert.equal(res.status, 409);
    assert.match(data.error, /no longer active/);
  } finally {
    server.close();
  }
});

test('GET /sessions/:id/availability: a missing host or invitee account is a 404', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const session = { sessionId: 'mut_x', status: 'active', hostId, inviteeId: new mongoose.Types.ObjectId() };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  t.mock.method(User, 'findById', async () => null);
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/availability`, { headers: authed(hostId) });
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('GET /sessions/:id/availability: either side missing Google Calendar is a 409, never a bare slot list', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const session = { sessionId: 'mut_x', status: 'active', hostId, inviteeId };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  t.mock.method(User, 'findById', async (id) => (
    String(id) === String(hostId) ? { _id: hostId, googleAccessToken: 'tok-host' } : { _id: inviteeId, googleAccessToken: null }
  ));
  const freeSlotsMock = t.mock.method(mutualAvailability, 'getMutualFreeSlots', async () => { throw new Error('must not compute availability without both calendars connected'); });
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/availability`, { headers: authed(hostId) });
    const data = await res.json();
    assert.equal(res.status, 409);
    assert.match(data.error, /must have Google Calendar connected/);
    assert.equal(freeSlotsMock.mock.callCount(), 0);
  } finally {
    server.close();
  }
});

test('GET /sessions/:id/availability: a successful lookup returns the computed days, and clamps an out-of-range rangeDays', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const session = { sessionId: 'mut_x', status: 'active', hostId, inviteeId, subject: 'Coffee', duration: 30, locationId: 'jerusalem' };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  t.mock.method(User, 'findById', async (id) => (
    String(id) === String(hostId) ? { _id: hostId, googleAccessToken: 'tok-host' } : { _id: inviteeId, googleAccessToken: 'tok-invitee' }
  ));
  const fakeDays = [{ date: '2026-12-01', day: 'Tuesday', freeSlots: [{ startTime: '10:00 AM', endTime: '10:30 AM', durationMinutes: 30 }] }];
  const freeSlotsMock = t.mock.method(mutualAvailability, 'getMutualFreeSlots', async (host, invitee, opts) => {
    assert.equal(opts.rangeDays, 14, 'rangeDays above the 14-day ceiling must be clamped down');
    assert.equal(opts.duration, 30);
    assert.equal(opts.locationId, 'jerusalem');
    return fakeDays;
  });
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/availability?rangeDays=999`, { headers: authed(hostId) });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data, { ok: true, subject: 'Coffee', duration: 30, days: fakeDays });
    assert.equal(freeSlotsMock.mock.callCount(), 1);
  } finally {
    server.close();
  }
});

// ── POST /api/mutual/sessions/:id/cancel ──
// mutualBooking.test.js exercises cancelMutualSession() (the exported helper)
// directly against a real DB; it never calls the route itself, so the
// route's own auth/authorization layer (requireAuth + loadAuthorizedSession)
// in front of that helper has no coverage anywhere else.
test('POST /sessions/:id/cancel: unauthenticated request is rejected before any DB lookup', async (t) => {
  t.mock.method(MutualBooking, 'findOne', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/cancel`, { method: 'POST' });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/cancel: a non-existent session is a 404', async (t) => {
  const callerId = new mongoose.Types.ObjectId();
  t.mock.method(MutualBooking, 'findOne', async () => null);
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_missing/cancel`, { method: 'POST', headers: authed(callerId) });
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/cancel: a user who is neither host nor invitee is refused with 403, and the session is left untouched', async (t) => {
  const callerId = new mongoose.Types.ObjectId();
  const session = {
    sessionId: 'mut_x', status: 'active',
    hostId: new mongoose.Types.ObjectId(), inviteeId: new mongoose.Types.ObjectId()
  };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  const updateMock = t.mock.method(MutualBooking, 'findOneAndUpdate', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/cancel`, { method: 'POST', headers: authed(callerId) });
    assert.equal(res.status, 403);
    assert.equal(updateMock.mock.callCount(), 0);
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/cancel: cancelling an already-cancelled session is idempotent, not an error', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const session = { sessionId: 'mut_x', status: 'cancelled', hostId, inviteeId: new mongoose.Types.ObjectId() };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  const updateMock = t.mock.method(MutualBooking, 'findOneAndUpdate', () => { throw new Error('must not reach the atomic cancel update again'); });
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/cancel`, { method: 'POST', headers: authed(hostId) });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data, { ok: true, alreadyCancelled: true });
    assert.equal(updateMock.mock.callCount(), 0, 'an already-cancelled session must short-circuit before the atomic update');
  } finally {
    server.close();
  }
});

test('POST /sessions/:id/cancel: the invitee (not just the host) is authorized to cancel an active session', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const session = { sessionId: 'mut_x', status: 'active', hostId, inviteeId };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async () => ({ ...session, status: 'cancelled' }));
  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/cancel`, { method: 'POST', headers: authed(inviteeId) });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.alreadyCancelled, false);
  } finally {
    server.close();
  }
});

// mutualBooking.test.js' "cancelMutualSession: cancelling an already-completed
// session rolls back its mirrored schedule entries on both sides" exercises
// this same rollback, but with no googleAccessToken on either fixture user —
// so rollbackCompletedSession's two `if (eventId && user?.googleAccessToken)`
// branches (the actual Google Calendar event deletions) never run there.
// Nothing else in this suite drives POST /:id/cancel against a *completed*
// session either — every other /cancel test above uses 'active' or
// 'cancelled'. Without this test, a regression that stopped the cancel route
// from deleting a completed session's Google Calendar events (e.g. passing
// the wrong doc shape into rollbackCompletedSession, or losing the
// hostEventId/inviteeEventId off the pre-image) would pass every other test
// in this file.
test('POST /sessions/:id/cancel: cancelling a completed session deletes both Google Calendar events', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const session = {
    sessionId: 'mut_x', status: 'completed', hostId, inviteeId,
    hostEventId: 'h-evt-1', inviteeEventId: 'i-evt-1'
  };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async (filter) => {
    assert.deepEqual(filter, { sessionId: 'mut_x', status: { $ne: 'cancelled' } });
    return session; // pre-image: still 'completed' the instant the update applied
  });

  const hostUser = { _id: hostId, googleAccessToken: 'tok-host' };
  const inviteeUser = { _id: inviteeId, googleAccessToken: 'tok-invitee' };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  const userUpdateOneMock = t.mock.method(User, 'updateOne', async () => ({}));
  t.mock.method(googleCalendarService, 'createOAuth2ClientWithRefresh', async () => ({}));

  const deletedEventIds = [];
  t.mock.method(google, 'calendar', () => ({
    events: { delete: async ({ eventId }) => { deletedEventIds.push(eventId); } }
  }));

  const { server, base } = startApp(freshMutualRoutes());
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_x/cancel`, { method: 'POST', headers: authed(hostId) });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.alreadyCancelled, false);
    assert.deepEqual(deletedEventIds, ['h-evt-1', 'i-evt-1'], 'both the host\'s and invitee\'s Google Calendar events must be deleted, not left orphaned');
    assert.equal(userUpdateOneMock.mock.callCount(), 2, 'the mirrored schedule entry must be pulled from both the host\'s and invitee\'s User docs');
  } finally {
    server.close();
  }
});

// The confirm route's own cache-sync test above (`a fully successful
// confirmation also syncs both the host's and invitee's in-memory schedule
// cache`) proves /confirm pushes the just-created event into server.js'
// getUserSchedule() cache for both parties. Cancelling a *completed*
// session only ever pulled the MongoDB-side mirrored entry (the
// userUpdateOneMock assertion above) — nothing pulled the matching entry
// back out of that same in-memory cache. Any route that reads the cache
// without first reloading from Mongo (GET /api/schedule/expanded) or reads
// it and writes the whole thing back to Mongo (DELETE /api/schedule/event,
// POST /api/reschedule) would then resurrect this now-cancelled meeting.
test('POST /sessions/:id/cancel: cancelling a completed session also pulls the mirrored entry out of both parties\' in-memory schedule cache', async (t) => {
  const hostId = new mongoose.Types.ObjectId();
  const inviteeId = new mongoose.Types.ObjectId();
  const session = {
    sessionId: 'mut_cache_cancel', status: 'completed', hostId, inviteeId,
    hostEventId: null, inviteeEventId: null
  };
  t.mock.method(MutualBooking, 'findOne', async () => session);
  t.mock.method(MutualBooking, 'findOneAndUpdate', async () => session);

  const hostUser = { _id: hostId };
  const inviteeUser = { _id: inviteeId };
  t.mock.method(User, 'findById', async (id) => (String(id) === String(hostId) ? hostUser : inviteeUser));
  t.mock.method(User, 'updateOne', async () => ({}));

  const otherEvent = { title: 'Unrelated', mutualSessionId: 'mut_other' };
  const matchingEvent = { title: 'To be cancelled', mutualSessionId: 'mut_cache_cancel' };
  const cacheByUser = {
    [String(hostId)]: { Tuesday: [matchingEvent], Today: [matchingEvent, otherEvent] },
    [String(inviteeId)]: { Tuesday: [otherEvent, matchingEvent] }
  };
  const getUserSchedule = (id) => cacheByUser[String(id)];
  let saveCalls = 0;
  const saveSchedulesNow = () => { saveCalls++; };

  const { server, base } = startApp(freshMutualRoutes(), { getUserSchedule, saveSchedulesNow });
  try {
    const res = await fetch(`${base}/api/mutual/sessions/mut_cache_cancel/cancel`, { method: 'POST', headers: authed(hostId) });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.deepEqual(cacheByUser[String(hostId)].Tuesday, [], 'the cancelled entry must be removed from the host\'s cached Tuesday bucket');
    assert.deepEqual(cacheByUser[String(hostId)].Today, [otherEvent], 'the cancelled entry must be removed from the host\'s cached Today bucket, leaving unrelated entries intact');
    assert.deepEqual(cacheByUser[String(inviteeId)].Tuesday, [otherEvent], 'the cancelled entry must be removed from the invitee\'s cached Tuesday bucket, leaving unrelated entries intact');
    assert.ok(saveCalls >= 1, 'saveSchedulesNow must be called after syncing the cache');
  } finally {
    server.close();
  }
});
