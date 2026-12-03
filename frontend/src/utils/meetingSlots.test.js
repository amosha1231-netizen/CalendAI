// Run: node --test src/utils/meetingSlots.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { slotStateFor, overlappingEvents, timeInputToMinutes, rangeDuration, minutesToTimeInput } from './meetingSlots.js';

const hm = (h, m = 0) => h * 60 + m;
const fullDay = { startMinutes: 0, endMinutes: 1440 };
// What the server returns around an event 17:15-18:15.
const ranges = [{ startMinutes: 0, endMinutes: hm(17, 15) }, { startMinutes: hm(18, 15), endMinutes: 1440 }];
const busy = [{ startMinutes: hm(17, 15), endMinutes: hm(18, 15), title: 'Dentist' }];

test('event at 17:15: grid buttons around it are marked right', () => {
  assert.equal(slotStateFor(hm(16, 30), 30, ranges, fullDay), 'free');
  assert.equal(slotStateFor(hm(17), 30, ranges, fullDay), 'busy', '17:00-17:30 overlaps 17:15');
  assert.equal(slotStateFor(hm(17, 30), 30, ranges, fullDay), 'busy');
  assert.equal(slotStateFor(hm(18), 30, ranges, fullDay), 'busy', '18:00-18:30 overlaps until 18:15');
  assert.equal(slotStateFor(hm(18, 30), 30, ranges, fullDay), 'free');
});

test('manual quarter-hour times use the exact minute', () => {
  assert.equal(slotStateFor(hm(16, 45), 30, ranges, fullDay), 'free', 'ends exactly at 17:15');
  assert.equal(slotStateFor(hm(18, 15), 30, ranges, fullDay), 'free', 'starts exactly at 18:15');
  assert.equal(slotStateFor(hm(16, 46), 30, ranges, fullDay), 'busy');
});

test('long manual ranges (3 hours) must be free all the way', () => {
  assert.equal(slotStateFor(hm(14, 15), 180, ranges, fullDay), 'free');
  assert.equal(slotStateFor(hm(14, 30), 180, ranges, fullDay), 'busy');
  assert.equal(slotStateFor(hm(22), 180, ranges, fullDay), 'closed', 'runs past midnight');
});

test('the blocking event is named, touching edges are not', () => {
  assert.deepEqual(overlappingEvents(hm(17), 30, busy).map(e => e.title), ['Dentist']);
  assert.deepEqual(overlappingEvents(hm(16, 45), 30, busy), []);
  assert.deepEqual(overlappingEvents(hm(18, 15), 30, busy), []);
});

test('time inputs', () => {
  assert.equal(timeInputToMinutes('17:15'), hm(17, 15));
  assert.equal(timeInputToMinutes('24:00'), null);
  assert.equal(timeInputToMinutes(''), null);
  assert.equal(rangeDuration('17:15', '20:00'), 165);
  assert.equal(rangeDuration('20:00', '17:15'), null);
  assert.equal(minutesToTimeInput(hm(9, 5)), '09:05');
});
