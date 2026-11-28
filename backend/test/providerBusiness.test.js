// Unit tests for services/providerBusiness.js (public page address, booking
// window, notification text). Pure functions, no DB.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const b = require('../services/providerBusiness');

test('normalizeSlug accepts simple addresses and lower-cases them', () => {
  assert.equal(b.normalizeSlug('Studio-Dana'), 'studio-dana');
  assert.equal(b.normalizeSlug('  dana2  '), 'dana2');
});

test('normalizeSlug rejects bad or reserved addresses', () => {
  for (const bad of ['ab', '-dana', 'dana-', 'da--na', 'דנה', 'dana dana', 'a'.repeat(41), 'admin', 'api', null, 42]) {
    assert.equal(b.normalizeSlug(bad), null, String(bad));
  }
});

test('slugFromName uses the Latin part of the name, or biz-<tail> for Hebrew names', () => {
  assert.equal(b.slugFromName('Studio Dana 2'), 'studio-dana-2');
  assert.equal(b.slugFromName('סטודיו דנה', () => 'x7k2p'), 'biz-x7k2p');
  assert.equal(b.slugFromName('סטודיו Dana!', () => 'x7k2p'), 'dana');
  assert.equal(b.slugFromName('סטודיו DN', () => 'x7k2p'), 'biz-x7k2p');
  assert.equal(b.slugFromName('Dana Hair', () => 'zz'), 'dana-hair');
});

test('booking rules fall back to defaults and are clamped', () => {
  assert.equal(b.minNoticeMinutesOf({}), b.DEFAULT_MIN_NOTICE_MINUTES);
  assert.equal(b.minNoticeMinutesOf({ minNoticeMinutes: -5 }), 0);
  assert.equal(b.maxDaysAheadOf({ maxDaysAhead: 9999 }), b.MAX_DAYS_AHEAD);
  assert.equal(b.maxDaysAheadOf(undefined), b.DEFAULT_MAX_DAYS_AHEAD);
});

test('date helpers', () => {
  assert.equal(b.daysBetweenIso('2026-11-28', '2026-11-30'), 2);
  assert.equal(b.daysBetweenIso('2026-12-31', '2027-01-01'), 1);
  assert.equal(b.addDaysIso('2026-11-30', 2), '2026-12-02');
});

test('applyBookingWindow: minimum notice today and across midnight', () => {
  const slots = [{ startMin: 9 * 60 }, { startMin: 10 * 60 }, { startMin: 23 * 60 }];
  // 09:30 now, 60 minutes notice → only 23:00 today.
  assert.deepEqual(
    b.applyBookingWindow(slots, { dateStr: '2026-11-30', todayIso: '2026-11-30', nowMin: 570, minNoticeMinutes: 60, maxDaysAhead: 60 }),
    [{ startMin: 23 * 60 }]
  );
  // 23:30 now, 12 hours notice → tomorrow's 09:00 is too soon, 23:00 is fine.
  assert.deepEqual(
    b.applyBookingWindow(slots, { dateStr: '2026-12-01', todayIso: '2026-11-30', nowMin: 23 * 60 + 30, minNoticeMinutes: 12 * 60, maxDaysAhead: 60 }),
    [{ startMin: 23 * 60 }]
  );
  // No notice keeps the old "not already started" rule.
  assert.equal(
    b.applyBookingWindow(slots, { dateStr: '2026-11-30', todayIso: '2026-11-30', nowMin: 600, minNoticeMinutes: 0, maxDaysAhead: 60 }).length,
    2
  );
});

test('applyBookingWindow: past dates and dates beyond the horizon are empty', () => {
  const slots = [{ startMin: 600 }];
  const base = { todayIso: '2026-11-30', nowMin: 0, minNoticeMinutes: 0, maxDaysAhead: 7 };
  assert.deepEqual(b.applyBookingWindow(slots, { ...base, dateStr: '2026-11-29' }), []);
  assert.deepEqual(b.applyBookingWindow(slots, { ...base, dateStr: '2026-12-08' }), []);
  assert.equal(b.applyBookingWindow(slots, { ...base, dateStr: '2026-12-07' }).length, 1);
});

test('to24h and the Hebrew booking summary', () => {
  assert.equal(b.to24h('09:45 AM'), '09:45');
  assert.equal(b.to24h('12:15 PM'), '12:15');
  assert.equal(b.to24h('12:05 AM'), '00:05');
  assert.equal(b.to24h('03:00 PM'), '15:00');
  assert.equal(
    b.bookingSummaryHe({ guestName: 'מיכל', serviceName: 'תספורת', date: '2026-11-30', day: 'Monday', startTime: '09:45 AM' }),
    'מיכל · תספורת · יום שני 30.11 09:45'
  );
});
