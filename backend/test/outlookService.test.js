const test = require('node:test');
const assert = require('node:assert');
const { buildOutlookBody, applyOutlookDiff, syncEventToOutlook, graphZone, MAX_DELETES_PER_SAVE } = require('../services/outlookService');

const ev = (over = {}) => ({ title: 'Gym', day: 'Monday', startTime: '10:00', endTime: '11:00', recurrence: 'once', targetDate: '2026-12-07', outlookEventId: 'o1', ...over });

test('buildOutlookBody: local times in a Windows zone, no rule for a one-off', () => {
  const b = buildOutlookBody(ev(), { timeZone: 'Asia/Jerusalem' });
  assert.deepStrictEqual(b.start, { dateTime: '2026-12-07T10:00:00', timeZone: 'Israel Standard Time' });
  assert.deepStrictEqual(b.end, { dateTime: '2026-12-07T11:00:00', timeZone: 'Israel Standard Time' });
  assert.strictEqual(b.recurrence, null);
  assert.strictEqual(b.subject, 'Gym');
});

test('buildOutlookBody: weekly rule on the right weekday, overnight end, AM/PM input', () => {
  const b = buildOutlookBody(ev({ startTime: '11:00 PM', endTime: '07:00 AM', recurrence: 'weekly' }), { timeZone: 'Asia/Jerusalem' });
  assert.strictEqual(b.end.dateTime, '2026-12-08T07:00:00');
  assert.deepStrictEqual(b.recurrence.pattern, { type: 'weekly', interval: 1, daysOfWeek: ['monday'] });
  assert.deepStrictEqual(b.recurrence.range, { type: 'noEnd', startDate: '2026-12-07' });
});

test('buildOutlookBody keeps the Outlook date when the event has none', () => {
  const b = buildOutlookBody(ev({ targetDate: undefined, recurrence: 'daily', startTime: '08:15' }), { existingDate: '2026-11-30' });
  assert.strictEqual(b.start.dateTime, '2026-11-30T08:15:00');
  assert.strictEqual(graphZone('Pacific/Auckland'), 'Pacific/Auckland');
});

function fakeGraph(events) {
  const calls = [];
  const request = async (method, path, body) => {
    calls.push([method, path.split('?')[0], body]);
    const id = decodeURIComponent((path.match(/\/me\/events\/([^/?]+)/) || [])[1] || '');
    if (method === 'POST') return { id: 'new-id' };
    if (path.includes('/instances')) {
      return { value: [{ id: 'o1-inst-14', start: { dateTime: '2026-12-14T10:00:00.0000000' } }, { id: 'o1-inst-21', start: { dateTime: '2026-12-21T10:00:00.0000000' } }] };
    }
    if (!events[id]) { const e = new Error('nf'); e.status = 404; throw e; }
    if (method === 'GET') return events[id];
    return null;
  };
  return { request, calls };
}

test('applyOutlookDiff: patch keeps the date, delete ignores gone events, skip deletes one occurrence', async () => {
  const g = fakeGraph({ o1: { start: { dateTime: '2026-12-07T10:00:00.0000000' } }, o2: {} });
  const diff = {
    removed: [ev({ outlookEventId: 'o2' }), ev({ outlookEventId: 'gone' })],
    changed: [{ after: ev({ targetDate: undefined, startTime: '12:30', endTime: '13:30' }), fields: ['startTime', 'endTime'] }],
    restored: [],
    skipped: [{ event: ev({ recurrence: 'weekly' }), date: '2026-12-14' }]
  };
  const results = await applyOutlookDiff(diff, { request: g.request, timeZone: 'Asia/Jerusalem' });
  const patch = g.calls.find(c => c[0] === 'PATCH');
  assert.strictEqual(patch[2].start.dateTime, '2026-12-07T12:30:00');
  assert.strictEqual(patch[2].recurrence, undefined, 'rule left alone when only the time moved');
  const deletes = g.calls.filter(c => c[0] === 'DELETE').map(c => c[1]);
  assert.deepStrictEqual(deletes, ['/me/events/o2', '/me/events/gone', '/me/events/o1-inst-14']);
  assert.ok(results.every(r => !r.error));
});

test('applyOutlookDiff refuses a mass delete', async () => {
  const g = fakeGraph({});
  const removed = Array.from({ length: MAX_DELETES_PER_SAVE + 1 }, (_, i) => ev({ outlookEventId: `x${i}` }));
  await applyOutlookDiff({ removed, changed: [], restored: [], skipped: [] }, { request: g.request });
  assert.strictEqual(g.calls.length, 0);
});

test('syncEventToOutlook stores the new id on the event', async () => {
  const g = fakeGraph({});
  const event = ev({ outlookEventId: undefined });
  const r = await syncEventToOutlook('u1', event, 'Asia/Jerusalem', { request: g.request });
  assert.strictEqual(r.success, true);
  assert.strictEqual(event.outlookEventId, 'new-id');
  assert.strictEqual(g.calls[0][0], 'POST');
  assert.strictEqual('recurrence' in g.calls[0][2], false);
});
