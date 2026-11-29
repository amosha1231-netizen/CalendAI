// Course homework rules that need no database.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const hw = require('../services/courseHomework');

const NOW = new Date('2026-11-29T10:00:00Z'); // Sunday, 12:00 in Israel

test('join codes are 6 easy letters and normalize from what people type', () => {
  const code = hw.makeJoinCode();
  assert.match(code, /^[A-HJKMNP-Z2-9]{6}$/);
  assert.equal(hw.normalizeCode(' ab-c 23x '), 'ABC23X');
  assert.equal(hw.normalizeCode('x'), '');
  assert.equal(hw.normalizeCode('<script>'), 'SCRIPT');
});

test('course name is required, trimmed and checked for slurs', () => {
  assert.deepEqual(hw.checkCourseInput({ title: '  מבוא   למדעי המחשב ' }), { title: 'מבוא למדעי המחשב', emoji: '📚' });
  assert.equal(hw.checkCourseInput({ title: '' }).code, 'empty');
  assert.equal(hw.checkCourseInput({ title: 'x'.repeat(81) }).code, 'too_long');
  assert.equal(hw.checkCourseInput({ title: 'קורס fuck' }).code, 'blocked');
});

test('assignment: due date in Israel time, default end of day', () => {
  const r = hw.checkAssignmentInput({ title: 'תרגיל 3', dueDate: '2026-12-03' }, NOW);
  assert.equal(r.dueTime, '23:59');
  assert.equal(r.dueAt.toISOString(), '2026-12-03T21:59:00.000Z'); // winter: UTC+2
  const summer = hw.checkAssignmentInput({ title: 'x', dueDate: '2027-06-10', dueTime: '09:30' }, NOW);
  assert.equal(summer.dueAt.toISOString(), '2027-06-10T06:30:00.000Z'); // summer: UTC+3
});

test('assignment: bad dates, times, links and past dates are refused', () => {
  assert.equal(hw.checkAssignmentInput({ title: 'x', dueDate: '2026-02-30' }, NOW).code, 'date');
  assert.equal(hw.checkAssignmentInput({ title: 'x', dueDate: '2026-12-03', dueTime: '25:00' }, NOW).code, 'time');
  assert.equal(hw.checkAssignmentInput({ title: 'x', dueDate: '2026-11-20' }, NOW).code, 'past');
  assert.equal(hw.checkAssignmentInput({ title: 'x', dueDate: '2026-12-03', link: 'javascript:alert(1)' }, NOW).code, 'link');
  assert.equal(hw.checkAssignmentInput({ title: '', dueDate: '2026-12-03' }, NOW).code, 'empty');
});

test('assignment: a link without https gets it', () => {
  const r = hw.checkAssignmentInput({ title: 'x', dueDate: '2026-12-03', link: 'drive.google.com/file/abc' }, NOW);
  assert.equal(r.link, 'https://drive.google.com/file/abc');
});

test('the reminder is 18:00 Israel the evening before, or none once that passed', () => {
  assert.equal(hw.reminderInstant('2026-12-03', NOW).toISOString(), '2026-12-02T16:00:00.000Z');
  assert.equal(hw.reminderInstant('2026-11-29', NOW), null);
});

test('push texts name the course, the homework and the day', () => {
  const course = { title: 'מבני נתונים', emoji: '🧮' };
  const t = hw.pushText('new', { course, assignment: { title: 'תרגיל 3', dueDate: '2026-12-03', dueTime: '23:59' } });
  assert.equal(t.title, '🧮 מבני נתונים: שיעורי בית חדשים');
  assert.equal(t.body, 'תרגיל 3\nהגשה: יום חמישי 3.12');
  const m = hw.pushText('moved', { course, assignment: { title: 'תרגיל 3', dueDate: '2026-12-04', dueTime: '10:00' } });
  assert.match(m.body, /יום שישי 4\.12 עד 10:00/);
});

test('reminder dispatcher: claims once, skips Shabbat and members who already submitted', async () => {
  const a = { _id: 'a1', courseId: 'c1', title: 'תרגיל', dueDate: '2026-12-03', dueTime: '23:59', dueAt: new Date('2026-12-03T21:59:00Z'), remindAt: new Date('2026-12-02T16:00:00Z') };
  const claimed = new Set();
  const pushed = [];
  const deps = {
    Assignment: {
      find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [a] }) }) }),
      findOneAndUpdate: async q => (claimed.has(q._id) ? null : (claimed.add(q._id), { _id: q._id }))
    },
    Course: { findById: () => ({ select: () => ({ lean: async () => ({ title: 'קורס', members: [{ userId: 'u1' }, { userId: 'u2' }] }) }) }) },
    AssignmentStatus: { find: () => ({ select: () => ({ lean: async () => [{ userId: 'u2' }] }) }) },
    notifyUser: async (userId, msg) => { pushed.push([userId, msg.title]); return { sent: 1 }; },
    now: () => new Date('2026-12-02T16:05:00Z')
  };
  const shabbat = hw.createHomeworkReminderDispatcher({ ...deps, isShabbatAt: () => true });
  assert.deepEqual(await shabbat.tick(), { sent: 0 });
  const d = hw.createHomeworkReminderDispatcher({ ...deps, isShabbatAt: () => false });
  assert.deepEqual(await d.tick(), { sent: 1 });
  assert.deepEqual(pushed, [['u1', '📚 קורס: הגשה מחר']]);
  assert.deepEqual(await d.tick(), { sent: 0 }); // already claimed
});
