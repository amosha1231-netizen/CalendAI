const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../services/reminderSchedule');
const { createDispatcher } = require('../services/reminderDispatcher');
const { isSinglePingText, NAG_INTERVAL_MS } = require('../services/reminderNag');
const c = require('../services/chatCancel');

const IL = 'Asia/Jerusalem';

function store(docs) {
  const rows = docs.map(d => ({ ...d }));
  const matches = (row, q) => Object.entries(q).every(([k, v]) => {
    if (v && typeof v === 'object' && '$lte' in v) return row[k] && row[k] <= v.$lte;
    if (v instanceof Date) return row[k] && row[k].getTime() === v.getTime();
    return String(row[k]) === String(v);
  });
  const chain = list => ({ sort: () => chain(list), limit: () => chain(list), lean: async () => list.map(r => ({ ...r })) });
  return {
    rows,
    find: q => chain(rows.filter(r => matches(r, q))),
    findOneAndUpdate: async (q, u) => { const row = rows.find(r => matches(r, q)); if (!row) return null; Object.assign(row, u.$set); return { ...row }; },
    updateOne: async (q, u) => { const row = rows.find(r => matches(r, q)); if (row) Object.assign(row, u.$set); return {}; },
    deleteOne: async () => ({})
  };
}

test('skipDates skips one weekly occurrence only', () => {
  // Thursday 2026-12-03 09:30 Israel = 07:30Z
  const r = { frequency: 'weekly', daysOfWeek: [4], time: '09:30', timezone: IL };
  const after = new Date('2026-12-02T10:00:00Z');
  assert.equal(s.computeNextFire(r, after).toISOString(), '2026-12-03T07:30:00.000Z');
  assert.equal(s.computeNextFire({ ...r, skipDates: ['2026-12-03'] }, after).toISOString(), '2026-12-10T07:30:00.000Z');
});

test('"התראה" / "notify" asks for a single ping; "תזכיר לי" for a repeating reminder', () => {
  assert.equal(isSinglePingText('שלח לי התראה ביום חמישי ב-9:30'), true);
  assert.equal(isSinglePingText('notify me at 9'), true);
  assert.equal(isSinglePingText('תזכיר לי כל יום חמישי בתשע וחצי לכבות אור במקרר'), false);
  assert.equal(s.sanitizeReminderInput({ title: 'x', time: '09:30', frequency: 'daily' }, { timeZone: IL }).value.nag, true);
  assert.equal(s.sanitizeReminderInput({ title: 'x', time: '09:30', frequency: 'daily', nag: false }, { timeZone: IL }).value.nag, false);
});

test('a reminder repeats 3 times, 5 minutes apart, then stops; a confirmed one stops at once', async () => {
  const due = new Date('2026-12-03T07:30:00Z');
  const Reminder = store([
    { _id: 'r1', userId: 'u1', title: 'מקרר', time: '09:30', frequency: 'weekly', daysOfWeek: [4], timezone: IL, active: true, nextFireAt: due },
    { _id: 'n1', userId: 'u1', title: 'פינג', time: '09:30', frequency: 'weekly', daysOfWeek: [4], timezone: IL, active: true, nag: false, nextFireAt: due }
  ]);
  const PushSubscription = store([{ _id: 's1', userId: 'u1' }]);
  const sent = [];
  let clock = new Date(due.getTime() + 10000);
  const push = { send: async (sub, p) => { sent.push(`${p.reminderId}:${p.repeat}`); return { ok: true }; } };
  const d = createDispatcher({ Reminder, PushSubscription, push, now: () => clock, logger: { warn() {}, error() {} } });

  await d.tick();
  assert.deepEqual(sent.sort(), ['n1:0', 'r1:0']);
  for (let k = 1; k <= 4; k++) {
    clock = new Date(due.getTime() + k * NAG_INTERVAL_MS + 10000);
    await d.tick();
  }
  assert.deepEqual(sent.filter(x => x.startsWith('r1')), ['r1:0', 'r1:1', 'r1:2', 'r1:3']);
  assert.deepEqual(sent.filter(x => x.startsWith('n1')), ['n1:0']);
  assert.equal(Reminder.rows[0].nextNagAt, null);

  // Next week, confirmed after the first ping: no repeats.
  const week2 = new Date('2026-12-10T07:30:00Z');
  clock = new Date(week2.getTime() + 10000);
  sent.length = 0;
  await d.tick();
  Reminder.rows[0].ackedFireAt = week2;
  clock = new Date(week2.getTime() + NAG_INTERVAL_MS + 10000);
  await d.tick();
  assert.deepEqual(sent.filter(x => x.startsWith('r1')), ['r1:0']);
});

