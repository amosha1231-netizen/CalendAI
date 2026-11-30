const test = require('node:test');
const assert = require('node:assert');
const { relativeMinutes, applyRelativeTime } = require('../services/relativeTime');

test('reads relative times in Hebrew and English', () => {
  assert.strictEqual(relativeMinutes('תזכיר לי לקחת כסף עוד חמש דקות'), 5);
  assert.strictEqual(relativeMinutes('תזכורת - עוד חמש דקות לקחת כסף'), 5);
  assert.strictEqual(relativeMinutes('תזכיר לי בעוד 5 דקות לקחת כסף'), 5);
  assert.strictEqual(relativeMinutes('בעוד שעה להתקשר לאמא'), 60);
  assert.strictEqual(relativeMinutes('בעוד שעתיים לצאת'), 120);
  assert.strictEqual(relativeMinutes('בעוד חצי שעה'), 30);
  assert.strictEqual(relativeMinutes('בעוד רבע שעה'), 15);
  assert.strictEqual(relativeMinutes('בעוד 3 שעות'), 180);
  assert.strictEqual(relativeMinutes('remind me in 10 minutes to call'), 10);
  assert.strictEqual(relativeMinutes('in an hour'), 60);
  assert.strictEqual(relativeMinutes('in half an hour'), 30);
  assert.strictEqual(relativeMinutes('פגישה ביום שני ב-10'), null);
  assert.strictEqual(relativeMinutes('ריצה של 20 דקות מחר'), null);
  assert.strictEqual(relativeMinutes('meeting at 10 for 30 minutes'), null);
});

test('sets the start from the user clock, keeping the length', () => {
  const [ev] = applyRelativeTime(
    [{ title: 'לקחת כסף', day: 'Monday', startTime: '09:00 AM', endTime: '09:05 AM', isTask: true }],
    'תזכיר לי לקחת כסף עוד חמש דקות',
    { todayName: 'Monday', todayIso: '2026-11-30', nowMinutes: 10 * 60 + 55 }
  );
  assert.strictEqual(ev.startTime, '11:00 AM');
  assert.strictEqual(ev.endTime, '11:05 AM');
  assert.strictEqual(ev.day, 'Monday');
  assert.strictEqual(ev.timeSource, 'exact');
});

test('rolls to tomorrow past midnight', () => {
  const [ev] = applyRelativeTime(
    [{ title: 'x', startTime: '23:50', endTime: '23:55', targetDate: '2026-11-30' }],
    'בעוד 20 דקות',
    { todayName: 'Monday', todayIso: '2026-11-30', nowMinutes: 23 * 60 + 50 }
  );
  assert.strictEqual(ev.startTime, '00:10');
  assert.strictEqual(ev.endTime, '00:15');
  assert.strictEqual(ev.day, 'Tuesday');
  assert.strictEqual(ev.targetDate, '2026-12-01');
});

test('leaves several items and plain requests alone', () => {
  const two = [{ title: 'a', startTime: '09:00' }, { title: 'b', startTime: '10:00' }];
  assert.deepStrictEqual(applyRelativeTime(two, 'בעוד 5 דקות a ואז b', { todayName: 'Monday', nowMinutes: 600 }), two);
  const one = [{ title: 'a', startTime: '09:00' }];
  assert.deepStrictEqual(applyRelativeTime(one, 'מחר ב-9', { todayName: 'Monday', nowMinutes: 600 }), one);
});
