// ──────────────────────────────────────────────
// Characterization tests for providerRoutes.js' HTTP-level request
// validation and authorization branches on the routes nothing else in
// test/ exercises end-to-end:
//   - PUT /api/providers/me          (services/availability validation)
//   - GET /api/providers/:id/availability (id/date/serviceId validation, 404s)
//   - POST /api/providers/:id/book   (validation, 404s, the 409 "slot taken" path)
//   - POST /api/providers/bookings/:id/cancel (auth/ownership branches)
//
// providerSearch.test.js only covers GET / (browse) and escapeRegex;
// providerGoogleAvailability.test.js only calls computeAvailableSlots()
// directly (not via HTTP); providerProfile.test.js only covers
// mapServicesForSave(). None of them touch the routes above, which is where
// this feature's money-adjacent booking/cancel logic and auth checks live.
//
// Same no-MongoMemoryReplSet pattern as mutualRoutesValidation.test.js:
// Mongoose model statics are stubbed with t.mock.method, and the
// server.js-provided req.app.get(...) helpers (timeToMinutes,
// getAuthenticatedUserId, etc.) are supplied directly via app.set() on a
// bare Express app standing in for server.js.
//
// Run with: npm test  (from backend/)
// ──────────────────────────────────────────────
const assert = require('node:assert/strict');
const { test, mock } = require('node:test');
const express = require('express');
const mongoose = require('mongoose');

const providerRoutesPath = require.resolve('../routes/providerRoutes');
const User = require('../models/User');
const ProviderBooking = require('../models/ProviderBooking');
const mutualAvailability = require('../services/mutualAvailability');
const { winsOverlapRace, withProviderDateLock } = require('../routes/providerRoutes');

function freshProviderRoutes() {
  delete require.cache[providerRoutesPath];
  return require(providerRoutesPath);
}

// Mirrors server.js' own helper (see providerGoogleAvailability.test.js'
// identical copy, kept local here too so this file has no cross-file
// dependency on another test's helper).
function timeToMinutes(timeStr) {
  if (!timeStr) return null;
  const match = String(timeStr).match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!match) return null;
  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  if (hours < 1 || hours > 12 || minutes > 59) return null;
  const meridiem = match[3].toUpperCase();
  if (meridiem === 'PM' && hours !== 12) hours += 12;
  if (meridiem === 'AM' && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

function startApp(router, {
  userId = null,
  getTodayDayName = () => 'Monday',
  syncEventToGoogleCalendar = async () => ({ success: true, eventId: 'gcal-evt-test' }),
  getUserSchedule = () => null,
  saveSchedulesNow = () => {}
} = {}) {
  const app = express();
  app.use(express.json());
  app.set('timeToMinutes', timeToMinutes);
  app.set('getAuthenticatedUserId', () => userId);
  app.set('getDefaultSchedule', () => ({}));
  app.set('getTodayDayName', getTodayDayName);
  app.set('syncEventToGoogleCalendar', syncEventToGoogleCalendar);
  app.set('DEFAULT_LOCATION_ID', 'jerusalem');
  app.set('getUserSchedule', getUserSchedule);
  app.set('saveSchedulesNow', saveSchedulesNow);
  app.use('/api/providers', router);
  const server = app.listen(0);
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

// ── PUT /api/providers/me ──
test('PUT /me: unauthenticated request is rejected before any DB write', async (t) => {
  t.mock.method(User, 'findByIdAndUpdate', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId: null });
  try {
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true })
    });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('PUT /me: a service with a missing name is rejected before any DB write', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findByIdAndUpdate', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ services: [{ name: '  ', duration: 30 }] })
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('PUT /me: a service duration outside 5..480 is rejected', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findByIdAndUpdate', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    for (const duration of [1, 481, 'abc']) {
      const res = await fetch(`${base}/api/providers/me`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ services: [{ name: 'Haircut', duration }] })
      });
      assert.equal(res.status, 400, `duration ${JSON.stringify(duration)} must be rejected`);
    }
  } finally {
    server.close();
  }
});

test('PUT /me: a negative service price is rejected', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findByIdAndUpdate', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ services: [{ name: 'Haircut', duration: 30, price: -5 }] })
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('PUT /me: Saturday is rejected as an availability day (Shabbat is never bookable)', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findByIdAndUpdate', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ availability: [{ day: 'Saturday', startTime: '09:00 AM', endTime: '05:00 PM' }] })
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('PUT /me: an availability row whose end is not after its start is rejected', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findByIdAndUpdate', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ availability: [{ day: 'Monday', startTime: '05:00 PM', endTime: '09:00 AM' }] })
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('PUT /me: a non-string availability startTime/endTime is rejected with 400, not a 500 crash', async (t) => {
  // Regression: timeToMinutes(row.startTime) called `.match()` on the value
  // with no typeof guard, so a non-string (e.g. an object) threw a
  // TypeError caught by the route's own try/catch and surfaced as a bare
  // 500 instead of the normal 400 validation response every other
  // malformed-availability-row case gets.
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findByIdAndUpdate', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ availability: [{ day: 'Monday', startTime: {}, endTime: '09:00 AM' }] })
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('PUT /me: more than MAX_SERVICES services is rejected', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findByIdAndUpdate', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const services = Array.from({ length: 21 }, (_, i) => ({ name: `Service ${i}`, duration: 30 }));
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ services })
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('PUT /me: a valid payload reaches User.findByIdAndUpdate and round-trips the saved profile', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findByIdAndUpdate', (id, update) => ({
    select: () => ({
      lean: async () => ({ providerProfile: { enabled: true, services: update.$set['providerProfile.services'] } })
    })
  }));
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, services: [{ name: 'Haircut', duration: 30, price: 50 }] })
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.providerProfile.enabled, true);
  } finally {
    server.close();
  }
});

// Mirrors the existing businessName/bio/category length caps right above
// this field in the route — locationId had no cap at all until this fix,
// unlike every sibling string field in the same $set.
test('PUT /me: an oversized locationId is truncated to 50 chars before it reaches the DB write', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  let capturedUpdate = null;
  t.mock.method(User, 'findByIdAndUpdate', (id, update) => {
    capturedUpdate = update;
    return { select: () => ({ lean: async () => ({ providerProfile: {} }) }) };
  });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locationId: 'x'.repeat(500) })
    });
    assert.equal(res.status, 200);
    assert.equal(capturedUpdate.$set['providerProfile.locationId'].length, 50);
  } finally {
    server.close();
  }
});

// Mirrors the existing name length cap (mapServicesForSave slices name to
// 100 chars) — color was type-guarded but had no length cap at all.
test('PUT /me: an oversized service color is truncated to 20 chars before it reaches the DB write', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  let capturedUpdate = null;
  t.mock.method(User, 'findByIdAndUpdate', (id, update) => {
    capturedUpdate = update;
    return { select: () => ({ lean: async () => ({ providerProfile: {} }) }) };
  });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ services: [{ name: 'Haircut', duration: 30, color: 'x'.repeat(500) }] })
    });
    assert.equal(res.status, 200);
    const savedColor = capturedUpdate.$set['providerProfile.services'][0].color;
    assert.equal(savedColor.length, 20);
  } finally {
    server.close();
  }
});

