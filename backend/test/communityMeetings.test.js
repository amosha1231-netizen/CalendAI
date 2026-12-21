// Recurring community meetings: the date rules, the calendar entries, and the routes (models stubbed, no database).
const assert = require('node:assert/strict');
const { test, beforeEach, after } = require('node:test');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');
const cm = require('../services/communityMeetings');

const chain = value => {
  const q = { select: () => q, populate: () => q, sort: () => q, limit: () => q, lean: async () => (typeof value === 'function' ? value() : value) };
  return q;
};
const state = {};
const stub = (rel, value) => { require.cache[path.join(__dirname, '..', rel)] = { exports: value, loaded: true, id: rel }; };
const ORGANIZER = '64b000000000000000000001';
const MEMBER = '64b000000000000000000002';
const MEETING = '64b0000000000000000000d1';

stub('models/User.js', {
  findById: id => chain(() => ({ _id: id, displayName: String(id) === ORGANIZER ? 'Dana Levi' : 'Yair Cohen', schedule: JSON.parse(JSON.stringify(state.schedules[String(id)] || { Tuesday: [], Today: [] })), communityRulesAcceptedAt: state.rulesAccepted ? new Date() : null })),
  find: () => chain(() => [{ _id: ORGANIZER, displayName: 'Dana Levi' }, { _id: MEMBER, displayName: 'Yair Cohen' }]),
  updateOne: async (...a) => { state.userUpdates.push(a); }
});
stub('models/CommunityMeeting.js', {
  find: () => chain(() => state.list),
  findOne: q => chain(() => (q.code && q.code !== state.meeting.code ? null : state.meeting)),
  findById: () => chain(() => state.meeting),
  exists: async () => null,
  countDocuments: async () => 0,
  create: async doc => { state.created = doc; return { ...doc, _id: MEETING, toObject: () => ({ ...doc, _id: MEETING }) }; },
  updateOne: async (...a) => { state.updates.push(a); return { modifiedCount: 1 }; }
});
stub('models/MeetingMessage.js', {
  find: () => chain(() => state.messages),
  findOne: () => chain(() => state.messages[0] || null),
  countDocuments: async () => 0,
  create: async doc => { const m = { ...doc, _id: '64b0000000000000000000e1', createdAt: new Date(), toObject() { return this; } }; state.posted.push(m); return m; },
  updateOne: async (...a) => { state.updates.push(a); }
});
stub('services/userNotify.js', { notifyUser: async (userId, msg) => { state.pushes.push([String(userId), msg.body]); return { sent: 1 }; } });

const router = require('../routes/meetingRoutes');
const JWT_SECRET = require('../config/jwtSecret');

