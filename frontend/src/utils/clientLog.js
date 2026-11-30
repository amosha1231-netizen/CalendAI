/**
 * Tell the server why a request failed on this device. An answer the phone
 * never received leaves no trace in the server logs, so without this a
 * "the request failed" message cannot be explained afterwards.
 * Never sends the user's text. Never throws.
 */
import { isNativeApp } from './nativeApp';

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

function platformLabel() {
  try {
    if (isNativeApp()) return 'native-app';
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return 'home-screen';
    return 'browser';
  } catch (e) {
    return 'unknown';
  }
}

export function reportClientError({ where, stage, status, error, elapsedMs }) {
  try {
    if (typeof fetch !== 'function') return;
    const body = JSON.stringify({
      where,
      stage,
      status: status ?? '',
      name: (error && error.name) || '',
      message: (error && error.message) || String(error || ''),
      elapsedMs: Math.round(elapsedMs || 0),
      platform: platformLabel()
    });
    fetch(`${API_BASE}/api/client-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      credentials: 'include',
      keepalive: true
    }).catch(() => {});
  } catch (e) {}
}
