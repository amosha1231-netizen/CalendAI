const test = require('node:test');
const assert = require('node:assert');
const { reminderSendAt, scheduleGuestReminders, buildEmail, sendDueGuestReminders } = require('../services/guestReminders');
const { sendMail } = require('../services/mailer');

const now = new Date('2026-12-01T08:00:00Z');

test('send time is a day before, moved back past Shabbat', () => {
  const w = reminderSendAt({ date: '2026-12-10', startMin: 13 * 60 + 30, timeZone: 'Asia/Jerusalem', now });
  assert.strictEqual(w.sendAt.toISOString(), '2026-12-09T11:30:00.000Z');
  const blockedDay = d => d.getTime() === new Date('2026-12-09T11:30:00.000Z').getTime();
  const moved = reminderSendAt({ date: '2026-12-10', startMin: 13 * 60 + 30, timeZone: 'Asia/Jerusalem', now, isBlocked: blockedDay });
  assert.strictEqual(moved.sendAt.toISOString(), '2026-12-08T11:30:00.000Z');
  assert.strictEqual(reminderSendAt({ date: '2026-12-01', startMin: 600, timeZone: 'Asia/Jerusalem', now }), null);
});

test('schedules one reminder per valid unique email', async () => {
  const made = [];
  const n = await scheduleGuestReminders({
    GuestReminder: { create: async d => made.push(d) }, emails: ['A@x.com', 'a@x.com', 'bad', ''],
    hostName: 'H', title: 'T', date: '2026-12-10', startMin: 600, timeZone: 'Asia/Jerusalem', now
  });
  assert.strictEqual(n, 1);
  assert.strictEqual(made[0].to, 'a@x.com');
});

test('email carries title, Meet and RSVP links', () => {
  const m = buildEmail({ title: 'Sync', hostName: 'Amos', startAt: new Date('2026-12-10T11:30:00Z'), timeZone: 'Asia/Jerusalem', meetLink: 'https://meet.google.com/a', rsvpLink: 'https://x/?rsvp=1' });
  assert.match(m.text, /meet\.google\.com/);
  assert.match(m.html, /rsvp=1/);
  assert.match(m.text, /13:30/);
});

test('mailer is a no-op without keys; sweep keeps unsent when not configured', async () => {
  assert.deepStrictEqual(await sendMail({ to: 'a@b.c', subject: 's' }, { env: {} }), { sent: false, reason: 'not_configured' });
  const r = { to: 'a@b.c', title: 'T', startAt: new Date(now.getTime() + 3600e3), timeZone: 'UTC', attempts: 0, save: async () => {} };
  const GuestReminder = { find: () => ({ limit: async () => [r] }) };
  const sent = await sendDueGuestReminders({ GuestReminder, sendMail: async () => ({ sent: false, reason: 'not_configured' }), now });
  assert.strictEqual(sent, 0);
  assert.strictEqual(r.attempts, 0);
  const sent2 = await sendDueGuestReminders({ GuestReminder, sendMail: async () => ({ sent: true }), now });
  assert.strictEqual(sent2, 1);
  assert.ok(r.sentAt);
});