test('the ping opens the app with ack= so opening it confirms it', async () => {
  const due = new Date('2026-12-03T07:30:00Z');
  const Reminder = store([{ _id: 'r1', userId: 'u1', title: 'מקרר', time: '09:30', frequency: 'daily', timezone: IL, active: true, nextFireAt: due }]);
  const payloads = [];
  const d = createDispatcher({ Reminder, PushSubscription: store([{ _id: 's1', userId: 'u1' }]), push: { send: async (sub, p) => { payloads.push(p); return { ok: true }; } }, now: () => new Date(due.getTime() + 1000), logger: { warn() {}, error() {} } });
  await d.tick();
  assert.match(payloads[0].url, /ack=r1&at=2026-12-03T07%3A30%3A00.000Z/);
});

test('cancel intent: opening verb only, delete vs skip', () => {
  assert.deepEqual(c.parseCancelIntent('בטל את התזכורת על המקרר'), { mode: 'delete', scope: 'all', all: false, words: ['המקרר'] });
  assert.equal(c.parseCancelIntent('דלג השבוע על חוג').mode, 'skip');
  assert.equal(c.parseCancelIntent('בטל רק השבוע את המקרר').scope, 'next');
  assert.equal(c.parseCancelIntent('תבטל מחר את הגינה').scope, 'tomorrow');
  assert.equal(c.parseCancelIntent('cancel the fridge reminder').mode, 'delete');
  assert.equal(c.parseCancelIntent('להתקשר לבנק לבטל כרטיס'), null);
  assert.equal(c.parseCancelIntent('בטלן'), null);
});

test('cancel finds a weekly task by a word of its title and removes the whole series in one step', () => {
  const schedule = {
    Thursday: [{ title: 'לכבות אור במקרר', startTime: '09:30', endTime: '09:30', recurrence: 'weekly', isTask: true }],
    Monday: [{ title: 'ריצה', startTime: '07:00', endTime: '08:00', recurrence: 'weekly' }]
  };
  const items = c.findCancelTargets({ intent: c.parseCancelIntent('בטל את התזכורת על המקרר'), schedule, todayIso: '2026-12-02' });
  assert.equal(items.length, 1);
  assert.equal(items[0].recurring, true);
  const out = c.applyToSchedule(schedule, items, 'delete');
  assert.equal(out.changed, 1);
  assert.deepEqual(out.taskTitles.deleted, ['לכבות אור במקרר']);
  assert.equal(schedule.Thursday.length, 0);
  assert.equal(schedule.Monday.length, 1);
});

test('skip marks only the next date; the series stays', () => {
  const schedule = { Thursday: [{ title: 'חוג', startTime: '17:00', endTime: '18:00', recurrence: 'weekly' }] };
  const items = c.findCancelTargets({ intent: c.parseCancelIntent('דלג השבוע על החוג'), schedule, todayIso: '2026-12-02' });
  assert.equal(items[0].date, '2026-12-03');
  c.applyToSchedule(schedule, items, 'skip');
  assert.deepEqual(schedule.Thursday[0].skipDates, ['2026-12-03']);
  const { eventOccursOnDate } = require('../services/scheduleOccurrence');
  assert.equal(eventOccursOnDate(schedule.Thursday[0], '2026-12-03', '2026-12-02'), false);
  assert.equal(eventOccursOnDate(schedule.Thursday[0], '2026-12-10', '2026-12-02'), true);
});

test('"cancel all reminders" lists reminders and tasks, not every event', () => {
  const schedule = { Monday: [{ title: 'ריצה', startTime: '07:00', recurrence: 'weekly' }] };
  const reminders = [{ _id: 'a', title: 'כדור', time: '08:00', frequency: 'daily', active: true, kind: 'reminder' }];
  const items = c.findCancelTargets({ intent: c.parseCancelIntent('בטל את כל התזכורות'), schedule, reminders, todayIso: '2026-12-02' });
  assert.deepEqual(items.map(i => i.title), ['כדור']);
});

test('preview card choice (nag) survives confirm and reaches the reminder spec', () => {
  const { sanitizeConfirmedEvents } = require('../services/parsedEvents');
  const [ev] = sanitizeConfirmedEvents([{ title: 'לשלוח הודעה ליעל', day: 'Sunday', startTime: '07:30', isReminder: true, nag: false }]);
  assert.equal(ev.nag, false);
  const { reminders } = s.reminderSpecsFromEvents([ev], { timeZone: IL, todayName: 'Saturday', now: new Date('2026-12-05T20:00:00Z') });
  assert.equal(reminders[0].nag, false);
  const [plain] = sanitizeConfirmedEvents([{ title: 'פגישה', day: 'Sunday', startTime: '10:00', nag: false }]);
  assert.equal(plain.nag, undefined);
  assert.ok(isSinglePingText('התראה להיום בשבע וחצי בבוקר לשלוח הודעה ליעל'));
});