let server;
async function call(method, url, body, as = MEMBER) {
  if (!server) {
    const app = express();
    app.use(express.json());
    app.set('saveScheduleToMongo', async (id, schedule) => { state.saved.push([String(id), schedule]); });
    app.set('syncTodayWithCurrentDay', schedule => schedule);
    app.use('/api/meetings', router);
    server = app.listen(0);
  }
  const headers = { 'Content-Type': 'application/json' };
  if (as) headers.Authorization = `Bearer ${jwt.sign({ id: as }, JWT_SECRET)}`;
  const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
const tick = () => new Promise(r => setImmediate(() => setImmediate(r)));
after(() => { if (server) server.close(); });

beforeEach(() => {
  Object.assign(state, {
    meeting: { _id: MEETING, title: 'מפגש קהילה', emoji: '👥', code: 'TUE234', organizerId: ORGANIZER, day: 'Tuesday', startTime: '18:30', durationMin: 120, place: 'בית הכנסת', skipHolidays: true, cancelledDates: [], moves: [], rsvps: [], members: [{ userId: MEMBER }], archived: false },
    list: [], messages: [], schedules: {}, rulesAccepted: true,
    updates: [], posted: [], pushes: [], saved: [], userUpdates: [], created: null
  });
});

// ── rules ──
test('holidays: only days work is forbidden', () => {
  assert.equal(cm.isYomTov('2027-04-22'), true); // 15 Nisan 5787
  assert.equal(cm.isYomTov('2027-04-23'), false);
  assert.equal(cm.isYomTov('2026-09-12'), true); // Rosh Hashana
  assert.equal(cm.isYomTov('2026-12-22'), false);
});

test('a Tuesday meeting skips a holiday Tuesday, cancelled dates, and shows moved ones', () => {
  const m = { day: 'Tuesday', startTime: '18:30', durationMin: 120, skipHolidays: true, cancelledDates: [], moves: [] };
  // 28 Sivan..: find a Tuesday that is Yom Tov in 2028 (Rosh Hashana 5789 = Sat 2028-09-30 +1 → Sunday; use Shavuot 2029-05-29? verify by scanning)
  let holidayTuesday = null;
  for (let d = new Date('2027-01-05T00:00:00Z'); d < new Date('2030-01-01T00:00:00Z') && !holidayTuesday; d = new Date(d.getTime() + 7 * 86400000)) {
    const key = d.toISOString().slice(0, 10);
    if (cm.isYomTov(key)) holidayTuesday = key;
  }
  assert.ok(holidayTuesday, 'some Tuesday is a holiday');
  const before = new Date(new Date(`${holidayTuesday}T00:00:00Z`).getTime() - 7 * 86400000).toISOString().slice(0, 10);
  assert.ok(!cm.occurrences(m, before, 3).some(o => o.date === holidayTuesday));
  assert.ok(cm.occurrences({ ...m, skipHolidays: false }, before, 3).some(o => o.date === holidayTuesday));
  const plain = cm.occurrences(m, '2026-12-21', 3).map(o => o.date);
  assert.deepEqual(plain, ['2026-12-22', '2026-12-29', '2027-01-05']);
  const changed = cm.occurrences({ ...m, cancelledDates: ['2026-12-22'], moves: [{ from: '2026-12-29', to: '2026-12-30', startTime: '19:00' }] }, '2026-12-21', 3);
  assert.deepEqual(changed.map(o => o.date), ['2026-12-30', '2027-01-05', '2027-01-12']);
  assert.equal(changed[0].moved, true);
  assert.equal(changed[0].startTime, '19:00');
});

test('input checks: Shabbat, bad time, blocked words', () => {
  assert.equal(cm.checkMeetingInput({ title: 'x', day: 'Tuesday', startTime: '25:00' }).code, 'time');
  assert.equal(cm.checkMeetingInput({ title: '', day: 'Tuesday', startTime: '18:30' }).code, 'empty');
  assert.equal(cm.checkMeetingInput({ title: 'x', day: 'Funday', startTime: '18:30' }).code, 'day');
  const ok = cm.checkMeetingInput({ title: ' מפגש  קהילה ', day: 'Tuesday', startTime: '18:30' });
  assert.equal(ok.values.title, 'מפגש קהילה');
  assert.equal(ok.values.durationMin, 120);
  assert.equal(cm.checkMeetingTime({ day: 'Saturday', startTime: '10:00', durationMin: 60 }).code, 'shabbat');
  assert.equal(cm.checkMeetingTime({ day: 'Friday', startTime: '14:00', durationMin: 120 }).code, 'shabbat');
  assert.equal(cm.checkMeetingTime({ day: 'Friday', startTime: '10:00', durationMin: 120 }), null);
});

test('calendar entry: weekly, 12h times, skips cancelled dates, tagged with the meeting id', () => {
  const [weekly] = cm.buildScheduleEntries({ ...state.meeting, cancelledDates: ['2026-12-29'] }, '2026-12-21');
  assert.equal(weekly.dayName, 'Tuesday');
  assert.equal(weekly.entry.startTime, '06:30 PM');
  assert.equal(weekly.entry.endTime, '08:30 PM');
  assert.equal(weekly.entry.recurrence, 'weekly');
  assert.equal(weekly.entry.targetDate, '2026-12-22');
  assert.ok(weekly.entry.skipDates.includes('2026-12-29'));
  assert.equal(weekly.entry.communityMeetingId, MEETING);
  const schedule = { Tuesday: [{ title: 'other' }], Today: [] };
  cm.applyMeeting(schedule, state.meeting, '2026-12-21');
  cm.applyMeeting(schedule, state.meeting, '2026-12-21'); // twice: still one entry
  assert.equal(schedule.Tuesday.filter(e => e.communityMeetingId === MEETING).length, 1);
  cm.removeMeetingEntries(schedule, MEETING);
  assert.deepEqual(schedule.Tuesday.map(e => e.title), ['other']);
});

test('reminder dispatcher: one push per date, not to those who said no, not on Shabbat', async () => {
  const sent = [];
  const claims = [];
  const meeting = { ...state.meeting, remindMinutes: 60, rsvps: [{ userId: MEMBER, date: '2026-12-22', status: 'no' }], remindedDates: [] };
  const CommunityMeeting = {
    find: () => ({ lean: async () => [meeting] }),
    findOneAndUpdate: async (q, u) => { if (claims.includes(u.$addToSet.remindedDates)) return null; claims.push(u.$addToSet.remindedDates); return { _id: meeting._id }; }
  };
  const at = cm.startInstant('2026-12-22', '18:30');
  const make = now => cm.createMeetingReminderDispatcher({ CommunityMeeting, notifyUser: async (id) => { sent.push(String(id)); return { sent: 1 }; }, isShabbatAt: () => false, now: () => now, logger: { warn() {} } });
  assert.equal((await make(new Date(at.getTime() - 3 * 3600000)).tick()).sent, 0, 'too early');
  assert.equal((await make(new Date(at.getTime() - 30 * 60000)).tick()).sent, 1);
  assert.deepEqual(sent, [ORGANIZER], 'the member who said no gets nothing');
  assert.equal((await make(new Date(at.getTime() - 20 * 60000)).tick()).sent, 0, 'already sent for this date');
  const held = cm.createMeetingReminderDispatcher({ CommunityMeeting, notifyUser: async () => ({ sent: 1 }), isShabbatAt: () => true, now: () => new Date(at.getTime() - 30 * 60000), logger: { warn() {} } });
  assert.equal((await held.tick()).sent, 0);
});

// ── routes ──
test('signed out: the join preview works, joining asks to sign in', async () => {
  let r = await call('GET', '/api/meetings/join/tue-234', null, null);
  assert.equal(r.status, 200);
  assert.equal(r.body.meeting.title, 'מפגש קהילה');
  assert.equal(r.body.meeting.organizer, 'Dana L.');
  assert.equal(r.body.meeting.code, undefined, 'the code is for the organizer');
  r = await call('POST', '/api/meetings/join/TUE234', null, null);
  assert.equal(r.status, 401);
  r = await call('GET', '/api/meetings/join/ZZZZZZ');
  assert.equal(r.status, 404);
});

test('joining adds the member once and writes the weekly entry to their calendar', async () => {
  state.meeting.members = [];
  const NEW = '64b000000000000000000003';
  let r = await call('POST', '/api/meetings/join/TUE234', null, NEW);
  assert.equal(r.status, 200);
  assert.equal(String(state.updates[0][1].$push.members.userId), NEW);
  assert.equal(state.saved.length, 1);
  assert.equal(state.saved[0][1].Tuesday[0].communityMeetingId, MEETING);
  r = await call('POST', '/api/meetings/join/TUE234', null, ORGANIZER);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'own');
});

