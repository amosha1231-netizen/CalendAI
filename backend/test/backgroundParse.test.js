const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createBackgroundSaver, isAutoSaveable } = require('../services/backgroundParse');

function setup() {
  const timers = [];
  const commits = [];
  const pushes = [];
  const saver = createBackgroundSaver({
    commit: async (u, events) => { commits.push(events); return { replyMessage: 'ok', events }; },
    notify: async (u, p) => { pushes.push(p); },
    graceMs: 5000,
    setTimer: (fn) => { const t = { fn, cleared: false }; timers.push(t); return t; },
    clearTimer: (t) => { t.cleared = true; },
    logger: { error() {} }
  });
  const fire = async () => { const t = timers.filter(x => !x.cleared).pop(); t.cleared = true; await t.fn(); await new Promise(r => setImmediate(r)); };
  return { saver, timers, commits, pushes, fire };
}
const ev = { title: 'רופא', day: 'Monday', startTime: '10:00', endTime: '11:00', conflicts: [] };

test('a clean proposal is saved after the grace period and the user is told', async () => {
  const { saver, commits, pushes, fire } = setup();
  assert.equal(saver.leave('u1', { key: 'k', events: [ev], ctx: { lang: 'he' } }), 'armed');
  await fire();
  assert.equal(commits.length, 1);
  assert.match(pushes[0].body, /קבעתי לך: רופא/);
  assert.equal(saver.back('u1').saved.events.length, 1);
  assert.equal(saver.back('u1').saved, null);
});

test('coming back before the grace period cancels the save', async () => {
  const { saver, commits, timers } = setup();
  saver.leave('u1', { key: 'k', events: [ev], ctx: {} });
  assert.deepEqual(saver.back('u1'), { saved: null });
  assert.equal(timers[0].cleared, true);
  assert.equal(commits.length, 0);
  assert.equal(saver.size, 0);
});

test('leaving while the AI is still working saves once the answer arrives', async () => {
  const { saver, commits, fire } = setup();
  assert.equal(saver.leave('u1', { key: 'k', ctx: { lang: 'en' } }), 'wanted');
  assert.equal(saver.previewReady('u1', 'other', [ev]), false);
  assert.equal(saver.previewReady('u1', 'k', [ev]), true);
  await fire();
  assert.equal(commits.length, 1);
});

test('an answer for a user who never left is not saved', () => {
  const { saver } = setup();
  assert.equal(saver.previewReady('u1', 'k', [ev]), false);
});

test('a proposal that overlaps something is never saved on its own, only announced', async () => {
  const { saver, commits, pushes, fire } = setup();
  const clash = { ...ev, conflicts: [{ title: 'ישיבה' }] };
  assert.equal(saver.leave('u1', { key: 'k', events: [clash], ctx: { lang: 'he' } }), 'waiting');
  await fire();
  assert.equal(commits.length, 0);
  assert.match(pushes[0].body, /לאשר/);
  assert.equal(isAutoSaveable([ev], true), false);
  assert.equal(isAutoSaveable([]), false);
});

test('a failed save does not throw and leaves nothing to show', async () => {
  const saver = createBackgroundSaver({
    commit: async () => { throw new Error('db'); }, notify: async () => {}, graceMs: 1,
    setTimer: (fn) => { fn(); return 1; }, clearTimer() {}, logger: { error() {} }
  });
  saver.leave('u1', { key: 'k', events: [ev], ctx: {} });
  await new Promise(r => setImmediate(r));
  assert.equal(saver.back('u1').saved, null);
});

test('what was saved can be taken back: the proposal and the reminder ids come back with it', async () => {
  const timers = [];
  const saver = createBackgroundSaver({
    commit: async (u, events) => ({ events: [{ ...events[0], day: 'Monday' }], reminders: [{ id: 'r1' }, { id: 'r2' }] }),
    notify: async () => {}, graceMs: 1,
    setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer() {}, logger: { error() {} }
  });
  saver.leave('u1', { key: 'k', events: [ev], ctx: {} });
  await timers[0]();
  const { saved } = saver.back('u1');
  assert.deepEqual(saved.reminderIds, ['r1', 'r2']);
  assert.equal(saved.input[0].title, 'רופא');
  assert.equal(saved.events[0].day, 'Monday');
});
