// Business hours from the AI chat ("פתח לי את מחר 16–19"):
// reading the request (services/businessHoursCommand.js), saving it, and the
// public page offering the opened hours (computeAvailableSlots).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');

const cmd = require('../services/businessHoursCommand');
const { minutesToTime12 } = require('../services/mutualAvailability');
const mutualAvailability = require('../services/mutualAvailability');
const ProviderBooking = require('../models/ProviderBooking');
const { computeAvailableSlots } = require('../routes/providerRoutes');

const TODAY = '2026-12-02'; // a Wednesday

function timeToMinutes(timeStr) {
  const m = String(timeStr || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return null;
  let h = +m[1];
  if (m[3].toUpperCase() === 'PM' && h !== 12) h += 12;
  if (m[3].toUpperCase() === 'AM' && h === 12) h = 0;
  return h * 60 + +m[2];
}
const parse = (text) => cmd.parseHoursCommand(text, { todayIso: TODAY });

test('reads "open tomorrow" in the ways owners write it', () => {
  assert.deepEqual(parse('פתח לי את מחר 16–19'), { action: 'open', date: '2026-12-03', start: '16:00', end: '19:00' });
  assert.deepEqual(parse('פתחי לי מחרתיים מ-10 עד 14'), { action: 'open', date: '2026-12-04', start: '10:00', end: '14:00' });
  assert.deepEqual(parse('פתח מחר 4 עד 7 בערב'), { action: 'open', date: '2026-12-03', start: '16:00', end: '19:00' });
  assert.deepEqual(parse('פתח את 7.12 בין 16:30 ל-19'), { action: 'open', date: '2026-12-07', start: '16:30', end: '19:00' });
  assert.deepEqual(parse('open tomorrow 4-7pm'), { action: 'open', date: '2026-12-03', start: '16:00', end: '19:00' });
});

test('a weekday means the next one; "every" means the weekly hours', () => {
  assert.deepEqual(parse('תפתח תורים ביום שלישי 9-13'), { action: 'open', date: '2026-12-08', start: '09:00', end: '13:00' });
  assert.equal(parse('פתח ביום רביעי 9-13').date, '2026-12-09', 'today is Wednesday: the next one');
  assert.deepEqual(parse('תפתח כל יום ראשון 9-13'), { action: 'openWeekly', day: 'Sunday', start: '09:00', end: '13:00' });
});

test('closing a day', () => {
  assert.deepEqual(parse('סגור את יום חמישי'), { action: 'close', date: '2026-12-03' });
  assert.deepEqual(parse('תסגור לי מחר'), { action: 'close', date: '2026-12-03' });
});

test('not an hours request: goes to the AI as before', () => {
  assert.equal(parse('פגישה בפתח תקווה מחר 16-19'), null);
  assert.equal(parse('פתח את הקובץ'), null);
  assert.equal(parse('סגור את הדלת'), null);
  assert.equal(parse('קבע לי פגישה מחר ב-10'), null);
});

test('asks for the missing part, and never opens Shabbat', () => {
  assert.equal(parse('פתח לי את מחר').action, 'ask');
  assert.equal(parse('פתח לי 16-19').action, 'ask');
  assert.equal(parse('פתח לי שבת 10-12').action, 'ask');
});

const ctx = { todayIso: TODAY, timeToMinutes, toTime12: minutesToTime12 };

test('saving "open" adds one-off hours on that date and drops past ones', () => {
  const profile = { extraHours: [{ date: '2026-11-30', startTime: '09:00 AM', endTime: '10:00 AM' }] };
  const r = cmd.applyHoursChange(profile, { action: 'open', date: '2026-12-03', start: '16:00', end: '19:00' }, ctx);
  assert.deepEqual(r.set.extraHours, [{ date: '2026-12-03', startTime: '04:00 PM', endTime: '07:00 PM' }]);
});

test('saving "open every Sunday" adds a weekly row once', () => {
  const profile = { availability: [{ day: 'Sunday', startTime: '09:00 AM', endTime: '01:00 PM' }] };
  const r = cmd.applyHoursChange(profile, { action: 'openWeekly', day: 'Sunday', start: '09:00', end: '13:00' }, ctx);
  assert.equal(r.set.availability.length, 1);
  const r2 = cmd.applyHoursChange(profile, { action: 'openWeekly', day: 'Monday', start: '16:00', end: '19:00' }, ctx);
  assert.deepEqual(r2.set.availability[1], { day: 'Monday', startTime: '04:00 PM', endTime: '07:00 PM' });
});

test('saving "close" marks the day closed and removes its one-off hours', () => {
  const profile = { closedDates: [], extraHours: [{ date: '2026-12-03', startTime: '04:00 PM', endTime: '07:00 PM' }] };
  const r = cmd.applyHoursChange(profile, { action: 'close', date: '2026-12-03' }, ctx);
  assert.deepEqual(r.set.closedDates, ['2026-12-03']);
  assert.deepEqual(r.set.extraHours, []);
});

test('bad changes are refused', () => {
  assert.ok(cmd.applyHoursChange({}, { action: 'open', date: '2026-12-01', start: '16:00', end: '19:00' }, ctx).error, 'past date');
  assert.ok(cmd.applyHoursChange({}, { action: 'open', date: '2026-12-05', start: '16:00', end: '19:00' }, ctx).error, 'Shabbat');
  assert.ok(cmd.applyHoursChange({}, { action: 'open', date: '2026-12-03', start: '19:00', end: '16:00' }, ctx).error, 'end before start');
  assert.ok(cmd.applyHoursChange({}, { action: 'delete-everything' }, ctx).error);
});

test('normalizeExtraHours cleans what the editor sends', () => {
  const out = cmd.normalizeExtraHours([
    { date: '2026-12-04', startTime: '04:00 PM', endTime: '07:00 PM' },
    { date: '2026-12-03', startTime: '09:00 AM', endTime: '10:00 AM' },
    { date: '2026-12-03', startTime: '09:00 AM', endTime: '10:00 AM' },
    { date: '2026-12-05', startTime: '09:00 AM', endTime: '10:00 AM' },
    { date: '2026-02-30', startTime: '09:00 AM', endTime: '10:00 AM' },
    { date: '2026-12-01', startTime: '09:00 AM', endTime: '10:00 AM' },
    { date: '2026-12-06', startTime: '10:00 AM', endTime: '09:00 AM' }
  ], TODAY, timeToMinutes);
  assert.deepEqual(out.map(r => r.date), ['2026-12-03', '2026-12-04']);
  assert.equal(cmd.normalizeExtraHours('x', TODAY, timeToMinutes), null);
});

// ── The public page offers the opened hours ──
function nextWeekday(dayIndex) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  while (d.getUTCDay() !== dayIndex) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const TUESDAY = nextWeekday(2);
const fakeReq = () => ({ app: { get: (k) => (k === 'timeToMinutes' ? timeToMinutes : undefined) } });
const SERVICE = { _id: new mongoose.Types.ObjectId(), duration: 60 };
function provider(pp) {
  return { _id: new mongoose.Types.ObjectId(), googleAccessToken: null, schedule: {}, providerProfile: { locationId: 'jerusalem', availability: [], ...pp } };
}

test('one-off hours open a day that has no weekly hours', async (t) => {
  t.mock.method(ProviderBooking, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  t.mock.method(mutualAvailability, 'getFreeBusyForDay', async () => []);
  const p = provider({ extraHours: [{ date: TUESDAY, startTime: '04:00 PM', endTime: '07:00 PM' }] });
  const { slots } = await computeAvailableSlots(fakeReq(), p, SERVICE, TUESDAY);
  assert.deepEqual(slots.map(s => s.startTime), ['04:00 PM', '05:00 PM', '06:00 PM']);
});

test('a closed day keeps only its one-off hours', async (t) => {
  t.mock.method(ProviderBooking, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
  const p = provider({
    availability: [{ day: 'Tuesday', startTime: '09:00 AM', endTime: '11:00 AM' }],
    closedDates: [TUESDAY],
    extraHours: [{ date: TUESDAY, startTime: '04:00 PM', endTime: '05:00 PM' }]
  });
  const { slots } = await computeAvailableSlots(fakeReq(), p, SERVICE, TUESDAY);
  assert.deepEqual(slots.map(s => s.startTime), ['04:00 PM']);
});
