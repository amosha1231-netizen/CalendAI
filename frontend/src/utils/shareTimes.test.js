// Run: node --test src/utils/shareTimes.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatStarts, offeredTimesText } from './shareTimes.js';

test('runs of three or more become a range, others stay listed', () => {
  assert.equal(formatStarts([780, 810, 840, 870, 900]), '13:00–15:00');
  assert.equal(formatStarts([780, 810]), '13:00, 13:30');
  assert.equal(formatStarts([780, 810, 900, 930, 960]), '13:00, 13:30, 15:00–16:00');
});

test('one line per day, days in order', () => {
  const picked = [{ date: '2026-12-13', start: 570 }, { date: '2026-12-10', start: 810 }, { date: '2026-12-10', start: 780 }];
  assert.equal(offeredTimesText(picked, d => d), '• 2026-12-10 · 13:00, 13:30\n• 2026-12-13 · 09:30');
});
