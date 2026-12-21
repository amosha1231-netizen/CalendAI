const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDigestDispatcher, buildDigestMessage, buildRecapLine, mergeEvents, nextDigestFire, STALE_MS } = require('../services/eveningDigest');

const TZ = 'Asia/Jerusalem';

test('nextDigestFire lands on the chosen evening time in the user zone', () => {
  // 2026-11-05 14:00 UTC = 16:00 in Jerusalem (UTC+2 in November)
  const next = nextDigestFire({ time: '21:00', timezone: TZ }, new Date('2026-11-05T14:00:00Z'));
  assert.equal(next.toISOString(), '2026-11-05T19:00:00.000Z');
  const after = nextDigestFire({ time: '21:00', timezone: TZ }, new Date('2026-11-05T19:30:00Z'));
  assert.equal(after.toISOString(), '2026-11-06T19:00:00.000Z');
});

test('nextDigestFire skips blocked (Shabbat) evenings', () => {
  // Friday 2026-11-06 21:00 is blocked → Saturday night instead
  const isShabbatAt = instant => instant.toISOString() === '2026-11-06T19:00:00.000Z';
  const next = nextDigestFire({ time: '21:00', timezone: TZ }, new Date('2026-11-06T10:00:00Z'), isShabbatAt);
  assert.equal(next.toISOString(), '2026-11-07T19:00:00.000Z');
});

test('mergeEvents sorts by time, puts all-day first and drops duplicates', () => {
  const merged = mergeEvents([
    [{ title: 'Gym', startTime: '18:00' }, { title: 'Standup', startTime: '09:00' }],
    [{ title: 'standup ', startTime: '09:00' }, { title: 'Holiday', startTime: '', allDay: true }]
  ]);
  assert.deepEqual(merged.map(e => e.title), ['Holiday', 'Standup', 'Gym']);
});

test('buildDigestMessage lists tomorrow in Hebrew, capped with a count of the rest', () => {
  const events = ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00'].map((t, i) => ({ title: `E${i}`, startTime: t }));
  const { title, body } = buildDigestMessage(events, { lang: 'he', isoDate: '2026-11-06' });
  assert.equal(title, '🌙 הלו״ז שלך למחר (יום שישי)');
  assert.match(body, /^7 אירועים, הראשון ב-08:00/);
  assert.match(body, /08:00 E0/);
  assert.match(body, /ועוד 2…$/);
});

test('buildDigestMessage says when tomorrow is free', () => {
  const { body } = buildDigestMessage([], { lang: 'en', isoDate: '2026-11-08' });
  assert.match(body, /Nothing on the calendar tomorrow/);
});

function fakeUserModel(users, field = 'eveningDigest') {
  return {
    find(query) {
      const now = query[`${field}.nextFireAt`].$lte;
      const list = users.filter(u => u[field].enabled && u[field].nextFireAt <= now);
      return { sort: () => ({ limit: () => ({ lean: async () => list.map(u => JSON.parse(JSON.stringify(u), (k, v) => (k === 'nextFireAt' ? new Date(v) : v))) }) }) };
    },
    async findOneAndUpdate(filter, update) {
      const u = users.find(x => String(x._id) === String(filter._id));
      if (!u || u[field].nextFireAt.getTime() !== new Date(filter[`${field}.nextFireAt`]).getTime()) return null;
      u[field].nextFireAt = update.$set[`${field}.nextFireAt`];
      return { _id: u._id };
    }
  };
}

test('dispatcher pushes tomorrow\'s schedule once and moves to the next evening', async () => {
  const fireAt = new Date('2026-11-05T19:00:00Z'); // Thursday 21:00 in Jerusalem
  const users = [{
    _id: 'u1',
    eveningDigest: { enabled: true, time: '21:00', timezone: TZ, lang: 'he', nextFireAt: fireAt },
    schedule: { Friday: [{ title: 'ארוחת בוקר', startTime: '08:30', endTime: '09:30', recurrence: 'weekly' }] },
    googleAccessToken: 'tok'
  }];
  const sent = [];
  const dispatcher = createDigestDispatcher({
    User: fakeUserModel(users),
    PushSubscription: { find: () => ({ lean: async () => [{ _id: 's1' }] }), deleteOne: async () => {} },
    push: { send: async (sub, payload) => { sent.push(payload); return { ok: true }; } },
    fetchGoogleEvents: async (user, isoDate) => (isoDate === '2026-11-06' ? [{ title: 'פגישה', startTime: '11:00' }] : [{ title: 'ישיבה', startTime: '10:00' }]),
    TaskCheckin: { countDocuments: async q => { assert.equal(q.date, '2026-11-05'); return 2; } },
    now: () => new Date(fireAt.getTime() + 20000),
    logger: { warn() {}, error() {} }
  });
  const result = await dispatcher.tick();
  assert.equal(result.fired, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /למחר \(יום שישי\)/);
  assert.match(sent[0].body, /^היום: אירוע אחד · 2 משימות בוצעו ✓\nמחר: 2 אירועים/);
  assert.match(sent[0].body, /08:30 ארוחת בוקר\n11:00 פגישה/);
  assert.equal(users[0].eveningDigest.nextFireAt.toISOString(), '2026-11-06T19:00:00.000Z');
  assert.equal((await dispatcher.tick()).fired, 0);
});