// timeToMinutes()'s AM/PM regex is un-anchored (matches the pattern
// anywhere in the string), so a huge garbage string with a valid time
// embedded in it passes the startMin/endMin validation above untouched —
// startTime/endTime had no length cap at all, unlike locationId/color.
test('PUT /me: oversized availability startTime/endTime are truncated to 20 chars before the DB write', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  let capturedUpdate = null;
  t.mock.method(User, 'findByIdAndUpdate', (id, update) => {
    capturedUpdate = update;
    return { select: () => ({ lean: async () => ({ providerProfile: {} }) }) };
  });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        availability: [{
          day: 'Monday',
          startTime: '09:00 AM' + 'x'.repeat(500),
          endTime: '05:00 PM' + 'y'.repeat(500)
        }]
      })
    });
    assert.equal(res.status, 200);
    const saved = capturedUpdate.$set['providerProfile.availability'][0];
    assert.equal(saved.startTime.length, 20);
    assert.equal(saved.endTime.length, 20);
  } finally {
    server.close();
  }
});

// ── GET /api/providers/me ──
// Nothing else in test/ exercises this route: providerProfile.test.js only
// unit-tests mapServicesForSave(), and PUT /me above never calls GET /me.
test('GET /me: unauthenticated request is rejected before any DB lookup', async (t) => {
  t.mock.method(User, 'findById', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId: null });
  try {
    const res = await fetch(`${base}/api/providers/me`);
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('GET /me: an account that no longer exists is a 404', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', () => ({ select: () => ({ lean: async () => null }) }));
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`);
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('GET /me: a signed-in user with no provider profile yet gets null, not a 500', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', () => ({ select: () => ({ lean: async () => ({ _id: userId }) }) }));
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data, { ok: true, providerProfile: null });
  } finally {
    server.close();
  }
});

test('GET /me: an existing profile round-trips as-is', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const providerProfile = { enabled: true, businessName: 'Dana\'s Studio', services: [] };
  t.mock.method(User, 'findById', () => ({ select: () => ({ lean: async () => ({ _id: userId, providerProfile }) }) }));
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/me`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data.providerProfile, providerProfile);
  } finally {
    server.close();
  }
});

// ── GET /api/providers/my-bookings ──
// Nothing else in test/ exercises this route: it's the provider-side list
// ProviderProfileEditor.jsx's "Upcoming bookings" panel reads.
test('GET /my-bookings: unauthenticated request is rejected before any DB lookup', async (t) => {
  t.mock.method(User, 'findById', () => { throw new Error('must not be reached'); });
  t.mock.method(ProviderBooking, 'find', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId: null });
  try {
    const res = await fetch(`${base}/api/providers/my-bookings`);
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('GET /my-bookings: queries by providerId, excludes cancelled, filters to today-or-later, and sorts by date/startTime', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', () => ({ select: () => ({ lean: async () => ({ _id: userId, providerProfile: { locationId: 'jerusalem' } }) }) }));
  let capturedQuery = null;
  let capturedSort = null;
  const bookings = [{ _id: new mongoose.Types.ObjectId(), date: '2026-12-01', startTime: '10:00 AM' }];
  t.mock.method(ProviderBooking, 'find', (query) => {
    capturedQuery = query;
    return {
      sort: (sortArg) => {
        capturedSort = sortArg;
        return { lean: async () => bookings };
      }
    };
  });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/my-bookings`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data.bookings, JSON.parse(JSON.stringify(bookings)));
    assert.equal(data.count, 1);
    assert.equal(capturedQuery.providerId, userId);
    assert.deepEqual(capturedQuery.status, { $ne: 'cancelled' });
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(capturedQuery.date.$gte), 'date.$gte must be a YYYY-MM-DD string');
    assert.deepEqual(capturedSort, { date: 1, startTime: 1 });
  } finally {
    server.close();
  }
});

test('GET /my-bookings: an account that no longer exists still resolves (falls back to the default location timezone) instead of 500ing', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', () => ({ select: () => ({ lean: async () => null }) }));
  t.mock.method(ProviderBooking, 'find', () => ({ sort: () => ({ lean: async () => [] }) }));
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/my-bookings`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data.bookings, []);
    assert.equal(data.count, 0);
  } finally {
    server.close();
  }
});

