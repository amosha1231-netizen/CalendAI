const test = require('node:test');
const assert = require('node:assert');
const { diffSchedulesForSync, carryOverIds } = require('../services/scheduleSyncDiff');
const { buildPatch, applyDiff, nextDateForDayName, MAX_DELETES_PER_SAVE } = require('../services/googleEventSync');

const ev = (over = {}) => ({ title: 'Gym', day: 'Monday', startTime: '10:00', endTime: '11:00', recurrence: 'once', targetDate: '2026-12-07', googleEventId: 'g1', ...over });
const sched = (byDay) => ({ Sunday: [], Monday: [], Tuesday: [], Wednesday: [], Thursday: [], Friday: [], Saturday: [], Today: [], ...byDay });

test('diff: a deleted linked event is removed', () => {
  const d = diffSchedulesForSync(sched({ Monday: [ev()] }), sched({}));
  assert.deepStrictEqual(d.removed.map(e => e.googleEventId), ['g1']);
  assert.strictEqual(d.changed.length, 0);
});

test('diff: a moved event is changed, with the fields that moved', () => {
  const d = diffSchedulesForSync(sched({ Monday: [ev()] }), sched({ Monday: [ev({ startTime: '10:30', endTime: '11:30' })] }));
  assert.strictEqual(d.changed.length, 1);
  assert.deepStrictEqual(d.changed[0].fields, ['startTime', 'endTime']);
});

test('diff: moving to another weekday is a change, not a delete', () => {
  const d = diffSchedulesForSync(sched({ Monday: [ev()] }), sched({ Tuesday: [ev({ day: 'Tuesday', targetDate: '2026-12-08' })] }));
  assert.strictEqual(d.removed.length, 0);
  assert.deepStrictEqual(d.changed[0].fields.sort(), ['day', 'targetDate']);
});

test('diff: unlinked events and non-synced fields are ignored', () => {
  const plain = { title: 'x', day: 'Monday', startTime: '09:00' };
  const d = diffSchedulesForSync(sched({ Monday: [plain, ev()] }), sched({ Monday: [ev({ completed: true, isTask: true })] }));
  assert.strictEqual(d.removed.length + d.changed.length + d.restored.length, 0);
});

test('diff: Today copies are not counted twice', () => {
  const e = ev();
  const d = diffSchedulesForSync(sched({ Monday: [e], Today: [e] }), sched({ Monday: [ev({ startTime: '12:00' })], Today: [e] }));
  assert.strictEqual(d.changed.length, 1);
  assert.strictEqual(d.changed[0].after.startTime, '12:00');
});

test('diff: undo of a delete restores; a new skip date is a skipped occurrence', () => {
  const d1 = diffSchedulesForSync(sched({}), sched({ Monday: [ev()] }));
  assert.strictEqual(d1.restored.length, 1);
  const series = ev({ recurrence: 'weekly', targetDate: undefined });
  const d2 = diffSchedulesForSync(sched({ Monday: [series] }), sched({ Monday: [{ ...series, skipDates: ['2026-12-14'] }] }));
  assert.deepStrictEqual(d2.skipped.map(s => s.date), ['2026-12-14']);
});

test('diff: a stale copy without the id does not delete the Google event', () => {
  const { googleEventId, ...stale } = ev();
  const d = diffSchedulesForSync(sched({ Monday: [ev()] }), sched({ Monday: [stale] }));
  assert.strictEqual(d.removed.length, 0);
});

test('carryOverIds puts the id back on a stale copy (weekday and Today)', () => {
  const { googleEventId, ...stale } = ev();
  const after = sched({ Monday: [{ ...stale }], Today: [{ ...stale }] });
  assert.strictEqual(carryOverIds(sched({ Monday: [ev()] }), after), 1);
  assert.strictEqual(after.Monday[0].googleEventId, 'g1');
  assert.strictEqual(after.Today[0].googleEventId, 'g1');
});

test('buildPatch keeps the Google date and changes only the time', () => {
  const existing = { start: { dateTime: '2026-12-07T10:00:00+02:00', timeZone: 'Asia/Jerusalem' }, end: { dateTime: '2026-12-07T11:00:00+02:00' } };
  const p = buildPatch({ title: 'Gym', day: 'Monday', startTime: '10:15 AM', endTime: '11:45 AM', recurrence: 'once' }, existing, {});
  assert.strictEqual(p.start.dateTime, '2026-12-07T10:15:00+02:00');
  assert.strictEqual(p.end.dateTime, '2026-12-07T11:45:00+02:00');
  assert.strictEqual(p.summary, 'Gym');
  assert.strictEqual(p.recurrence, undefined);
});

