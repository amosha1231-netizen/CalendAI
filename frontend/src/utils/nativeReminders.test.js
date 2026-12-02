// Run: node --test src/utils/nativeReminders.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReminderPings, NAG_MS } from './nativeReminders.js';

test('buildReminderPings keeps the soonest future pings of active reminders', () => {
  const now = Date.parse('2026-11-26T08:00:00Z');
  const reminders = [
    { id: 'a', active: true, nag: false, upcoming: ['2026-11-26T07:00:00Z', '2026-11-27T09:00:00Z', '2026-11-26T09:00:00Z'] },
    { id: 'b', active: false, nag: false, upcoming: ['2026-11-26T08:30:00Z'] },
    { id: 'c', active: true, nag: false, upcoming: ['2026-11-26T08:15:00Z', 'not a date'] },
    { id: 'd', active: true, nag: false }
  ];
  const pings = buildReminderPings(reminders, now, 10);
  assert.deepEqual(pings.map(p => `${p.reminder.id}@${new Date(p.at).toISOString()}`), [
    'c@2026-11-26T08:15:00.000Z', 'a@2026-11-26T09:00:00.000Z', 'a@2026-11-27T09:00:00.000Z'
  ]);
  assert.equal(buildReminderPings(reminders, now, 2).length, 2);
  assert.deepEqual(buildReminderPings(null, now), []);
});

test('a reminder pings again every 5 minutes, 3 times, until it is done', () => {
  const now = Date.parse('2026-12-03T07:00:00Z');
  const occurrence = '2026-12-03T07:30:00Z';
  const pings = buildReminderPings([{ id: 'fridge', active: true, upcoming: [occurrence] }], now, 10);
  assert.deepEqual(pings.map(p => p.repeat), [0, 1, 2, 3]);
  assert.equal(pings[1].at - pings[0].at, NAG_MS);
  assert.ok(pings.every(p => p.occurrence === Date.parse(occurrence)));
});

test('a notification (nag: false) pings once', () => {
  const now = Date.parse('2026-12-03T07:00:00Z');
  const pings = buildReminderPings([{ id: 'n', active: true, nag: false, upcoming: ['2026-12-03T07:30:00Z'] }], now, 10);
  assert.equal(pings.length, 1);
});

test('a confirmed occurrence has no repeats left; one still waiting keeps its repeats', () => {
  const now = Date.parse('2026-12-03T07:32:00Z');
  const fired = '2026-12-03T07:30:00Z';
  const waiting = buildReminderPings([{ id: 'w', active: true, nagFireAt: fired, upcoming: [] }], now, 10);
  assert.deepEqual(waiting.map(p => p.repeat), [1, 2, 3]);
  const done = buildReminderPings([{ id: 'd', active: true, nagFireAt: fired, ackedFireAt: fired, upcoming: [] }], now, 10);
  assert.equal(done.length, 0);
});