// ── GET /api/providers/:id ──
// providerSearch.test.js only covers the browse list (GET /); the single
// public-profile route (used by ProviderBookingView.jsx to load a provider
// before showing its services) has no coverage anywhere else.
test('GET /:id: a malformed provider id is rejected before any DB lookup', async (t) => {
  t.mock.method(User, 'findOne', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const res = await fetch(`${base}/api/providers/not-a-valid-id`);
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('GET /:id: an unknown or disabled provider is a 404', async (t) => {
  t.mock.method(User, 'findOne', () => ({ select: () => ({ lean: async () => null }) }));
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const res = await fetch(`${base}/api/providers/${new mongoose.Types.ObjectId()}`);
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('GET /:id: an enabled provider\'s inactive services are filtered out of the public response', async (t) => {
  const activeId = new mongoose.Types.ObjectId();
  const inactiveId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => ({
    select: () => ({
      lean: async () => ({
        _id: new mongoose.Types.ObjectId(),
        displayName: 'Dana',
        providerProfile: {
          businessName: 'Dana\'s Studio', bio: 'Haircuts', category: 'barber', locationId: 'jerusalem',
          services: [
            { _id: activeId, name: 'Haircut', duration: 30, price: 50, active: true },
            { _id: inactiveId, name: 'Retired service', duration: 30, price: 50, active: false }
          ]
        }
      })
    })
  }));
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const res = await fetch(`${base}/api/providers/${new mongoose.Types.ObjectId()}`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.provider.services.length, 1);
    assert.equal(data.provider.services[0]._id, activeId.toString());
  } finally {
    server.close();
  }
});

// ── GET /api/providers/:id/availability ──
test('GET /:id/availability: a malformed provider id is rejected before any DB lookup', async (t) => {
  t.mock.method(User, 'findOne', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const res = await fetch(`${base}/api/providers/not-a-valid-id/availability?date=2026-12-01&serviceId=${new mongoose.Types.ObjectId()}`);
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('GET /:id/availability: a malformed date is rejected before any DB lookup', async (t) => {
  t.mock.method(User, 'findOne', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    const res = await fetch(`${base}/api/providers/${id}/availability?date=not-a-date&serviceId=${new mongoose.Types.ObjectId()}`);
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('GET /:id/availability: a missing/malformed serviceId is rejected before any DB lookup', async (t) => {
  t.mock.method(User, 'findOne', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    const res = await fetch(`${base}/api/providers/${id}/availability?date=2026-12-01&serviceId=not-valid`);
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('GET /:id/availability: an unknown/disabled provider is a 404', async (t) => {
  t.mock.method(User, 'findOne', () => Promise.resolve(null));
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    const res = await fetch(`${base}/api/providers/${id}/availability?date=2026-12-01&serviceId=${new mongoose.Types.ObjectId()}`);
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('GET /:id/availability: a past date is rejected relative to the provider\'s own location timezone', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: new mongoose.Types.ObjectId(),
    providerProfile: { locationId: 'jerusalem', services: [{ _id: serviceId, name: 'Haircut', duration: 30, active: true }], availability: [] }
  }));
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    const res = await fetch(`${base}/api/providers/${id}/availability?date=2020-01-01&serviceId=${serviceId}`);
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('GET /:id/availability: a serviceId that does not belong to this provider (or is inactive) is a 404', async (t) => {
  const otherServiceId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: new mongoose.Types.ObjectId(),
    providerProfile: {
      locationId: 'jerusalem',
      services: [{ _id: otherServiceId, name: 'Haircut', duration: 30, active: false }],
      availability: []
    }
  }));
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    // A fixed far-future date, not "2026-12-01" — this test reaches the
    // route's own past-date check (unlike the other same-looking tests in
    // this file, which return before it via a mocked/invalid provider), so a
    // hardcoded date would silently start failing once real time passed it.
    const res = await fetch(`${base}/api/providers/${id}/availability?date=2099-12-01&serviceId=${otherServiceId}`);
    assert.equal(res.status, 404, 'an inactive service must not be bookable even if the id matches');
  } finally {
    server.close();
  }
});

// This route's outer catch already sanitizes the one failure it anticipates
// (computeAvailableSlots' Google-freebusy-check throw, hand-written with its
// own safe .message + .status — see the test for POST /:id/book's sync
// failure above for the analogous case). An UNEXPECTED error with no
// .status (e.g. a raw Mongo driver failure reading existing bookings) must
// not have its raw .message forwarded verbatim to this unauthenticated route.
test('GET /:id/availability: an unanticipated error with no .status (e.g. a raw Mongo driver failure) returns a generic message, not the raw error text', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: new mongoose.Types.ObjectId(),
    googleAccessToken: null,
    providerProfile: {
      locationId: 'jerusalem',
      services: [{ _id: serviceId, name: 'Haircut', duration: 30, active: true }],
      availability: [{ day: 'Monday', startTime: '09:00 AM', endTime: '11:00 AM' }]
    }
  }));
  t.mock.method(ProviderBooking, 'find', () => { throw new Error('MongoNetworkError: connection 3 to 10.0.0.2:27017 closed'); });
  const { server, base } = startApp(freshProviderRoutes());
  try {
    // A fixed far-future Monday, not "today" — using today's actual date
    // works only until real time passes the mocked 09:00-11:00 AM
    // availability window, at which point the route's own "don't offer an
    // already-started slot" filter (computeAvailableSlots, same-day branch)
    // empties `candidates` and returns before ever reaching the mocked
    // ProviderBooking.find() this test depends on throwing (see round 129's
    // task_progress.md note for the sibling case with a past-date check).
    const id = new mongoose.Types.ObjectId();
    const res = await fetch(`${base}/api/providers/${id}/availability?date=2099-12-07&serviceId=${serviceId}`);
    const data = await res.json();
    assert.equal(res.status, 500);
    assert.equal(data.error, 'שגיאה בטעינת הזמינות.');
    assert.doesNotMatch(data.error, /MongoNetworkError|10\.0\.0\.2|27017/);
  } finally {
    server.close();
  }
});

// ── POST /api/providers/:id/book ──
test('POST /:id/book: a missing guestName is rejected before any DB lookup', async (t) => {
  t.mock.method(User, 'findOne', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    const res = await fetch(`${base}/api/providers/${id}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: new mongoose.Types.ObjectId().toString(), date: '2026-12-01', startTime: '10:00 AM' })
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('POST /:id/book: an over-length guestNotes is rejected before any DB lookup', async (t) => {
  t.mock.method(User, 'findOne', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    const res = await fetch(`${base}/api/providers/${id}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serviceId: new mongoose.Types.ObjectId().toString(), date: '2026-12-01', startTime: '10:00 AM',
        guestName: 'Guest', guestNotes: 'x'.repeat(2001)
      })
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('POST /:id/book: an over-length guestEmail or guestPhone is rejected before any DB lookup', async (t) => {
  t.mock.method(User, 'findOne', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    const base_body = { serviceId: new mongoose.Types.ObjectId().toString(), date: '2026-12-01', startTime: '10:00 AM', guestName: 'Guest' };
    const resEmail = await fetch(`${base}/api/providers/${id}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base_body, guestEmail: 'x'.repeat(201) })
    });
    assert.equal(resEmail.status, 400);
    const resPhone = await fetch(`${base}/api/providers/${id}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base_body, guestPhone: 'x'.repeat(51) })
    });
    assert.equal(resPhone.status, 400);
  } finally {
    server.close();
  }
});

test('POST /:id/book: an unknown/disabled provider is a 404', async (t) => {
  t.mock.method(User, 'findOne', () => Promise.resolve(null));
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    const res = await fetch(`${base}/api/providers/${id}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: new mongoose.Types.ObjectId().toString(), date: '2026-12-01', startTime: '10:00 AM', guestName: 'Guest' })
    });
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('POST /:id/book: a slot that is no longer available is a 409, not a silent booking', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: new mongoose.Types.ObjectId(),
    googleAccessToken: null,
    schedule: {},
    providerProfile: {
      locationId: 'jerusalem',
      // Monday 2099-12-07 (fixed far-future date, not "today" — see providerRoutesValidation.test.js
      // round-150/153 note) availability 09:00-09:30 only — the client asks for 10:00, which can't match.
      services: [{ _id: serviceId, name: 'Haircut', duration: 30, active: true }],
      availability: [{ day: 'Monday', startTime: '09:00 AM', endTime: '09:30 AM' }]
    }
  }));
  t.mock.method(ProviderBooking, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  const createMock = t.mock.method(ProviderBooking, 'create', () => { throw new Error('must not create a booking for an unavailable slot'); });

  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    const res = await fetch(`${base}/api/providers/${id}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: serviceId.toString(), date: '2099-12-07', startTime: '10:00 AM', guestName: 'Guest' })
    });
    assert.equal(res.status, 409);
    assert.equal(createMock.mock.callCount(), 0);
  } finally {
    server.close();
  }
});

// ── winsOverlapRace: deterministic resolution for the post-insert overlap recheck ──
// Two different-duration services can slice to different startTimes, so the
// unique providerId+date+startTime index alone can't stop two concurrent
// bookings from overlapping. Without a deterministic, whole-group resolution,
// two requests that both insert before either runs its recheck would each see
// only the other as "the" conflict and both self-delete, losing the slot
// entirely instead of leaving exactly one booking standing.
test('winsOverlapRace: a booking with a later createdAt than its overlapping conflict loses', () => {
  const selfId = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  const wins = winsOverlapRace(
    { _id: selfId, createdAt: new Date('2026-01-01T00:00:01.000Z'), start: 600, end: 630 },
    [{ _id: otherId, createdAt: new Date('2026-01-01T00:00:00.000Z'), start: 600, end: 630 }]
  );
  assert.equal(wins, false, 'the booking created after its conflict must be the one that self-deletes');
});

test('winsOverlapRace: a booking with an earlier createdAt than its overlapping conflict wins (survives)', () => {
  const selfId = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  const wins = winsOverlapRace(
    { _id: selfId, createdAt: new Date('2026-01-01T00:00:00.000Z'), start: 600, end: 630 },
    [{ _id: otherId, createdAt: new Date('2026-01-01T00:00:01.000Z'), start: 600, end: 630 }]
  );
  assert.equal(wins, true, 'the booking created before its conflict must not self-delete');
});

test('winsOverlapRace: a tie on createdAt is broken by _id, and both sides of the comparison agree', () => {
  const idA = new mongoose.Types.ObjectId('000000000000000000000001');
  const idB = new mongoose.Types.ObjectId('000000000000000000000002');
  const sameInstant = new Date('2026-01-01T00:00:00.000Z');

  const aWins = winsOverlapRace(
    { _id: idA, createdAt: sameInstant, start: 600, end: 630 },
    [{ _id: idB, createdAt: sameInstant, start: 600, end: 630 }]
  );
  const bWins = winsOverlapRace(
    { _id: idB, createdAt: sameInstant, start: 600, end: 630 },
    [{ _id: idA, createdAt: sameInstant, start: 600, end: 630 }]
  );

  assert.notEqual(aWins, bWins, 'exactly one side of a tied race must win so exactly one booking survives');
  assert.equal(bWins, false, 'the larger _id loses the tiebreak (smaller _id wins)');
});

test('winsOverlapRace: a booking with no overlapping others always wins, regardless of createdAt', () => {
  const selfId = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  const wins = winsOverlapRace(
    { _id: selfId, createdAt: new Date('2026-01-01T00:00:05.000Z'), start: 600, end: 630 },
    [{ _id: otherId, createdAt: new Date('2026-01-01T00:00:00.000Z'), start: 700, end: 730 }]
  );
  assert.equal(wins, true, 'bookings that never overlap in time must never affect each other\'s outcome');
});