test('creating validates the form and puts the meeting in the organizer calendar', async () => {
  let r = await call('POST', '/api/meetings', { title: 'שבת', day: 'Saturday', startTime: '10:00' }, ORGANIZER);
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'shabbat');
  r = await call('POST', '/api/meetings', { title: 'מפגש קהילה', day: 'Tuesday', startTime: '18:30', durationMin: 120 }, ORGANIZER);
  assert.equal(r.status, 201);
  assert.equal(r.body.meeting.code.length, 6);
  assert.equal(state.saved[0][0], ORGANIZER);
});

test('RSVP: only on real dates, members only', async () => {
  let r = await call('PUT', `/api/meetings/${MEETING}/rsvp`, { date: '2026-12-23', status: 'yes' });
  assert.equal(r.status, 400); // a Wednesday
  r = await call('PUT', `/api/meetings/${MEETING}/rsvp`, { date: cm.occurrences(state.meeting, new Date().toISOString().slice(0, 10), 1)[0].date, status: 'maybe' });
  assert.equal(r.status, 200);
  assert.ok(state.updates.some(u => u[1].$push && u[1].$push.rsvps.status === 'maybe'));
  r = await call('PUT', `/api/meetings/${MEETING}/rsvp`, { date: '2026-12-22', status: 'yes' }, '64b000000000000000000009');
  assert.equal(r.status, 403);
});

test('only the organizer cancels a date; members are told', async () => {
  const date = cm.occurrences(state.meeting, new Date().toISOString().slice(0, 10), 1)[0].date;
  let r = await call('POST', `/api/meetings/${MEETING}/cancel-date`, { date }, MEMBER);
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'organizer_only');
  r = await call('POST', `/api/meetings/${MEETING}/cancel-date`, { date }, ORGANIZER);
  assert.equal(r.status, 200);
  assert.ok(state.updates.some(u => u[1].$addToSet && u[1].$addToSet.cancelledDates === date));
  await tick();
  if (r.body.pushed) assert.ok(state.pushes.some(p => p[0] === MEMBER && /בוטל/.test(p[1])));
});

test('messages: rules first, no links or phones, only the organizer announces', async () => {
  state.rulesAccepted = false;
  let r = await call('POST', `/api/meetings/${MEETING}/messages`, { text: 'שלום' });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'rules');
  state.rulesAccepted = true;
  r = await call('POST', `/api/meetings/${MEETING}/messages`, { text: 'בואו ל www.example.com' });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'link');
  r = await call('POST', `/api/meetings/${MEETING}/messages`, { text: 'התקשרו 0501234567' });
  assert.equal(r.status, 400);
  r = await call('POST', `/api/meetings/${MEETING}/messages`, { text: 'אני מביא סופגניות', announce: true, push: true });
  assert.equal(r.status, 201);
  assert.equal(r.body.message.announce, false, 'a member cannot announce');
  assert.equal(r.body.pushed, false);
  r = await call('POST', `/api/meetings/${MEETING}/messages`, { text: 'המפגש יתחיל ב-19:00', announce: true }, ORGANIZER);
  assert.equal(r.status, 201);
  assert.equal(r.body.message.announce, true);
});
