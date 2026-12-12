const test = require('node:test');
const assert = require('node:assert');
const { buildMyMeetings } = require('../services/myMeetings');

const base = { bookingId: 'b', subject: 'S', duration: 30, createdAt: new Date('2026-12-09') };

test('link states: waiting, answered, declined, closed, set', () => {
  const bookings = [
    { ...base, bookingId: 'w', status: 'active', responses: [], declines: [] },
    { ...base, bookingId: 'a', status: 'active', responses: [{ name: 'Gal' }], declines: [] },
    { ...base, bookingId: 'd', status: 'active', responses: [], declines: [{ name: 'Ran' }] },
    { ...base, bookingId: 'c', status: 'cancelled' },
    { ...base, bookingId: 's', status: 'completed', isLocked: false, date: '2026-12-17', confirmedBy: 'Gal',
      slots: [{ hour: 10, minute: 30, booked: false }, { hour: 13, minute: 30, booked: true, date: '2026-12-18' }] }
  ];
  const items = buildMyMeetings({ bookings, userId: 'u' });
  assert.deepStrictEqual(items.map(i => i.state), ['waiting', 'answered', 'declined', 'closed', 'set']);
  const set = items[4];
  assert.strictEqual(set.date, '2026-12-18');
  assert.strictEqual(set.startMin, 13 * 60 + 30);
  assert.deepStrictEqual(set.who, ['Gal']);
});

test('a set link picks up the Meet link, emails and Google id from its calendar event', () => {
  const schedule = {
    Today: [],
    Thursday: [{ bookingId: 's', meetLink: 'https://meet.google.com/x', guestEmail: 'g@x.com', guestEmails: ['r@x.com'], googleEventId: 'ge1' }]
  };
  const [item] = buildMyMeetings({ bookings: [{ ...base, bookingId: 's', status: 'completed', isLocked: true, date: '2026-12-10', startTime: '01:30 PM' }], userId: 'u', schedule });
  assert.strictEqual(item.startMin, 13 * 60 + 30);
  assert.strictEqual(item.meetLink, 'https://meet.google.com/x');
  assert.deepStrictEqual(item.emails, ['g@x.com', 'r@x.com']);
  assert.strictEqual(item.googleEventId, 'ge1');
});

test('invites come from schedule events with attendees and no booking id, once each', () => {
  const ev = { title: 'Final project', targetDate: '2026-12-17', startTime: '10:30 AM', endTime: '11:30 AM', attendees: ['a@x.com'], googleEventId: 'g2' };
  const items = buildMyMeetings({ userId: 'u', schedule: { Today: [ev], Thursday: [ev, { title: 'plain', targetDate: '2026-12-17' }] } });
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].kind, 'invite');
  assert.strictEqual(items[0].durationMin, 60);
});

test('find-a-time sessions: consent decides the state, the other side is named', () => {
  const s = { sessionId: 'm', hostId: 'u', inviteeId: 'f', inviteeEmail: 'f@x.com', subject: 'Coffee', duration: 30, status: 'active', inviteeConsent: 'pending' };
  const names = { f: 'Friend' };
  const mk = (over) => buildMyMeetings({ mutuals: [{ ...s, ...over }], userId: 'u', names })[0];
  assert.strictEqual(mk({}).state, 'waiting');
  assert.strictEqual(mk({ inviteeConsent: 'granted' }).state, 'answered');
  assert.strictEqual(mk({ inviteeConsent: 'declined' }).state, 'declined');
  assert.strictEqual(mk({ status: 'completed', lockedSlot: { date: '2026-12-20', startTime: '09:00' } }).date, '2026-12-20');
  assert.deepStrictEqual(mk({}).who, ['Friend']);
});

test('an invite carries the answers given on its CalendAI page', () => {
  const ev = { title: 'T', targetDate: '2026-12-17', startTime: '10:30 AM', endTime: '11:00 AM', attendees: [], googleEventId: 'g9' };
  const invites = [{ googleEventId: 'g9', responses: [{ name: 'Gal', response: 'yes', key: 'gal' }, { name: 'Ran', response: 'maybe', key: 'ran' }] }];
  const [item] = buildMyMeetings({ userId: 'u', schedule: { Thursday: [ev] }, invites });
  assert.deepStrictEqual(item.answers, [{ name: 'Gal', response: 'yes' }, { name: 'Ran', response: 'maybe' }]);
});
