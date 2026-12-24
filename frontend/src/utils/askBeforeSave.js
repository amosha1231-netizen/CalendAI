/**
 * "Ask me before saving": when on, the AI's proposal always waits on the
 * approval card instead of being saved right away with a "fix" button.
 * Stored on this device only. Never throws.
 */
import safeStorage from './safeStorage';

const KEY = 'calendai-ask-before-save';

export function getAskBeforeSave() {
  try { return safeStorage.getItem(KEY) === '1'; } catch (e) { return false; }
}

export function setAskBeforeSave(on) {
  try { safeStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {}
  return on === true;
}
