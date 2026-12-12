const test = require('node:test');
const assert = require('node:assert');
const { meetingPingTimes, createMeetingPings } = require('../services/meetingPings');
const { isShabbatAt } = require('../routes/reminderRoutes');

const TZ = 'Asia/Jerusalem';
const blocked = instant => isShabbatAt(instant, TZ);
const local = d => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

test('weekday meeting: a day before and 30 minutes before', () => {
  const now = new Date('2026-12-10T08:00:00Z');
  const t = meetingPingTimes({ date: '2026-12-17', startMin: 10 * 60 + 30, timeZone: TZ, isBlocked: blocked, now });
  assert.deepStrictEqual(t.map(x => x.when), ['dayBefore', 'soon']);
  assert.match(local(t[0].at), /Wed.*12-16.*10:30/);
  assert.match(local(t[1].at), /Thu.*12-17.*10:00/);
});

test('Sunday meeting: the day-before ping moves to Friday', () => {
  const now = new Date('2026-12-10T08:00:00Z');
  const t = meetingPingTimes({ date: '2026-12-20', startMin: 10 * 60, timeZone: TZ, isBlocked: blocked, now });
  assert.strictEqual(t[0].when, 'dayBefore');
  assert.match(local(t[0].at), /Fri.*12-18.*10:00/);
});

test('meeting later today: only the soon ping', () => {
  const now = new Date('2026-12-10T08:00:00Z'); // 10:00 Israel
  const t = meetingPingTimes({ date: '2026-12-10', startMin: 13 * 60 + 30, timeZone: TZ, isBlocked: blocked, now });
  assert.deepStrictEqual(t.map(x => x.when), ['soon']);
});

test('createMeetingPings makes one-off non-nagging reminders', async () => {
  const made = [];
  const Reminder = { create: async doc => { made.push(doc); return doc; } };
  const n = await createMeetingPings({ Reminder, userId: 'u', title: 'Project', date: '2026-12-17', startMin: 630, timeZone: TZ, isBlocked: blocked, hasMeet: true, now: new Date('2026-12-10T08:00:00Z') });
  assert.strictEqual(n, 2);
  assert.strictEqual(made[0].frequency, 'once');
  assert.strictEqual(made[0].nag, false);
  assert.strictEqual(made[0].date, '2026-12-16');
  assert.strictEqual(made[0].time, '10:30');
  assert.strictEqual(made[1].emoji, '🎥');
  assert.match(made[0].title, /Project · 17\.12 10:30/);
});
