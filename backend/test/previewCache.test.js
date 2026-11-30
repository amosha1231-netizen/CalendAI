const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createPreviewCache } = require('../services/previewCache');

const request = { text: 'קם בשמונה\nחצי שעה מתארגן', location: 'jerusalem', eventType: 'activity', duration: 60, timeZone: 'Asia/Jerusalem' };
const body = { preview: true, events: [{ title: 'קימה', startTime: '08:00', endTime: '08:00' }], aiCredits: 293 };

test('a retry of the same text within the window gets the same preview', () => {
  const cache = createPreviewCache();
  cache.set('u1', request, body);
  assert.deepEqual(cache.get('u1', { ...request, text: `  ${request.text} ` }), body);
});

test('another user, other text or other options never share a preview', () => {
  const cache = createPreviewCache();
  cache.set('u1', request, body);
  assert.equal(cache.get('u2', request), null);
  assert.equal(cache.get('u1', { ...request, text: 'משהו אחר' }), null);
  assert.equal(cache.get('u1', { ...request, timeZone: 'Europe/London' }), null);
});

test('previews expire and are dropped when the user saves', () => {
  let now = 0;
  const cache = createPreviewCache({ ttlMs: 1000, now: () => now });
  cache.set('u1', request, body);
  now = 999;
  assert.ok(cache.get('u1', request));
  now = 1001;
  assert.equal(cache.get('u1', request), null);

  cache.set('u1', request, body);
  cache.clearUser('u1');
  assert.equal(cache.get('u1', request), null);
});

test('the cache stays bounded', () => {
  const cache = createPreviewCache({ maxEntries: 3 });
  for (let i = 0; i < 10; i++) cache.set(`u${i}`, request, body);
  assert.equal(cache.size, 3);
  assert.ok(cache.get('u9', request));
  assert.equal(cache.get('u0', request), null);
});
