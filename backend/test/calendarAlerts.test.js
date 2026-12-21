const assert = require('node:assert/strict');
const { test } = require('node:test');
const { findOverlaps, findNightEvents, buildAlertLines } = require('../services/calendarAlerts');
const { buildDigestMessage } = require('../services/eveningDigest');

test('findOverlaps finds timed events that overlap and ignores touching ones', () => {
  const pairs = findOverlaps([
    { title: 'פגישה', startTime: '10:00', endTime: '11:00' },
    { title: 'רופא', startTime: '10:30', endTime: '11:15' },
    { title: 'צהריים', startTime: '11:15', endTime: '12:00' },
    { title: 'חג', startTime: '', allDay: true },
    { title: 'בלי סוף', startTime: '10:45' }
  ]);
  assert.equal(pairs.length, 1);
  assert.deepEqual(pairs[0].map(e => e.title), ['פגישה', 'רופא']);
});

test('findNightEvents flags 01:00-04:59 only', () => {
  const night = findNightEvents([
    { title: 'a', startTime: '00:00', endTime: '01:00' },
    { title: 'b', startTime: '03:00', endTime: '04:00' },
    { title: 'c', startTime: '05:00', endTime: '06:00' }
  ]);
  assert.deepEqual(night.map(e => e.title), ['b']);
});

test('buildAlertLines caps at two lines and suggests the afternoon hour', () => {
  const lines = buildAlertLines([
    { title: 'טיסה', startTime: '03:00', endTime: '04:00' },
    { title: 'א', startTime: '09:00', endTime: '10:00' },
    { title: 'ב', startTime: '09:30', endTime: '10:30' },
    { title: 'ג', startTime: '09:45', endTime: '10:15' }
  ], 'he');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^⚠️ חפיפה: 09:00 א ו-09:30 ב$/);
  assert.match(buildAlertLines([{ title: 'Flight', startTime: '03:00', endTime: '04:00' }], 'en')[0], /Maybe you meant 15:00/);
});

test('digest body puts alerts between the count and the list', () => {
  const { body } = buildDigestMessage([
    { title: 'פגישה', startTime: '10:00', endTime: '11:00' },
    { title: 'רופא', startTime: '10:30', endTime: '11:00' }
  ], { lang: 'he', isoDate: '2026-12-13', when: 'today' });
  assert.equal(body, '2 אירועים, הראשון ב-10:00\n⚠️ חפיפה: 10:00 פגישה ו-10:30 רופא\n10:00 פגישה\n10:30 רופא');
});
