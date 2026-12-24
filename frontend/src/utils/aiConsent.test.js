// Run: node --test src/utils/aiConsent.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { isAiEndpoint } from './aiConsent.js';

test('matches the endpoints that send data to the AI service', () => {
  for (const u of ['/api/parse-schedule', 'https://x.onrender.com/api/parse-image', '/api/events/quick-add', '/api/reschedule', '/api/parse-schedule/confirm', '/api/booking/ai-find-slot']) {
    assert.equal(isAiEndpoint(u), true, u);
  }
});

test('does not match other endpoints', () => {
  for (const u of ['/api/schedule', '/api/shabbat/status', '/api/parse-schedule-x', '/api/events']) {
    assert.equal(isAiEndpoint(u), false, u);
  }
});
