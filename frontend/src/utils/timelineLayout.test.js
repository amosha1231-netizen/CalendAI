// Run: node --test src/utils/timelineLayout.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutBlocks, eventSpan, formatDuration } from './timelineLayout.js';

const toMin = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : -1; };
const ev = (title, startTime, endTime) => ({ title, startTime, endTime });
const layout = (events, reminders = []) => layoutBlocks({
  events, reminders, timeToMinutes: toMin, reminderMinutes: r => toMin(r.time), hourHeight: 60, minHeight: 30,
});
const byTitle = (blocks, title) => blocks.find(b => b.event?.title === title);

test('a long event is one block as tall as its real length', () => {
  const blocks = layout([ev('english', '10:30', '15:00')]);
  assert.equal(blocks.length, 1);
  const b = blocks[0];
  assert.equal(b.top, 630);
  assert.equal(b.height, 270);
  assert.equal(b.isLong, true);
  assert.deepEqual([b.col, b.cols], [0, 1]);
});

test('a short event gets the minimum height and is not long', () => {
  const b = layout([ev('call', '09:00', '09:15')])[0];
  assert.equal(b.height, 30);
  assert.equal(b.isLong, false);
});

test('overlapping events sit side by side; later ones go back to full width', () => {
  const blocks = layout([ev('work', '10:00', '14:00'), ev('haircut', '11:00', '11:30'), ev('dinner', '19:00', '20:00')]);
  assert.deepEqual([byTitle(blocks, 'work').col, byTitle(blocks, 'work').cols], [0, 2]);
  assert.deepEqual([byTitle(blocks, 'haircut').col, byTitle(blocks, 'haircut').cols], [1, 2]);
  assert.deepEqual([byTitle(blocks, 'dinner').col, byTitle(blocks, 'dinner').cols], [0, 1]);
});

test('back-to-back events do not overlap', () => {
  const blocks = layout([ev('a', '09:00', '10:00'), ev('b', '10:00', '11:00')]);
  assert.ok(blocks.every(b => b.cols === 1 && b.col === 0));
});

test('a reminder takes its place in the columns', () => {
  const blocks = layout([ev('work', '10:00', '14:00')], [{ id: 'r', time: '12:00' }]);
  const r = blocks.find(b => b.kind === 'reminder');
  assert.equal(r.top, 720);
  assert.deepEqual([r.col, r.cols], [1, 2]);
});

test('a night past midnight runs to the end of the day with its real duration', () => {
  const b = layout([ev('sleep', '23:00', '07:00')])[0];
  assert.equal(b.top, 1380);
  assert.equal(b.height, 60);
  assert.equal(b.span.duration, 480);
  assert.equal(b.isLong, true);
});

test('eventSpan and formatDuration', () => {
  assert.deepEqual(eventSpan(ev('x', '10:30', '15:00'), toMin), { start: 630, end: 900, duration: 270 });
  assert.equal(eventSpan(ev('x', '', '15:00'), toMin), null);
  assert.equal(formatDuration(270, 'he'), '4.5 שעות');
  assert.equal(formatDuration(60, 'he'), 'שעה');
  assert.equal(formatDuration(270, 'en'), '4.5h');
});
