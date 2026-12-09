/**
 * Opening an email draft from a share button.
 *
 * window.open('mailto:...', '_blank') opens an empty about:blank tab in desktop
 * browsers, and nothing at all happens when the computer has no mail app set
 * up. So:
 *  - phone, tablet and the native app: go straight to the mail app with a
 *    same-tab mailto: navigation (Capacitor hands it to the system).
 *  - desktop: let the user pick Gmail / Outlook on the web, or the mail app.
 *
 * Every browser access is lazy and guarded (iOS rules in CLAUDE.md).
 */
import { isNativeApp } from './nativeApp';

export function mailtoUrl({ to = '', subject = '', body = '' } = {}) {
  return `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function gmailComposeUrl({ to = '', subject = '', body = '' } = {}) {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function outlookComposeUrl({ to = '', subject = '', body = '' } = {}) {
  return `https://outlook.live.com/mail/0/deeplink/compose?to=${encodeURIComponent(to)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** True where mailto: reliably opens a mail app: native app, phones, tablets. */
export function prefersMailApp() {
  try {
    if (isNativeApp()) return true;
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    if (/iPhone|iPad|iPod|Android|Mobile/i.test(ua)) return true;
    // iPadOS reports itself as a Mac; touch points give it away.
    if (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1) return true;
    return false;
  } catch (e) {
    return false;
  }
}

/** Same-tab mailto: navigation (never window.open, which leaves about:blank). */
export function openMailApp(email) {
  try {
    if (typeof window === 'undefined') return;
    window.location.href = mailtoUrl(email);
  } catch (e) {}
}

/** Open a web mail composer in a new tab, falling back to the same tab. */
export function openWebMail(url) {
  try {
    if (typeof window === 'undefined') return;
    const w = window.open(url, '_blank', 'noopener');
    if (!w) window.location.href = url;
  } catch (e) {
    try { window.location.href = url; } catch (e2) {}
  }
}
