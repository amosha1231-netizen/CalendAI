// Remembers the last AI preview each user got, for a few minutes.
//
// The phone can lose an answer that the server already sent and charged for
// (the app then shows "the request failed, try again"). When the user presses
// "try again" with the same text, /api/parse-schedule hands back the remembered
// preview: no second AI call and no second charge.

const crypto = require('crypto');

const TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 500;

function createPreviewCache({ ttlMs = TTL_MS, maxEntries = MAX_ENTRIES, now = () => Date.now() } = {}) {
  const entries = new Map(); // key -> { body, at }

  function keyFor(userId, request) {
    const { text, recurrence, location, eventType, duration, timeZone } = request || {};
    const fingerprint = JSON.stringify([
      String(text || '').trim(), recurrence || null, location || null,
      eventType || null, duration || null, timeZone || null
    ]);
    return `${userId}:${crypto.createHash('sha256').update(fingerprint).digest('hex')}`;
  }

  function prune() {
    const cutoff = now() - ttlMs;
    for (const [key, entry] of entries) {
      if (entry.at < cutoff) entries.delete(key);
    }
    while (entries.size > maxEntries) {
      entries.delete(entries.keys().next().value);
    }
  }

  return {
    keyFor,
    get(userId, request) {
      if (!userId) return null;
      const key = keyFor(userId, request);
      const entry = entries.get(key);
      if (!entry) return null;
      if (entry.at < now() - ttlMs) {
        entries.delete(key);
        return null;
      }
      return entry.body;
    },
    set(userId, request, body) {
      if (!userId || !body) return;
      entries.set(keyFor(userId, request), { body, at: now() });
      prune();
    },
    /** The user saved or changed their schedule: older previews may be stale. */
    clearUser(userId) {
      if (!userId) return;
      const prefix = `${userId}:`;
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) entries.delete(key);
      }
    },
    get size() {
      return entries.size;
    }
  };
}

module.exports = { createPreviewCache };
