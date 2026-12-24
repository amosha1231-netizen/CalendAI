/**
 * AI consent
 *
 * Before the first request that sends the user's data to the third-party AI
 * service (Anthropic, Claude), the app explains what is sent and to whom and
 * asks for permission (App Store guidelines 5.1.1(i) / 5.1.2(i)).
 * authFetch calls ensureAiConsent() for the AI endpoints; AiConsentModal
 * listens for the request event and shows the dialog.
 */
import safeStorage from './safeStorage.js';

const CONSENT_KEY = 'calendai-ai-consent';
export const AI_CONSENT_EVENT = 'calendai:ai-consent-request';

const AI_PATHS = [
  '/api/parse-schedule',
  '/api/parse-image',
  '/api/events/quick-add',
  '/api/reschedule',
  '/api/booking/ai-find-slot'
];

export function isAiEndpoint(url) {
  try {
    const path = new URL(url, 'https://x.invalid').pathname;
    return AI_PATHS.some(p => path === p || path.startsWith(`${p}/`));
  } catch (e) {
    return false;
  }
}

export function hasAiConsent() {
  try {
    return safeStorage.getItem(CONSENT_KEY) === 'yes';
  } catch (e) {
    return false;
  }
}

export function setAiConsent(granted) {
  try {
    if (granted) safeStorage.setItem(CONSENT_KEY, 'yes');
    else safeStorage.removeItem(CONSENT_KEY);
  } catch (e) {}
}

let pending = null;

/** Resolves true when the user has agreed (asks once; concurrent calls share one dialog). */
export function ensureAiConsent() {
  if (hasAiConsent()) return Promise.resolve(true);
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (pending) return pending;
  pending = new Promise(resolve => {
    try {
      window.dispatchEvent(new CustomEvent(AI_CONSENT_EVENT, {
        detail: { resolve: granted => { pending = null; setAiConsent(!!granted); resolve(!!granted); } }
      }));
    } catch (e) {
      pending = null;
      resolve(false);
    }
  });
  return pending;
}