// A overlaps B, B overlaps C, but A and C do not overlap each other — a chain,
// not a clique. B (youngest-conflicting... here oldest wins, so B loses to A)
// must lose, but C — once B is gone — never actually conflicted with anyone
// that survives, so C must win too. A pairwise-only check (resolving each
// candidate only against its own *direct* overlaps) gets this wrong: C's
// recheck can still see B as a live conflict (B hasn't self-deleted yet) and
// wrongly concludes it must lose as well, leaving the provider with only A
// booked instead of both A and C.
test('winsOverlapRace: a 3-way overlap chain (A-B, B-C, not A-C) keeps both ends and drops only the middle', () => {
  const idA = new mongoose.Types.ObjectId('000000000000000000000001');
  const idB = new mongoose.Types.ObjectId('000000000000000000000002');
  const idC = new mongoose.Types.ObjectId('000000000000000000000003');
  const a = { _id: idA, createdAt: new Date('2026-01-01T00:00:00.000Z'), start: 540, end: 600 }; // 09:00-10:00
  const b = { _id: idB, createdAt: new Date('2026-01-01T00:00:01.000Z'), start: 570, end: 630 }; // 09:30-10:30, overlaps A and C
  const c = { _id: idC, createdAt: new Date('2026-01-01T00:00:02.000Z'), start: 600, end: 660 }; // 10:00-11:00

  assert.equal(winsOverlapRace(a, [b, c]), true, 'the oldest booking in the chain must survive');
  assert.equal(winsOverlapRace(b, [a, c]), false, 'the middle booking, conflicting with both ends, must lose');
  assert.equal(winsOverlapRace(c, [a, b]), true, 'the newest booking must survive once the middle is excluded — it never conflicted with the survivor');
});

test('POST /:id/book: a booking that slips in between the availability read and this request\'s own insert — the later-created one self-deletes with a 409', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  const providerId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: providerId,
    googleAccessToken: null,
    schedule: {},
    providerProfile: {
      locationId: 'jerusalem',
      services: [{ _id: serviceId, name: 'Massage', duration: 45, active: true }],
      availability: [{ day: 'Monday', startTime: '09:00 AM', endTime: '11:00 AM' }]
    }
  }));
  // A conflicting booking that overlaps the requested 09:00-09:45 AM slot but
  // wasn't there yet when computeAvailableSlots read the DB (1st find() call
  // below returns nothing, so 09:00 AM is offered as free) — only landing by
  // the time the post-insert recheck runs (2nd find() call). Different
  // startTime/duration than this request, so the unique index never caught it.
  // Date fixed far in the future (still a Monday), not "today" — using
  // today's real date makes the route's own same-day "don't offer an
  // already-started slot" filter eventually swallow the whole 09:00-11:00 AM
  // window as real time passes it, which empties `candidates` before the
  // route ever reaches find() at all (see providerRoutesValidation.test.js's
  // "unexpected error" test fix in task_progress.md round 150 for the same
  // class of bug).
  const conflictingOther = {
    _id: new mongoose.Types.ObjectId(),
    startTime: '09:15 AM',
    endTime: '09:45 AM',
    createdAt: new Date('2099-12-07T09:00:00.000Z')
  };
  let findCallCount = 0;
  t.mock.method(ProviderBooking, 'find', () => {
    findCallCount += 1;
    const rows = findCallCount === 1 ? [] : [conflictingOther];
    return { select: () => ({ lean: async () => rows }) };
  });
  const createdBooking = {
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date('2099-12-07T09:00:01.000Z'), // after the conflict above
  };
  t.mock.method(ProviderBooking, 'create', () => Promise.resolve(createdBooking));
  const deleteMock = t.mock.method(ProviderBooking, 'deleteOne', () => Promise.resolve({ deletedCount: 1 }));

  const { server, base } = startApp(freshProviderRoutes());
  try {
    const res = await fetch(`${base}/api/providers/${providerId}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: serviceId.toString(), date: '2099-12-07', startTime: '09:00 AM', guestName: 'Guest' })
    });
    assert.equal(res.status, 409);
    assert.equal(findCallCount, 2, 'expected one find() for availability and one for the post-insert overlap recheck');
    assert.equal(deleteMock.mock.callCount(), 1, 'the losing (later-created) booking must delete itself');
    assert.equal(deleteMock.mock.calls[0].arguments[0]._id, createdBooking._id, 'it must delete its own document, not the conflicting one');
  } finally {
    server.close();
  }
});

// ── withProviderDateLock: the in-process mutex closing winsOverlapRace's
// residual check-then-act race (see providerRoutes.js' comment above it).
// Two requests for different, overlapping startTimes can both insert (the
// unique index only blocks an exact-startTime dupe) and then each run their
// own "read other bookings, decide" step — without serializing that window,
// each one's query can run before the other's row is visible, so each sees a
// world without its rival and both survive. These tests cover the lock
// primitive directly; the test below this one drives it through the real
// HTTP route with two actually-concurrent requests. ──
test('withProviderDateLock: a second call for the same key does not start until the first finishes', async () => {
  const order = [];
  const first = withProviderDateLock('p1:2026-12-07', async () => {
    order.push('first-start');
    await new Promise(resolve => setTimeout(resolve, 20));
    order.push('first-end');
    return 'first';
  });
  const second = withProviderDateLock('p1:2026-12-07', async () => {
    order.push('second-start');
    return 'second';
  });
  const results = await Promise.all([first, second]);
  assert.deepEqual(results, ['first', 'second']);
  assert.deepEqual(order, ['first-start', 'first-end', 'second-start'], 'the second callback must not run until the first has fully finished');
});

test('withProviderDateLock: different keys run concurrently, not serialized against each other', async () => {
  const order = [];
  const a = withProviderDateLock('pA:2026-12-07', async () => {
    order.push('a-start');
    await new Promise(resolve => setTimeout(resolve, 20));
    order.push('a-end');
  });
  const b = withProviderDateLock('pB:2026-12-07', async () => {
    order.push('b-start');
  });
  await Promise.all([a, b]);
  // b (a different key) must be free to start and finish while a is still
  // mid-flight, not queued behind it.
  assert.deepEqual(order, ['a-start', 'b-start', 'a-end']);
});

test('withProviderDateLock: the lock is released even when the callback throws, so a queued call still proceeds', async () => {
  const key = 'p2:2026-12-07';
  await assert.rejects(
    withProviderDateLock(key, async () => { throw new Error('boom'); }),
    /boom/
  );
  // If the failed call had left the lock held, this would hang forever.
  const result = await withProviderDateLock(key, async () => 'after-failure');
  assert.equal(result, 'after-failure');
});

// End-to-end: drives the real route with two genuinely concurrent requests
// for different, overlapping startTimes (09:30 AM 30-min vs 09:45 AM 45-min
// both slice validly from a 09:00-11:00 AM availability window, and
// 09:45-10:30 overlaps 09:30-10:00), reproducing the exact inversion that
// makes the un-serialized recheck unsafe: Mongoose's timestamps:true sets
// createdAt client-side the moment ProviderBooking.create() is *called* —
// before the write round-trips to Mongo — so a request whose createdAt ends
// up logically earlier can still have its actual commit (and so its
// visibility to the OTHER request's recheck query) land later, if its own
// round-trip just happens to take longer. Modeled directly below: the 09:30
// request is given the earlier createdAt but the slower commit, the 09:45
// request the later createdAt but the faster commit. Without serializing
// the create()+recheck window per provider+date, that is enough for BOTH
// requests' own recheck to end up blind to the other (one because the
// other hasn't committed yet, the other because it only sees a "younger"
// sibling and still counts itself as older) and both self-report success —
// a real double-booking the unique index never catches (different
// startTimes). The lock's job is to make every request's createdAt land in
// the same order as its create()+recheck actually runs, which removes the
// inversion; this test fails (both 200, two surviving rows) if the lock in
// providerRoutes.js is bypassed — confirmed while writing this fix.
test('POST /:id/book: two concurrent requests for different, overlapping startTimes — exactly one survives, not both', async (t) => {
  const serviceAId = new mongoose.Types.ObjectId(); // 30-minute service, 09:30 AM
  const serviceBId = new mongoose.Types.ObjectId(); // 45-minute service, 09:45 AM
  const providerId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: providerId,
    googleAccessToken: null,
    schedule: {},
    scheduleRevision: 0,
    providerProfile: {
      locationId: 'jerusalem',
      services: [
        { _id: serviceAId, name: '30min', duration: 30, active: true },
        { _id: serviceBId, name: '45min', duration: 45, active: true }
      ],
      availability: [{ day: 'Monday', startTime: '09:00 AM', endTime: '11:00 AM' }]
    }
  }));

  // In-memory stand-in for the ProviderBooking collection shared by both
  // concurrent requests — this is what actually exercises whether the lock
  // serializes their create()+recheck windows against each other.
  const store = [];
  t.mock.method(ProviderBooking, 'find', (query) => ({
    select: () => ({
      lean: async () => store
        .filter(b => !query._id || b._id.toString() !== query._id.$ne.toString())
        .map(b => ({ _id: b._id, startTime: b.startTime, endTime: b.endTime, createdAt: b.createdAt }))
    })
  }));
  t.mock.method(ProviderBooking, 'create', async (doc) => {
    // 09:30 AM: earlier createdAt, slower commit. 09:45 AM: later createdAt,
    // faster commit — the inversion described above.
    const createdAt = doc.startTime === '09:30 AM' ? new Date(2099, 11, 7, 9, 0, 0) : new Date(2099, 11, 7, 9, 0, 5);
    const delay = doc.startTime === '09:30 AM' ? 20 : 3;
    await new Promise(resolve => setTimeout(resolve, delay));
    const record = { _id: new mongoose.Types.ObjectId(), ...doc, createdAt };
    store.push(record);
    return record;
  });
  t.mock.method(ProviderBooking, 'deleteOne', async ({ _id }) => {
    const idx = store.findIndex(b => b._id.toString() === _id.toString());
    if (idx !== -1) store.splice(idx, 1);
    return { deletedCount: idx !== -1 ? 1 : 0 };
  });
  t.mock.method(ProviderBooking, 'findOneAndUpdate', async (filter, update) => {
    const record = store.find(b => b._id.toString() === filter._id.toString());
    if (!record || record.status !== filter.status) return null;
    Object.assign(record, update.$set);
    return { ...record, toObject() { return { _id: record._id, status: record.status }; } };
  });
  t.mock.method(User, 'updateOne', () => Promise.resolve({ matchedCount: 1 }));

  const { server, base } = startApp(freshProviderRoutes());
  try {
    // Date fixed far in the future (still a Monday), not "today" — see the
    // comment on the sibling test above for why a real-today date drifts
    // this test into failure once real time passes the mocked availability
    // window.
    const book = (serviceId, startTime, guestName) => fetch(`${base}/api/providers/${providerId}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: serviceId.toString(), date: '2099-12-07', startTime, guestName })
    });
    const [resA, resB] = await Promise.all([
      book(serviceAId, '09:30 AM', 'Guest A'),
      book(serviceBId, '09:45 AM', 'Guest B')
    ]);
    const statuses = [resA.status, resB.status].sort();
    assert.deepEqual(statuses, [200, 409], 'exactly one of the two overlapping requests must succeed, the other must be refused with a 409');
    assert.equal(store.length, 1, 'exactly one booking document must survive the race — not both (double-booked) and not neither (slot lost entirely)');
  } finally {
    server.close();
  }
});

