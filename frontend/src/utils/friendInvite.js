/**
 * Friend invite links: www.calendai.org/?invite=<code> gives a close friend a
 * free Pro month after signing in with Google or Apple (backend
 * services/friendInvites.js).
 *
 * The code is kept in safeStorage until it is redeemed, so it survives the
 * Google sign-in round trip. Nothing here runs at module load.
 */
import { useEffect, useState } from 'react';
import safeStorage from './safeStorage';

const STORAGE_KEY = 'calendai-friend-invite';
const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const CODE_RE = /^[A-HJKMNP-Z2-9]{8}$/;

function normalize(code) {
  const c = String(code || '').trim().toUpperCase();
  return CODE_RE.test(c) ? c : '';
}

/**
 * Reads ?invite= from the address bar once, stores it, and removes it from the
 * URL. Returns the pending code (new or stored earlier), or ''.
 */
export function captureInviteFromUrl() {
  try {
    if (typeof window !== 'undefined' && window.location) {
      const url = new URL(window.location.href);
      const fromUrl = normalize(url.searchParams.get('invite'));
      if (url.searchParams.has('invite')) {
        url.searchParams.delete('invite');
        window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
      }
      if (fromUrl) {
        try { safeStorage.setItem(STORAGE_KEY, fromUrl); } catch (e) {}
        return fromUrl;
      }
    }
  } catch (e) {}
  return getPendingInvite();
}

export function getPendingInvite() {
  try {
    return normalize(safeStorage.getItem(STORAGE_KEY));
  } catch (e) {
    return '';
  }
}

export function clearPendingInvite() {
  try { safeStorage.removeItem(STORAGE_KEY); } catch (e) {}
}

/** { valid, inviterName, freeDays } for the landing-page banner; null on network failure. */
export async function checkInvite(code) {
  const c = normalize(code);
  if (!c) return { valid: false };
  try {
    const res = await fetch(`${API_BASE}/api/friend-invites/check/${c}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

/**
 * Redeems the pending code for the signed-in user.
 * Returns { ok: true, freeDays, proExpiresAt } | { ok: false, reason } | null (nothing pending or network failure).
 * The stored code is dropped once the server gave a final answer, except
 * 'sign_in_with_google', so the friend can still sign in with Google and get it.
 */
export async function redeemPendingInvite() {
  const code = getPendingInvite();
  if (!code) return null;
  try {
    const res = await fetch(`${API_BASE}/api/friend-invites/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ code })
    });
    if (res.status === 401 || res.status >= 500) return null;
    const body = await res.json().catch(() => null);
    if (!body) return null;
    if (body.ok || body.reason !== 'sign_in_with_google') clearPendingInvite();
    return body;
  } catch (e) {
    return null;
  }
}

/** Is the open "free month for new sign-ups" promotion on? false on network failure. */
export async function checkPromo() {
  try {
    const res = await fetch(`${API_BASE}/api/friend-invites/promo`, { cache: 'no-store' });
    if (!res.ok) return false;
    const body = await res.json();
    return !!body.active;
  } catch (e) {
    return false;
  }
}

/** React hook: true while the open promotion is on (one request per page load). */
let promoActivePromise = null;
export function usePromoActive() {
  const [active, setActive] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!promoActivePromise) promoActivePromise = checkPromo();
    promoActivePromise.then(v => { if (alive) setActive(!!v); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return active;
}

const PROMO_TRIED_KEY = 'calendai-promo-tried';

/**
 * A just-signed-in account tries the open promotion once (the server decides:
 * new account, Google/Apple, limits). Returns { ok: true, ... } when the month was
 * given, otherwise null — silent, nobody needs to hear why a returning user
 * does not get it.
 */
export async function claimPromoOnce(userId) {
  try {
    const key = `${PROMO_TRIED_KEY}:${userId || ''}`;
    if (!userId || safeStorage.getItem(key)) return null;
    const res = await fetch(`${API_BASE}/api/friend-invites/promo/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: '{}'
    });
    if (res.status === 401 || res.status >= 500) return null;
    const body = await res.json().catch(() => null);
    if (!body) return null;
    // Final answers are remembered; "promo_off" is not, so it can work once it is switched on.
    if (body.ok || (body.reason && body.reason !== 'promo_off')) {
      try { safeStorage.setItem(key, '1'); } catch (e) {}
    }
    return body.ok ? body : null;
  } catch (e) {
    return null;
  }
}

/** Text for a redeem answer. */
export function friendInviteMessage(result, lang) {
  const he = lang === 'he';
  if (result?.ok) {
    let until = '';
    try {
      const d = new Date(result.proExpiresAt);
      if (!isNaN(d.getTime())) until = d.toLocaleDateString(he ? 'he-IL' : 'en-GB', { day: 'numeric', month: 'long' });
    } catch (e) {}
    return {
      title: he ? 'קיבלת חודש Pro מתנה 🎁' : 'You got a free Pro month 🎁',
      body: he
        ? `חבר הזמין אותך ל-CalendAI. כל האפשרויות של Pro פתוחות לך${until ? ` עד ${until}` : ''}, בלי כרטיס אשראי ובלי חיוב אוטומטי. אם תרצה להמשיך אחר כך, מחכה לך הנחה של חבר.`
        : `A friend invited you to CalendAI. Everything in Pro is open to you${until ? ` until ${until}` : ''}, with no card and no automatic charge. If you want to keep it afterwards, a friend discount is waiting for you.`
    };
  }
  const reasons = {
    sign_in_with_google: he
      ? 'המתנה ניתנת למי שנכנס עם Google או Apple. התנתק והיכנס עם Google, והמתנה תחכה לך.'
      : 'The gift is for accounts that sign in with Google or Apple. Sign out and sign in with Google, and it will be waiting.',
    already_used_one: he ? 'כבר קיבלת חודש מתנה מחבר בעבר, אז הקישור הזה נשאר לחבר אחר.' : 'You already got a friend gift before, so this link stays for someone else.',
    already_pro: he ? 'יש לך כבר מנוי Pro פעיל, אז הקישור הזה נשאר לחבר אחר.' : 'You already have an active Pro subscription, so this link stays for someone else.',
    used: he ? 'מישהו כבר השתמש בקישור הזה. אפשר לבקש מהחבר קישור חדש.' : 'This link was already used. You can ask your friend for a new one.',
    expired: he ? 'תוקף הקישור הזה עבר. אפשר לבקש מהחבר קישור חדש.' : 'This link has expired. You can ask your friend for a new one.',
    own_link: he ? 'זה קישור שיצרת בעצמך. שלח אותו לחבר.' : 'This is a link you made. Send it to a friend.',
    not_found: he ? 'הקישור הזה לא תקין. בדוק שהעתקת אותו במלואו.' : 'This link is not valid. Check that it was copied in full.'
  };
  return {
    title: he ? 'קישור ההזמנה' : 'Invite link',
    body: reasons[result?.reason] || reasons.not_found
  };
}
