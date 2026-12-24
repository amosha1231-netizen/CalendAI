const test = require('node:test');
const assert = require('node:assert');
const { convertMeetingTime } = require('../services/importMeeting');

test('same zone keeps the time', () => {
  const r = convertMeetingTime({ date: '2026-12-17', startTime: '13:30', endTime: '14:00', fromZone: 'Asia/Jerusalem', toZone: 'Asia/Jerusalem' });
  assert.deepStrictEqual(r, { date: '2026-12-17', startMin: 13 * 60 + 30, endMin: 14 * 60 });
});

test('another zone moves the time, and the date when it crosses midnight', () => {
  const r = convertMeetingTime({ date: '2026-12-17', startTime: '22:30', endTime: '23:00', fromZone: 'Asia/Jerusalem', toZone: 'America/New_York' });
  assert.deepStrictEqual(r, { date: '2026-12-17', startMin: 15 * 60 + 30, endMin: 16 * 60 });
  const r2 = convertMeetingTime({ date: '2026-12-17', startTime: '01:00', endTime: '02:00', fromZone: 'Asia/Jerusalem', toZone: 'America/New_York' });
  assert.strictEqual(r2.date, '2026-12-16');
});
