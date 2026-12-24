/**
 * A guest who confirmed a meeting can add it to their own CalendAI calendar.
 * Someone without an account signs in with Google first, so the meeting waits
 * in safeStorage across the sign-in round trip and is added once they are in.
 * Nothing here runs at module load.
 */
import safeStorage from './safeStorage';

const KEY = 'calendai-pending-meeting';
const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

const pad = (n) => String(n).padStart(2, '0');
const clock = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/** { title, date, startMin, durationMin, timeZone, meetLink } -> the shape the server takes, or null. */
export function toImportBody(m) {
  if (!m || !m.title || !m.date || !Number.isFinite(m.startMin)) return null;
  const endMin = Math.min(m.startMin + (Number(m.durationMin) || 30), 23 * 60 + 59);
  return { title: String(m.title).slice(0, 200), date: m.date, startTime: clock(m.startMin), endTime: clock(endMin), timeZone: m.timeZone || 'Asia/Jerusalem', meetLink: m.meetLink || undefined };
}

export function savePendingMeeting(m) {
  const body = toImportBody(m);
  if (!body) return false;
  try { safeStorage.setItem(KEY, JSON.stringify(body)); return true; } catch (e) { return false; }
}

export function getPendingMeeting() {
  try {
    const raw = safeStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export function clearPendingMeeting() {
  try { safeStorage.removeItem(KEY); } catch (e) {}
}

function authHeaders() {
  let token = null;
  try { token = safeStorage.getItem('token') || safeStorage.getItem('calendai-jwt'); } catch (e) {}
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

/**
 * Adds a meeting to the signed-in user's calendar.
 * Returns { ok: true, added, already } | { ok: false, final } (final: a retry cannot help) | null on network failure.
 */
export async function importMeeting(body) {
  if (!body) return null;
  try {
    const res = await fetch(`${API_BASE}/api/invites/import`, { method: 'POST', headers: authHeaders(), credentials: 'include', body: JSON.stringify(body) });
    if (res.status === 401 || res.status >= 500 || res.status === 429) return null;
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, added: !!data.added, already: !!data.already } : { ok: false, final: true };
  } catch (e) {
    return null;
  }
}

/** Adds the meeting that waited through sign-in. Same return as importMeeting; null when nothing waits. */
export async function importPendingMeeting() {
  const body = getPendingMeeting();
  if (!body) return null;
  const result = await importMeeting(body);
  if (result && (result.ok || result.final)) clearPendingMeeting();
  return result;
}
