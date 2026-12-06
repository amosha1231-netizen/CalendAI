// Run: node --test src/utils/dragTime.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { clockToMinutes, formatLike, movedTimes, minutesAtY, snap } from './dragTime.js';

test('clockToMinutes reads both styles', () => {
  assert.equal(clockToMinutes('14:30'), 870);
  assert.equal(clockToMinutes('02:30 PM'), 870);
  assert.equal(clockToMinutes('12:00 AM'), 0);
  assert.equal(clockToMinutes('nope'), null);
});

test('formatLike keeps the original style', () => {
  assert.equal(formatLike(870, '10:00'), '14:30');
  assert.equal(formatLike(870, '10:00 AM'), '02:30 PM');
  assert.equal(formatLike(1440 + 30, '10:00'), '00:30');
});

test('movedTimes snaps to 15 minutes and keeps the length', () => {
  const r = movedTimes({ startTime: '10:00', endTime: '11:30' }, 22);
  assert.equal(r.startTime, '10:15');
  assert.equal(r.endTime, '11:45');
  assert.equal(r.changed, true);
  assert.equal(movedTimes({ startTime: '10:00', endTime: '11:00' }, 5).changed, false);
});

test('movedTimes stays inside the day and handles overnight events', () => {
  assert.equal(movedTimes({ startTime: '00:30', endTime: '01:00' }, -120).startTime, '00:00');
  const late = movedTimes({ startTime: '22:00', endTime: '23:00' }, 300);
  assert.equal(late.startTime, '23:45');
  assert.equal(late.endTime, '00:45');
  const sleep = movedTimes({ startTime: '11:00 PM', endTime: '07:00 AM' }, 30);
  assert.equal(sleep.startTime, '11:30 PM');
  assert.equal(sleep.endTime, '07:30 AM');
});

test('minutesAtY reads uneven and missing rows', () => {
  const rows = [{ hour: 9, top: 0, height: 40 }, { hour: 10, top: 40, height: 120 }, { hour: 14, top: 160, height: 40 }];
  assert.equal(minutesAtY(rows, 20), 9 * 60 + 30);
  assert.equal(minutesAtY(rows, 100), 10 * 60 + 30);
  assert.equal(minutesAtY(rows, 170), 14 * 60 + 15);
  assert.equal(minutesAtY(rows, -50), 9 * 60);
  assert.equal(minutesAtY(rows, 999), 14 * 60 + 59);
  assert.equal(snap(37), 30);
});
