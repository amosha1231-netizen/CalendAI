/**
 * Floating "talk to the AI" button (desktop web only), like Grammarly's.
 *
 * Preference: 'on' | 'off' stored in safeStorage. When never chosen, the button
 * is on by default for desktop browsers (mouse + wide screen) and off on phones,
 * tablets and inside the native apps. Position is stored as pixels from the
 * top-left corner and clamped to the window.
 */
import safeStorage from './safeStorage.js';

const PREF_KEY = 'calendai-floating-chat';
const POS_KEY = 'calendai-floating-chat-pos';
export const FLOATING_CHAT_EVENT = 'calendai-floating-chat-pref';
export const BUTTON_SIZE = 56;
const MARGIN = 8;

export function isDesktopBrowser() {
  try {
    if (typeof window === 'undefined') return false;
    if (window.Capacitor?.isNativePlatform?.()) return false;
    const fine = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    return !!fine && window.innerWidth >= 1024;
  } catch (e) {
    return false;
  }
}

export function getFloatingChatPref() {
  try {
    const v = safeStorage.getItem(PREF_KEY);
    if (v === 'on') return true;
    if (v === 'off') return false;
  } catch (e) {}
  return isDesktopBrowser();
}

export function setFloatingChatPref(on) {
  try { safeStorage.setItem(PREF_KEY, on ? 'on' : 'off'); } catch (e) {}
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(FLOATING_CHAT_EVENT, { detail: !!on }));
  } catch (e) {}
  return !!on;
}

export function clampPosition(pos, width, height, size = BUTTON_SIZE) {
  const maxX = Math.max(MARGIN, width - size - MARGIN);
  const maxY = Math.max(MARGIN, height - size - MARGIN);
  const x = Math.min(Math.max(Number(pos?.x) || 0, MARGIN), maxX);
  const y = Math.min(Math.max(Number(pos?.y) || 0, MARGIN), maxY);
  return { x, y };
}

export function defaultPosition(width, height, rtl) {
  // Bottom corner on the reading-end side, above the bottom bar.
  const x = rtl ? 24 : width - BUTTON_SIZE - 24;
  return clampPosition({ x, y: height - BUTTON_SIZE - 96 }, width, height);
}

export function getSavedPosition() {
  try {
    const raw = safeStorage.getItem(POS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (typeof p?.x === 'number' && typeof p?.y === 'number') return { x: p.x, y: p.y };
  } catch (e) {}
  return null;
}

export function savePosition(pos) {
  try { safeStorage.setItem(POS_KEY, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) })); } catch (e) {}
}