// A booking's "Today" schedule-mirror decision must come from the PROVIDER's
// own location timezone (see providerRoutes.js' providerTodayDayName), not
// server.js's generic getTodayDayName() app helper — that one resolves from
// the *requesting* visitor's own timezone (server.js's request-scoped
// AsyncLocalStorage), which is right for a user managing their own schedule
// but wrong for an anonymous guest, in any timezone, booking a provider
// elsewhere. This test fakes "now" to a real instant that is Monday in
// Asia/Jerusalem, and deliberately lies via the getTodayDayName stub with a
// different day — the push must still land in schedule.Today, proving the
// route never consults that stub for this decision.
test('POST /:id/book: a successful booking\'s "Today" push is decided by the provider\'s own location timezone, not the getTodayDayName app helper', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  const providerId = new mongoose.Types.ObjectId();
  // 2026-12-07T08:00:00Z = 10:00 AM in Asia/Jerusalem (UTC+2 in December),
  // which is Monday Dec 7 — the exact day being booked.
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T08:00:00Z').getTime() });
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: providerId,
    googleAccessToken: null,
    schedule: {},
    scheduleRevision: 0,
    providerProfile: {
      locationId: 'jerusalem',
      services: [{ _id: serviceId, name: 'Haircut', duration: 30, active: true }],
      availability: [{ day: 'Monday', startTime: '09:00 AM', endTime: '11:00 AM' }]
    }
  }));
  t.mock.method(ProviderBooking, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  const createdBooking = {
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date('2026-12-07T08:00:01.000Z'),
    day: 'Monday',
    status: 'processing'
  };
  t.mock.method(ProviderBooking, 'create', () => Promise.resolve(createdBooking));
  // The final confirm step is now an atomic findOneAndUpdate conditioned on
  // status still being 'processing' (not a plain createdBooking.save()) —
  // see the lost-update race fix in providerRoutes.js. The mock returns a
  // document with the fields the response relies on (toObject()).
  const confirmMock = t.mock.method(ProviderBooking, 'findOneAndUpdate', async (filter, update) => {
    assert.deepEqual(filter, { _id: createdBooking._id, status: 'processing' });
    return {
      ...createdBooking,
      ...update.$set,
      toObject() { return { _id: createdBooking._id, status: update.$set.status }; }
    };
  });
  const updateOneMock = t.mock.method(User, 'updateOne', () => Promise.resolve({ matchedCount: 1 }));

  // Deliberately wrong day — if the route ever fell back to consulting this,
  // the "Today" push below would not happen and the test would fail.
  const { server, base } = startApp(freshProviderRoutes(), { getTodayDayName: () => 'Wednesday' });
  try {
    const res = await fetch(`${base}/api/providers/${providerId}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: serviceId.toString(), date: '2026-12-07', startTime: '10:00 AM', guestName: 'Guest' })
    });
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(updateOneMock.mock.callCount(), 1);
    const [, update] = updateOneMock.mock.calls[0].arguments;
    assert.ok(update.$push['schedule.Monday'], 'the booked day itself must always be pushed');
    assert.ok(update.$push['schedule.Today'], 'the provider\'s own location timezone (Asia/Jerusalem) says today is Monday, so schedule.Today must be pushed even though the getTodayDayName stub lies with a different day');
  } finally {
    server.close();
    mock.timers.reset();
  }
});

// This route is reachable by anonymous booking guests with no account of
// their own. Its outer catch already sanitizes the specific failures it
// anticipates (the Google Calendar sync failure above gets a hand-written
// safe .message + .status; same for the schedule-push race and the
// stale-slot/concurrent-cancel checks elsewhere in this file) — but an
// UNEXPECTED error with no .status of its own (e.g. a raw Mongo driver
// failure on the final confirm update) must not have its raw .message
// forwarded verbatim, since that text can carry internal
// hostnames/ports/driver details straight to an anonymous visitor.
test('POST /:id/book: an unanticipated error with no .status (e.g. a raw Mongo driver failure) returns a generic message, not the raw error text', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  const providerId = new mongoose.Types.ObjectId();
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T08:00:00Z').getTime() });
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: providerId,
    googleAccessToken: null,
    schedule: {},
    scheduleRevision: 0,
    providerProfile: {
      locationId: 'jerusalem',
      services: [{ _id: serviceId, name: 'Haircut', duration: 30, active: true }],
      availability: [{ day: 'Monday', startTime: '09:00 AM', endTime: '11:00 AM' }]
    }
  }));
  t.mock.method(ProviderBooking, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  const createdBooking = { _id: new mongoose.Types.ObjectId(), day: 'Monday', createdAt: new Date('2026-12-07T08:00:01.000Z') };
  t.mock.method(ProviderBooking, 'create', () => Promise.resolve(createdBooking));
  t.mock.method(ProviderBooking, 'findOneAndUpdate', async () => {
    throw new Error('MongoNetworkError: connection 7 to 10.0.0.9:27017 closed');
  });
  const deleteMock = t.mock.method(ProviderBooking, 'deleteOne', () => Promise.resolve({ deletedCount: 1 }));
  t.mock.method(User, 'updateOne', () => Promise.resolve({ matchedCount: 1 }));

  const { server, base } = startApp(freshProviderRoutes());
  try {
    const res = await fetch(`${base}/api/providers/${providerId}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: serviceId.toString(), date: '2026-12-07', startTime: '10:00 AM', guestName: 'Guest' })
    });
    const data = await res.json();
    assert.equal(res.status, 500);
    assert.equal(data.error, 'שגיאה ביצירת ההזמנה.');
    assert.doesNotMatch(data.error, /MongoNetworkError|10\.0\.0\.9|27017/);
    assert.equal(deleteMock.mock.callCount(), 1, 'the half-created booking document must still be rolled back');
  } finally {
    server.close();
    mock.timers.reset();
  }
});

