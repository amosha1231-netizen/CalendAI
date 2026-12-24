/**
 * The user left the app (or locked the phone) while the AI was still working
 * on a chat request, or while its proposal card was open. Tell the server, so
 * it can save the proposal itself after a few seconds and send a push
 * "I scheduled ... for you" (see backend/services/backgroundParse.js).
 * Both calls never throw.
 */
const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export function reportLeaving({ request, items, edited, lang, headers }) {
  try {
    if (typeof fetch !== 'function' || !request || !request.text) return;
    const events = Array.isArray(items) && items.length
      ? items.map(({ key, ...ev }) => ev)
      : undefined;
    fetch(`${API_BASE}/api/parse-schedule/background`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(headers || {}) },
      body: JSON.stringify({ ...request, ...(events ? { events, edited: edited === true } : {}), lang }),
      credentials: 'include',
      keepalive: true
    }).catch(() => {});
  } catch (e) {}
}

/** Resolves { saved } where saved is null, or { message, replyMessage, count } when the server already saved it. */
export async function reportBack(headers) {
  try {
    if (typeof fetch !== 'function') return { saved: null };
    const res = await fetch(`${API_BASE}/api/parse-schedule/background/back`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(headers || {}) },
      body: '{}',
      credentials: 'include'
    });
    if (!res.ok) return { saved: null };
    const data = await res.json();
    return { saved: data && data.saved ? data.saved : null };
  } catch (e) {
    return { saved: null };
  }
}
