const test = require('node:test');
const assert = require('node:assert');
const { heldTimes, slotHeldBy, openSlots, pendingSummary } = require('../services/groupBooking');

// Wed 2026-11-18 09:00 in Jerusalem (UTC+2).
const NOW = new Date('2026-11-18T07:00:00Z');

function link(id, extra = {}) {
  return {
    bookingId: id,
    status: 'active',
    duration: 60,
    hostTimezone: 'Asia/Jerusalem',
    groupSize: 1,
    responses: [],
    subject: 'Coffee',
    slots: [
      { date: '2026-11-18', hour: 11, minute: 0 },  // 0
      { date: '2026-11-18', hour: 14, minute: 0 },  // 1
      { date: '2026-11-19', hour: 10, minute: 0 }   // 2
    ],
    ...extra
  };
}

test('heldTimes: a friend\'s marks on a one-on-one link hold those times', () => {
  const a = link('a', { responses: [{ key: 'e:dan', name: 'Dan', slotIndexes: [0, 2] }] });
  const held = heldTimes([a], { now: NOW });
  assert.deepStrictEqual(held.map(h => [h.date, h.start, h.end, h.bookingId]), [
    ['2026-11-18', 660, 720, 'a'],
    ['2026-11-19', 600, 660, 'a']
  ]);
  assert.deepStrictEqual(held[0].names, ['Dan']);
});

test('heldTimes: links nobody answered, closed links and the excluded link hold nothing', () => {
  const unanswered = link('a');
  const closed = link('b', { status: 'completed', responses: [{ key: 'k', name: 'X', slotIndexes: [0] }] });
  const self = link('c', { responses: [{ key: 'k', name: 'Y', slotIndexes: [1] }] });
  assert.deepStrictEqual(heldTimes([unanswered, closed, self], { excludeBookingId: 'c', now: NOW }), []);
});

test('heldTimes: group links hold only the times everyone who answered can make', () => {
  const g = link('g', { groupSize: 3, responses: [
    { key: '1', name: 'A', slotIndexes: [0, 1] },
    { key: '2', name: 'B', slotIndexes: [1, 2] }
  ] });
  const held = heldTimes([g], { now: NOW });
  assert.deepStrictEqual(held.map(h => h.start), [14 * 60]);
});

test('heldTimes: past times are released', () => {
  const a = link('a', { responses: [{ key: 'k', name: 'Dan', slotIndexes: [0] }] });
  assert.deepStrictEqual(heldTimes([a], { now: new Date('2026-11-18T10:00:00Z') }), []);
});

test('openSlots hides times held by another link (overlap by duration), unless offered busy on purpose', () => {
  const a = link('a', { responses: [{ key: 'k', name: 'Dan', slotIndexes: [0] }] }); // holds 11:00-12:00 on 18th
  const held = heldTimes([a], { now: NOW });
  const b = link('b', { duration: 30, slots: [
    { date: '2026-11-18', hour: 11, minute: 30 },                 // 0: overlaps 11-12 → hidden
    { date: '2026-11-18', hour: 12, minute: 0 },                  // 1: touches the end → open
    { date: '2026-11-19', hour: 11, minute: 0 },                  // 2: other day → open
    { date: '2026-11-18', hour: 11, minute: 0, offeredBusy: true } // 3: host chose it anyway
  ] });
  assert.deepStrictEqual(openSlots(b, { held, now: NOW }).map(s => s.index), [1, 2, 3]);
  // The link that holds the time still offers it to its own friend.
  assert.deepStrictEqual(openSlots(a, { held, now: NOW }).map(s => s.index), [0, 1, 2]);
  assert.strictEqual(slotHeldBy(b, b.slots[0], held).bookingId, 'a');
  assert.strictEqual(slotHeldBy(b, b.slots[1], held), null);
});

test('pendingSummary marks held times and lists a decline\'s proposed times (past ones dropped)', () => {
  const a = link('a', { responses: [{ key: 'k', name: 'Dan', slotIndexes: [1] }] }); // holds 14:00 on 18th
  const b = link('b', { declines: [{ key: 'p:050', name: 'Ohad', note: 'evenings', proposals: [
    { date: '2026-11-18', hour: 8, minute: 0 },    // past
    { date: '2026-11-18', hour: 14, minute: 30 },  // overlaps held 14-15
    { date: '2026-11-19', hour: 18, minute: 30 }
  ] }] });
  const held = heldTimes([a, b], { now: NOW });
  const sum = pendingSummary(b, { held, now: NOW, schedule: { Thursday: [{ startTime: '18:00', endTime: '19:00', targetDate: '2026-11-19' }] } });
  assert.deepStrictEqual(sum.times.find(t => t.index === 1).heldBy, { subject: 'Coffee', names: ['Dan'] });
  assert.strictEqual(sum.times.find(t => t.index === 0).heldBy, null);
  assert.deepStrictEqual(sum.declines[0].proposals, [
    { date: '2026-11-18', hour: 14, minute: 30, busy: false, heldBy: true },
    { date: '2026-11-19', hour: 18, minute: 30, busy: true, heldBy: false }
  ]);
  assert.strictEqual(sum.declines[0].key, 'p:050');
});