// Regression test: the cache-sync step (mirrors the schedule push into
// server.js' in-memory getUserSchedule() cache) runs AFTER the booking is
// already committed as 'confirmed', with the schedule push landed in Mongo
// and (when applicable) a real Google Calendar event inserted. It used to
// run unwrapped, so a throw from it (e.g. the auto-vivifying
// getUserSchedule() app helper itself throwing on a cold cache entry) fell
// into this route's outer catch — which unconditionally deletes the booking
// document and any synced Google Calendar event, destroying an
// already-successful booking over nothing more than a cache-sync hiccup.
// See the try/catch this test guards in providerRoutes.js.
test('POST /:id/book: a cache-sync failure after the booking is already confirmed does not roll back the real booking', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  const providerId = new mongoose.Types.ObjectId();
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T08:00:00Z').getTime() });
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: providerId,
    googleAccessToken: null,
    schedule: {},
    scheduleRevision: 0,
    providerProfile: {
      locationId: 'jerusalem',
      services: [{ _id: serviceId, name: 'Haircut', duration: 30, active: true }],
      availability: [{ day: 'Monday', startTime: '09:00 AM', endTime: '11:00 AM' }]
    }
  }));
  t.mock.method(ProviderBooking, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  const createdBooking = {
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date('2026-12-07T08:00:01.000Z'),
    day: 'Monday',
    status: 'processing'
  };
  t.mock.method(ProviderBooking, 'create', () => Promise.resolve(createdBooking));
  t.mock.method(ProviderBooking, 'findOneAndUpdate', async (filter, update) => ({
    ...createdBooking,
    ...update.$set,
    toObject() { return { _id: createdBooking._id, status: update.$set.status }; }
  }));
  const deleteOneMock = t.mock.method(ProviderBooking, 'deleteOne', async () => ({}));
  t.mock.method(User, 'updateOne', () => Promise.resolve({ matchedCount: 1 }));

  const getUserSchedule = () => { throw new Error('simulated cache accessor failure'); };
  const { server, base } = startApp(freshProviderRoutes(), { getUserSchedule });
  try {
    const res = await fetch(`${base}/api/providers/${providerId}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: serviceId.toString(), date: '2026-12-07', startTime: '10:00 AM', guestName: 'Guest' })
    });
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.ok, true, 'the already-successful booking must not be reported as failed just because the cache sync hiccuped');
    assert.equal(deleteOneMock.mock.callCount(), 0, 'an already-confirmed booking must never be deleted over a cache-sync hiccup');
  } finally {
    server.close();
    mock.timers.reset();
  }
});

// Neither test above ever reaches these two failure branches: the schedule
// push's own optimistic-concurrency check (saveResult.matchedCount === 0,
// i.e. the provider's schedule changed between the availability read and
// this write), and a Google Calendar sync failure after the schedule push
// already landed. Both must undo whatever already happened (the booking
// document, and — for the second — the schedule push too) rather than
// leaving an orphaned booking/schedule entry with no calendar event. Without
// coverage, a regression that skipped either rollback would pass every
// other test in this suite.
test('POST /:id/book: the schedule push losing its optimistic-concurrency race deletes the booking and surfaces a 409', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  const providerId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: providerId,
    googleAccessToken: null,
    schedule: {},
    scheduleRevision: 0,
    providerProfile: {
      locationId: 'jerusalem',
      services: [{ _id: serviceId, name: 'Haircut', duration: 30, active: true }],
      availability: [{ day: 'Monday', startTime: '09:00 AM', endTime: '11:00 AM' }]
    }
  }));
  t.mock.method(ProviderBooking, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  // Date fixed far in the future (still a Monday), not "today" — a real
  // today's date drifts this test into failure once real time passes the
  // mocked 09:00-11:00 AM availability window (see the sibling tests above
  // for the same class of bug).
  const createdBooking = { _id: new mongoose.Types.ObjectId(), day: 'Monday', createdAt: new Date('2099-12-07T09:00:00.000Z') };
  t.mock.method(ProviderBooking, 'create', () => Promise.resolve(createdBooking));
  const deleteMock = t.mock.method(ProviderBooking, 'deleteOne', () => Promise.resolve({ deletedCount: 1 }));
  // The provider's schedule changed (another write bumped scheduleRevision)
  // between the availability read and this push, so the conditional update
  // below matches nothing.
  const updateOneMock = t.mock.method(User, 'updateOne', () => Promise.resolve({ matchedCount: 0 }));

  const { server, base } = startApp(freshProviderRoutes());
  try {
    const res = await fetch(`${base}/api/providers/${providerId}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: serviceId.toString(), date: '2099-12-07', startTime: '09:00 AM', guestName: 'Guest' })
    });
    const data = await res.json();
    assert.equal(res.status, 409);
    assert.match(data.error, /לוח הזמנים של נותן השירות השתנה/);
    assert.equal(updateOneMock.mock.callCount(), 1, 'only the one failed push — no rollback pull is needed since nothing was ever persisted');
    assert.equal(deleteMock.mock.callCount(), 1, 'the orphaned booking document must be deleted, never left dangling with no schedule entry');
    assert.equal(deleteMock.mock.calls[0].arguments[0]._id, createdBooking._id);
  } finally {
    server.close();
  }
});