test('dispatcher skips a digest that is far overdue', async () => {
  const fireAt = new Date('2026-11-05T19:00:00Z');
  const users = [{ _id: 'u1', eveningDigest: { enabled: true, time: '21:00', timezone: TZ, nextFireAt: fireAt }, schedule: {} }];
  const sent = [];
  const dispatcher = createDigestDispatcher({
    User: fakeUserModel(users),
    PushSubscription: { find: () => ({ lean: async () => [{ _id: 's1' }] }) },
    push: { send: async (sub, p) => { sent.push(p); return { ok: true }; } },
    now: () => new Date(fireAt.getTime() + STALE_MS + 1000),
    logger: { warn() {}, error() {} }
  });
  const result = await dispatcher.tick();
  assert.equal(result.skipped, 1);
  assert.equal(sent.length, 0);
});

test('buildDigestMessage for the morning brief talks about today', () => {
  const { title, body } = buildDigestMessage([{ title: 'פגישה', startTime: '09:00' }], { lang: 'he', isoDate: '2026-12-13', when: 'today', recap: { events: 3 } });
  assert.equal(title, '☀️ הלו״ז שלך להיום (יום ראשון)');
  assert.match(body, /^אירוע אחד, הראשון ב-09:00\n09:00 פגישה$/);
  assert.match(buildDigestMessage([], { lang: 'en', isoDate: '2026-12-13', when: 'today' }).body, /Nothing on the calendar today/);
});

test('buildRecapLine is empty when nothing happened today', () => {
  assert.equal(buildRecapLine({ events: 0, tasksDone: 0 }, 'he'), '');
  assert.equal(buildRecapLine({ events: 2, tasksDone: 1 }, 'en'), 'Today: 2 events · 1 task done ✓');
});

test('morning brief dispatcher pushes today to Pro users only', async () => {
  const fireAt = new Date('2026-12-13T05:00:00Z'); // Sunday 07:00 in Jerusalem
  const mk = (id, pro) => ({
    _id: id,
    morningBrief: { enabled: true, time: '07:00', timezone: TZ, lang: 'he', nextFireAt: new Date(fireAt) },
    schedule: { Sunday: [{ title: 'סטנדאפ', startTime: '09:00', endTime: '09:15', recurrence: 'weekly' }] },
    proExpiresAt: pro ? '2027-01-01T00:00:00Z' : null
  });
  const users = [mk('pro', true), mk('free', false)];
  const sent = [];
  const dispatcher = createDigestDispatcher({
    kind: 'morning',
    User: fakeUserModel(users, 'morningBrief'),
    PushSubscription: { find: q => ({ lean: async () => [{ _id: `s-${q.userId}`, userId: q.userId }] }) },
    push: { send: async (sub, payload) => { sent.push({ sub, payload }); return { ok: true }; } },
    isPro: user => !!user.proExpiresAt,
    now: () => new Date(fireAt.getTime() + 20000),
    logger: { warn() {}, error() {} }
  });
  const result = await dispatcher.tick();
  assert.equal(result.fired, 1);
  assert.equal(result.skipped, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].sub.userId, 'pro');
  assert.match(sent[0].payload.title, /להיום \(יום ראשון\)/);
  assert.match(sent[0].payload.body, /09:00 סטנדאפ/);
  assert.equal(sent[0].payload.tag, 'brief-2026-12-13');
  assert.equal(users[0].morningBrief.nextFireAt.toISOString(), '2026-12-14T05:00:00.000Z');
});

test('Shabbat and Yom Tov block pushes (Rosh Hashana 5787)', () => {
  const { isYomTovTime, isRestTime, isYomTovDate } = require('../services/shabbatService');
  const loc = { timeZone: TZ };
  assert.equal(isYomTovDate('2026-09-12'), true);
  assert.equal(isYomTovDate('2026-12-10'), false);
  assert.equal(isYomTovTime(new Date('2026-09-11T14:00:00Z'), loc), false); // erev Rosh Hashana, afternoon
  assert.equal(isYomTovTime(new Date('2026-09-11T16:30:00Z'), loc), true);  // after candle-lighting
  assert.equal(isYomTovTime(new Date('2026-09-13T15:00:00Z'), loc), true);  // second day
  assert.equal(isYomTovTime(new Date('2026-09-13T17:30:00Z'), loc), false); // after havdalah
  assert.equal(isRestTime(new Date('2027-06-11T08:00:00Z'), loc), true);    // Shavuot
  assert.equal(isRestTime(new Date('2026-12-12T10:00:00Z'), loc), true);    // Shabbat
});