test('buildPatch: targetDate wins, past-midnight end goes to the next day, recurrence kept', () => {
  const existing = { start: { dateTime: '2026-12-07T10:00:00+02:00', timeZone: 'Asia/Jerusalem' }, recurrence: ['RRULE:FREQ=WEEKLY'] };
  const p = buildPatch({ title: 'Night', day: 'Tuesday', startTime: '23:00', endTime: '01:00', targetDate: '2026-12-08', recurrence: 'weekly' }, existing, {});
  assert.strictEqual(p.start.dateTime, '2026-12-08T23:00:00+02:00');
  assert.strictEqual(p.end.dateTime, '2026-12-09T01:00:00+02:00');
  assert.deepStrictEqual(p.recurrence, ['RRULE:FREQ=WEEKLY']);
  const once = buildPatch({ title: 'x', day: 'Monday', startTime: '09:00', recurrence: 'once' }, existing, {});
  assert.deepStrictEqual(once.recurrence, []);
});

test('nextDateForDayName counts from today in the zone', () => {
  const now = new Date('2026-12-05T22:30:00Z'); // Sunday 00:30 in Jerusalem
  assert.strictEqual(nextDateForDayName('Sunday', 'Asia/Jerusalem', now), '2026-12-06');
  assert.strictEqual(nextDateForDayName('Monday', 'Asia/Jerusalem', now), '2026-12-07');
});

function fakeCalendar(store) {
  const calls = [];
  return {
    calls,
    events: {
      get: async ({ eventId }) => {
        if (!store[eventId]) { const e = new Error('Not Found'); e.code = 404; throw e; }
        return { data: store[eventId] };
      },
      patch: async (args) => { calls.push(['patch', args.eventId, args.requestBody]); return { data: {} }; },
      delete: async (args) => {
        calls.push(['delete', args.eventId]);
        if (!store[args.eventId] && !String(args.eventId).includes('_')) { const e = new Error('Gone'); e.code = 410; throw e; }
        return {};
      },
      instances: async () => ({ data: { items: [
        { id: 'g1_20261207T080000Z', originalStartTime: { dateTime: '2026-12-07T10:00:00+02:00' } },
        { id: 'g1_20261214T080000Z', originalStartTime: { dateTime: '2026-12-14T10:00:00+02:00' } }
      ] } })
    }
  };
}

test('applyDiff patches, deletes, skips one occurrence and leaves Google-deleted events alone', async () => {
  const store = {
    g1: { status: 'confirmed', start: { dateTime: '2026-12-07T10:00:00+02:00', timeZone: 'Asia/Jerusalem' }, recurrence: ['RRULE:FREQ=WEEKLY'] },
    g2: { status: 'confirmed', start: { dateTime: '2026-12-08T10:00:00+02:00', timeZone: 'Asia/Jerusalem' } },
    g3: { status: 'cancelled', start: { dateTime: '2026-12-09T10:00:00+02:00', timeZone: 'Asia/Jerusalem' } }
  };
  const cal = fakeCalendar(store);
  const diff = {
    removed: [ev({ googleEventId: 'g2' }), ev({ googleEventId: 'gone' })],
    changed: [{ after: ev({ googleEventId: 'g3', startTime: '12:00' }), fields: ['startTime'] }],
    restored: [],
    skipped: [{ event: ev({ recurrence: 'weekly' }), date: '2026-12-14' }]
  };
  const results = await applyDiff('u1', diff, { calendar: cal });
  assert.deepStrictEqual(cal.calls.filter(c => c[0] === 'delete').map(c => c[1]), ['g2', 'gone', 'g1_20261214T080000Z']);
  assert.strictEqual(cal.calls.filter(c => c[0] === 'patch').length, 0, 'event deleted in Google is not brought back');
  assert.ok(results.every(r => !r.error));
});

test('applyDiff restores an event deleted from CalendAI and then undone', async () => {
  const cal = fakeCalendar({ g1: { status: 'cancelled', start: { dateTime: '2026-12-07T10:00:00+02:00', timeZone: 'Asia/Jerusalem' } } });
  await applyDiff('u1', { removed: [], changed: [], restored: [ev()], skipped: [] }, { calendar: cal });
  assert.strictEqual(cal.calls[0][0], 'patch');
  assert.strictEqual(cal.calls[0][2].status, 'confirmed');
});

test('applyDiff refuses a mass delete', async () => {
  const cal = fakeCalendar({});
  const removed = Array.from({ length: MAX_DELETES_PER_SAVE + 1 }, (_, i) => ev({ googleEventId: `x${i}` }));
  await applyDiff('u1', { removed, changed: [], restored: [], skipped: [] }, { calendar: cal });
  assert.strictEqual(cal.calls.length, 0);
});