test('POST /:id/book: a Google Calendar sync failure after the schedule push already landed rolls back both the push and the booking', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  const providerId = new mongoose.Types.ObjectId();
  // Pin "today" to a Wednesday before the booked Monday (not the day being
  // booked, and not in the past relative to it) so the schedule.Today
  // push never fires (the rollback pull always includes Today) — without this, the test
  // only passed by coincidence on real-world days that weren't Monday in
  // Asia/Jerusalem.
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T08:00:00Z').getTime() });
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: providerId,
    googleAccessToken: 'tok-provider',
    schedule: {},
    scheduleRevision: 0,
    providerProfile: {
      locationId: 'jerusalem',
      services: [{ _id: serviceId, name: 'Haircut', duration: 30, active: true }],
      availability: [{ day: 'Monday', startTime: '09:00 AM', endTime: '11:00 AM' }]
    }
  }));
  t.mock.method(ProviderBooking, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  // The provider has Google connected, so computeAvailableSlots' own
  // freebusy cross-check must be stubbed too — otherwise it throws its own
  // 502 ("can't check the provider's Google Calendar") before this test
  // ever reaches the sync-failure branch it's actually targeting.
  t.mock.method(mutualAvailability, 'getFreeBusyForDay', async () => []);
  const createdBooking = { _id: new mongoose.Types.ObjectId(), day: 'Monday', createdAt: new Date('2026-12-07T09:00:00.000Z') };
  t.mock.method(ProviderBooking, 'create', () => Promise.resolve(createdBooking));
  const deleteMock = t.mock.method(ProviderBooking, 'deleteOne', () => Promise.resolve({ deletedCount: 1 }));
  const updateOneMock = t.mock.method(User, 'updateOne', () => Promise.resolve({ matchedCount: 1 }));

  const { server, base } = startApp(freshProviderRoutes(), {
    syncEventToGoogleCalendar: async () => ({ success: false, error: 'Quota exceeded' })
  });
  try {
    const res = await fetch(`${base}/api/providers/${providerId}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: serviceId.toString(), date: '2026-12-07', startTime: '09:00 AM', guestName: 'Guest' })
    });
    const data = await res.json();
    assert.equal(res.status, 502);
    assert.match(data.error, /הוספה ליומן Google נכשלה/);
    // Regression: syncEventToGoogleCalendar's raw error ("Quota exceeded" here,
    // but in production a real googleapis/OAuth failure whose .message can
    // name the provider's internal Google Cloud project number or a
    // console.developers.google.com link) must never reach this response —
    // this route is reachable by anonymous booking guests with no account of
    // their own, unlike mutualRoutes.js's authenticated /confirm route whose
    // analogous freebusy-check leak was already fixed. The raw reason still
    // belongs in the server-side log only.
    assert.doesNotMatch(data.error, /Quota exceeded/);
    assert.equal(updateOneMock.mock.callCount(), 2, '1 successful push + 1 rollback pull undoing it');
    assert.deepEqual(updateOneMock.mock.calls[1].arguments[1], { $pull: { 'schedule.Monday': { providerBookingId: createdBooking._id.toString() }, 'schedule.Today': { providerBookingId: createdBooking._id.toString() } } });
    assert.equal(deleteMock.mock.callCount(), 1, 'the booking document must still be deleted even though the failure happened after the push');
    assert.equal(deleteMock.mock.calls[0].arguments[0]._id, createdBooking._id);
  } finally {
    server.close();
    mock.timers.reset();
  }
});

// Regression test for the lost-update race fixed alongside
// POST /bookings/:id/cancel's own atomic update: a cancel can land on this
// exact document between this request's schedule push/Google sync and its
// final confirm. Before the fix, the confirm step was a plain
// createdBooking.status = 'confirmed'; await createdBooking.save(), which
// would silently resurrect the just-cancelled booking as confirmed with no
// check on its current status. Simulated here by having the mocked
// findOneAndUpdate (conditioned on status still being 'processing') return
// null, exactly as the real driver would once a concurrent cancel has
// already flipped the document to 'cancelled'.
test('POST /:id/book: a concurrent cancel winning the race before this request\'s own confirm step rolls back the schedule push instead of resurrecting the booking as confirmed', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  const providerId = new mongoose.Types.ObjectId();
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T08:00:00Z').getTime() });
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: providerId,
    googleAccessToken: null, // no Google sync in play — isolates the status-race fix itself
    schedule: {},
    scheduleRevision: 0,
    providerProfile: {
      locationId: 'jerusalem',
      services: [{ _id: serviceId, name: 'Haircut', duration: 30, active: true }],
      availability: [{ day: 'Monday', startTime: '09:00 AM', endTime: '11:00 AM' }]
    }
  }));
  t.mock.method(ProviderBooking, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  const createdBooking = { _id: new mongoose.Types.ObjectId(), day: 'Monday', createdAt: new Date('2026-12-07T09:00:00.000Z'), status: 'processing' };
  t.mock.method(ProviderBooking, 'create', () => Promise.resolve(createdBooking));
  const deleteMock = t.mock.method(ProviderBooking, 'deleteOne', () => Promise.resolve({ deletedCount: 1 }));
  const updateOneMock = t.mock.method(User, 'updateOne', () => Promise.resolve({ matchedCount: 1 }));
  // A concurrent POST /bookings/:id/cancel already committed its own atomic
  // update, flipping this document to 'cancelled' — so the confirm's filter
  // (status: 'processing') no longer matches.
  const confirmMock = t.mock.method(ProviderBooking, 'findOneAndUpdate', async (filter) => {
    assert.deepEqual(filter, { _id: createdBooking._id, status: 'processing' });
    return null;
  });

  const { server, base } = startApp(freshProviderRoutes());
  try {
    const res = await fetch(`${base}/api/providers/${providerId}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: serviceId.toString(), date: '2026-12-07', startTime: '09:00 AM', guestName: 'Guest' })
    });
    const data = await res.json();
    assert.equal(res.status, 409, JSON.stringify(data));
    assert.match(data.error, /בוטלה/);
    assert.equal(confirmMock.mock.callCount(), 1);
    assert.equal(updateOneMock.mock.callCount(), 2, '1 successful push + 1 rollback pull undoing it, since the confirm never committed');
    assert.deepEqual(updateOneMock.mock.calls[1].arguments[1], { $pull: { 'schedule.Monday': { providerBookingId: createdBooking._id.toString() }, 'schedule.Today': { providerBookingId: createdBooking._id.toString() } } });
    assert.equal(deleteMock.mock.callCount(), 1, 'the booking document must still be removed rather than left confirmed with no corresponding calendar event');
    assert.equal(deleteMock.mock.calls[0].arguments[0]._id, createdBooking._id);
  } finally {
    server.close();
    mock.timers.reset();
  }
});

test('POST /:id/book: a past date is rejected relative to the provider\'s own location timezone', async (t) => {
  const serviceId = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findOne', () => Promise.resolve({
    _id: new mongoose.Types.ObjectId(),
    providerProfile: { locationId: 'jerusalem', services: [{ _id: serviceId, name: 'Haircut', duration: 30, active: true }], availability: [] }
  }));
  const { server, base } = startApp(freshProviderRoutes());
  try {
    const id = new mongoose.Types.ObjectId();
    const res = await fetch(`${base}/api/providers/${id}/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceId: serviceId.toString(), date: '2020-01-01', startTime: '10:00 AM', guestName: 'Guest' })
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

// ── POST /api/providers/bookings/:id/cancel ──
test('POST /bookings/:id/cancel: unauthenticated request is rejected', async (t) => {
  t.mock.method(ProviderBooking, 'findById', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId: null });
  try {
    const res = await fetch(`${base}/api/providers/bookings/${new mongoose.Types.ObjectId()}/cancel`, { method: 'POST' });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('POST /bookings/:id/cancel: a malformed booking id is a 400', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(ProviderBooking, 'findById', () => { throw new Error('must not be reached'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/bookings/not-a-valid-id/cancel`, { method: 'POST' });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('POST /bookings/:id/cancel: a non-existent booking is a 404', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  t.mock.method(ProviderBooking, 'findById', () => Promise.resolve(null));
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/bookings/${new mongoose.Types.ObjectId()}/cancel`, { method: 'POST' });
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('POST /bookings/:id/cancel: a user who is neither the provider nor the booking guest is refused with 403', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const booking = {
    providerId: new mongoose.Types.ObjectId(),
    bookedByUserId: new mongoose.Types.ObjectId(),
    status: 'confirmed'
  };
  t.mock.method(ProviderBooking, 'findById', () => Promise.resolve(booking));
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/bookings/${new mongoose.Types.ObjectId()}/cancel`, { method: 'POST' });
    assert.equal(res.status, 403);
  } finally {
    server.close();
  }
});

