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

/**
 * Resolves once the app is on screen. A request cut off while the phone was
 * locked fails again if retried before the app is back. Gives up after 10
 * minutes so a forgotten tab never hangs.
 */
export function waitUntilVisible() {
  return new Promise(resolve => {
    try {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        resolve();
        return;
      }
      let timer = null;
      const done = () => {
        if (document.visibilityState === 'hidden') return;
        document.removeEventListener('visibilitychange', done);
        if (timer) clearTimeout(timer);
        resolve();
      };
      document.addEventListener('visibilitychange', done);
      timer = setTimeout(() => {
        document.removeEventListener('visibilitychange', done);
        resolve();
      }, 10 * 60 * 1000);
    } catch (e) {
      resolve();
    }
  });
}
