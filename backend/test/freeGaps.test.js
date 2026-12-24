// Free time to the minute, so a meeting link never offers a time that
// overlaps something already in the calendar. Pure, no Mongo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeFreeGaps, fitsInGaps } = require('../services/freeGaps');
const { openSlots } = require('../services/groupBooking');

const hm = (h, m = 0) => h * 60 + m;
const day = { openFrom: 0, dayEnd: 1440 };

test('an event at 17:15 is not rounded to the hour or half hour', () => {
  const gaps = computeFreeGaps([{ start: hm(17, 15), end: hm(18, 15) }], day);
  assert.deepEqual(gaps, [{ start: 0, end: hm(17, 15) }, { start: hm(18, 15), end: 1440 }]);

  // 30-minute meeting: 16:45 still fits, 17:00 would overlap 17:15.
  assert.equal(fitsInGaps(hm(16, 45), 30, gaps), true);
  assert.equal(fitsInGaps(hm(17, 0), 30, gaps), false);
  assert.equal(fitsInGaps(hm(17, 15), 30, gaps), false);
  assert.equal(fitsInGaps(hm(18, 0), 30, gaps), false, '18:00-18:30 overlaps the event until 18:15');
  assert.equal(fitsInGaps(hm(18, 15), 30, gaps), true, 'free again from 18:15 exactly');
});

test('touching edges are allowed, a one-minute overlap is not', () => {
  const gaps = computeFreeGaps([{ start: hm(10), end: hm(11) }], day);
  assert.equal(fitsInGaps(hm(9, 30), 30, gaps), true, 'ends exactly when the event starts');
  assert.equal(fitsInGaps(hm(11), 30, gaps), true, 'starts exactly when the event ends');
  assert.equal(fitsInGaps(hm(9, 31), 30, gaps), false);
  assert.equal(fitsInGaps(hm(10, 59), 30, gaps), false);
});

test('long meetings (over two hours) need the whole span free', () => {
  const gaps = computeFreeGaps([{ start: hm(12), end: hm(12, 20) }, { start: hm(16, 10), end: hm(17) }], day);
  assert.equal(fitsInGaps(hm(12, 20), 230, gaps), true, '12:20-16:10 exactly');
  assert.equal(fitsInGaps(hm(12, 20), 231, gaps), false);
  assert.equal(fitsInGaps(hm(9), 180, gaps), true);
  assert.equal(fitsInGaps(hm(10), 180, gaps), false);
});

test('overlapping and back-to-back events merge; tiny gaps under 15 minutes are dropped', () => {
  const gaps = computeFreeGaps([
    { start: hm(9), end: hm(10, 30) },
    { start: hm(10), end: hm(11) },
    { start: hm(11, 10), end: hm(12) }
  ], day);
  assert.deepEqual(gaps, [{ start: 0, end: hm(9) }, { start: hm(12), end: 1440 }]);
});

test('an event past midnight blocks the late evening, and the window is respected', () => {
  const gaps = computeFreeGaps([{ start: hm(23), end: hm(7) }], { openFrom: hm(6), dayEnd: 1440 });
  assert.deepEqual(gaps, [{ start: hm(6), end: hm(23) }]);
});

test('a gap never runs past the end of the offerable day (e.g. Friday cutoff)', () => {
  const gaps = computeFreeGaps([{ start: hm(17), end: hm(18) }], { openFrom: hm(8), dayEnd: hm(16) });
  assert.deepEqual(gaps, [{ start: hm(8), end: hm(16) }]);
});

test('today: nothing before now, and events already over are ignored', () => {
  const gaps = computeFreeGaps([{ start: hm(8), end: hm(9) }, { start: hm(14, 15), end: hm(15) }], { openFrom: hm(13, 40), dayEnd: 1440 });
  assert.deepEqual(gaps, [{ start: hm(13, 40), end: hm(14, 15) }, { start: hm(15), end: 1440 }]);
});

test('guest link: a time the host later filled at 17:15 is hidden; one offered on purpose stays', () => {
  const booking = {
    bookingId: 'dyn_x', duration: 30, day: 'Monday', date: '2099-01-05', hostTimezone: 'Asia/Jerusalem',
    slots: [
      { hour: 16, minute: 45 },
      { hour: 17, minute: 0 },
      { hour: 18, minute: 15 },
      { hour: 17, minute: 30, offeredBusy: true }
    ]
  };
  const schedule = { Monday: [{ startTime: '17:15', endTime: '18:15', title: 'Dentist' }] };
  const open = openSlots(booking, { schedule }).map(s => `${s.hour}:${s.minute}`);
  assert.deepEqual(open, ['16:45', '18:15', '17:30']);
});