test('POST /bookings/:id/cancel: cancelling an already-cancelled booking is idempotent, not an error', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const booking = { providerId: userId, bookedByUserId: null, status: 'cancelled' };
  t.mock.method(ProviderBooking, 'findById', () => Promise.resolve(booking));
  // The atomic cancel update's own filter (status: { $ne: 'cancelled' }) is
  // what makes this idempotent now — a document already 'cancelled' doesn't
  // match it, so the mock returns null exactly as the real driver would.
  t.mock.method(ProviderBooking, 'findOneAndUpdate', async (filter) => {
    assert.deepEqual(filter.status, { $ne: 'cancelled' });
    return null;
  });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/bookings/${new mongoose.Types.ObjectId()}/cancel`, { method: 'POST' });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.alreadyCancelled, true);
  } finally {
    server.close();
  }
});

test('POST /bookings/:id/cancel: the booking\'s own provider can cancel a processing (not-yet-confirmed) booking', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bookingId = new mongoose.Types.ObjectId();
  const booking = { _id: bookingId, providerId: userId, bookedByUserId: null, status: 'processing' };
  t.mock.method(ProviderBooking, 'findById', () => Promise.resolve(booking));
  const updateMock = t.mock.method(ProviderBooking, 'findOneAndUpdate', async () => ({ ...booking, status: 'processing' }));
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/bookings/${new mongoose.Types.ObjectId()}/cancel`, { method: 'POST' });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(updateMock.mock.callCount(), 1);
    assert.deepEqual(updateMock.mock.calls[0].arguments[0], { _id: bookingId, status: { $ne: 'cancelled' } });
    assert.deepEqual(updateMock.mock.calls[0].arguments[1], { $set: { status: 'cancelled', activeSlot: false } });
  } finally {
    server.close();
  }
});

test('POST /bookings/:id/cancel: the guest who made the booking (bookedByUserId) can cancel it even though they are not the provider', async (t) => {
  const guestUserId = new mongoose.Types.ObjectId();
  const booking = {
    _id: new mongoose.Types.ObjectId(),
    providerId: new mongoose.Types.ObjectId(),
    bookedByUserId: guestUserId,
    status: 'processing'
  };
  t.mock.method(ProviderBooking, 'findById', () => Promise.resolve(booking));
  t.mock.method(ProviderBooking, 'findOneAndUpdate', async () => ({ ...booking, status: 'processing' }));
  const { server, base } = startApp(freshProviderRoutes(), { userId: guestUserId });
  try {
    const res = await fetch(`${base}/api/providers/bookings/${new mongoose.Types.ObjectId()}/cancel`, { method: 'POST' });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
  } finally {
    server.close();
  }
});

// Regression test for a lost-update race: POST /:id/book's own final confirm
// step used to be a plain read-then-save (createdBooking.status = 'confirmed';
// await createdBooking.save()) with no check on the document's current
// status, so a cancel that committed in between would get silently
// overwritten back to 'confirmed' by this stale in-memory object — see the
// atomic findOneAndUpdate guard added to that confirm step. This test
// exercises /bookings/:id/cancel's side in isolation: a cancel that lands
// while the booking is still 'processing' must not attempt the
// confirmed-only calendar/schedule rollback (there is nothing to roll back
// yet — the still-in-flight /:id/book request's own confirm step, guarded
// the same way, is responsible for undoing its own schedule push/Google
// event if it loses the race).
test('POST /bookings/:id/cancel: cancelling a still-processing booking skips the confirmed-only rollback entirely', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bookingId = new mongoose.Types.ObjectId();
  const booking = { _id: bookingId, providerId: userId, bookedByUserId: null, status: 'processing' };
  t.mock.method(ProviderBooking, 'findById', () => Promise.resolve(booking));
  t.mock.method(ProviderBooking, 'findOneAndUpdate', async () => ({ ...booking, status: 'processing' }));
  const userFindByIdMock = t.mock.method(User, 'findById', () => { throw new Error('must not look up the provider for a rollback that should never start'); });
  const { server, base } = startApp(freshProviderRoutes(), { userId });
  try {
    const res = await fetch(`${base}/api/providers/bookings/${bookingId}/cancel`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(userFindByIdMock.mock.callCount(), 0);
  } finally {
    server.close();
  }
});

// POST /:id/book's own cache-sync (further down this same route file) mirrors
// its MongoDB schedule push into server.js' in-memory getUserSchedule() cache
// so a route that reads that cache without first reloading from Mongo (e.g.
// GET /api/schedule/expanded) or reads-then-writes the whole cached schedule
// back to Mongo (DELETE /api/schedule/event, POST /api/reschedule) doesn't
// serve/persist stale data. Cancelling a *confirmed* booking only ever pulled
// the MongoDB-side mirrored entry — nothing pulled the matching entry back
// out of that same in-memory cache, so it could get written back into Mongo
// by one of those routes and permanently re-lock the slot via the unique
// partial index, exactly the bug the activeSlot fix above was meant to close.
test('POST /bookings/:id/cancel: cancelling a confirmed booking also pulls the mirrored entry out of the in-memory schedule cache', async (t) => {
  const userId = new mongoose.Types.ObjectId();
  const bookingId = new mongoose.Types.ObjectId();
  const booking = {
    _id: bookingId, providerId: userId, bookedByUserId: null,
    status: 'confirmed', day: 'Wednesday', googleEventId: null
  };
  t.mock.method(ProviderBooking, 'findById', () => Promise.resolve(booking));
  t.mock.method(ProviderBooking, 'findOneAndUpdate', async () => ({ ...booking }));

  const provider = { _id: userId, providerProfile: { locationId: 'jerusalem' } };
  t.mock.method(User, 'findById', () => Promise.resolve(provider));
  t.mock.method(User, 'updateOne', async () => ({}));

  const otherEvent = { title: 'Unrelated', providerBookingId: new mongoose.Types.ObjectId().toString() };
  const matchingEvent = { title: 'To be cancelled', providerBookingId: bookingId.toString() };
  const cache = { Wednesday: [otherEvent, matchingEvent] };
  const getUserSchedule = () => cache;
  let saveCalls = 0;
  const saveSchedulesNow = () => { saveCalls++; };

  const { server, base } = startApp(freshProviderRoutes(), { userId, getUserSchedule, saveSchedulesNow });
  try {
    const res = await fetch(`${base}/api/providers/bookings/${bookingId}/cancel`, { method: 'POST' });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.deepEqual(cache.Wednesday, [otherEvent], 'the cancelled booking\'s entry must be removed from the cached Wednesday bucket, leaving unrelated entries intact');
    assert.ok(saveCalls >= 1, 'saveSchedulesNow must be called after syncing the cache');
  } finally {
    server.close();
  }
});
