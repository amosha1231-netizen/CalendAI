/**
 * Web checkout helper: Paddle (Paddle.js overlay), or Lemon Squeezy until
 * Paddle is configured on the server.
 *
 * Opens the checkout as an overlay inside CalendAI (Lemon.js), so the user
 * never leaves the app and keeps their login. If Lemon.js cannot load, falls
 * back to a full-page redirect; the backend sets a redirect_url that brings
 * the buyer back to this app with ?payment=success.
 */

const LEMON_JS_URL = 'https://app.lemonsqueezy.com/js/lemon.js';

// Window event the app listens to so it can refresh the user's credits.
export const CREDITS_PURCHASED_EVENT = 'calendai:credits-purchased';

export function notifyCreditsPurchased() {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(CREDITS_PURCHASED_EVENT));
  } catch (e) {}
}

let lemonLoadPromise = null;

function loadLemonJs() {
  if (lemonLoadPromise) return lemonLoadPromise;
  lemonLoadPromise = new Promise((resolve, reject) => {
    try {
      if (typeof window === 'undefined' || typeof document === 'undefined') {
        reject(new Error('No browser environment'));
        return;
      }
      if (window.LemonSqueezy) {
        resolve(window.LemonSqueezy);
        return;
      }
      const script = document.createElement('script');
      script.src = LEMON_JS_URL;
      script.defer = true;
      const timer = setTimeout(() => reject(new Error('Lemon.js load timeout')), 8000);
      script.onload = () => {
        clearTimeout(timer);
        try {
          if (typeof window.createLemonSqueezy === 'function') window.createLemonSqueezy();
        } catch (e) {}
        if (window.LemonSqueezy) resolve(window.LemonSqueezy);
        else reject(new Error('Lemon.js unavailable'));
      };
      script.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Lemon.js failed to load'));
      };
      document.head.appendChild(script);
    } catch (e) {
      reject(e);
    }
  }).catch((err) => {
    lemonLoadPromise = null; // allow a retry next time
    throw err;
  });
  return lemonLoadPromise;
}

/**
 * Parse the /create-checkout response without throwing on an empty or HTML body
 * (e.g. the Vite dev proxy answers 500 with no body when the backend is down).
 * @returns {Promise<{ url?: string, error?: string }>}
 */
export async function readCheckoutResponse(res, lang) {
  let text = '';
  try { text = await res.text(); } catch (e) {}
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object') return data;
  } catch (e) {}
  if (res.ok) return { error: lang === 'he' ? 'תשובה לא תקינה מהשרת.' : 'Invalid response from server.' };
  return {
    error: lang === 'he'
      ? `השרת לא זמין כרגע (${res.status}). ודא שהשרת (backend) רץ ונסה שוב.`
      : `The server is unavailable (${res.status}). Make sure the backend is running and try again.`
  };
}

// ── Paddle (Paddle.js overlay) ──────────────────

const PADDLE_JS_URL = 'https://cdn.paddle.com/paddle/v2/paddle.js';
let paddleLoadPromise = null;
let paddleSuccessHandler = null;

function loadPaddleJs(config) {
  if (paddleLoadPromise) return paddleLoadPromise;
  paddleLoadPromise = new Promise((resolve, reject) => {
    try {
      if (typeof window === 'undefined' || typeof document === 'undefined') {
        reject(new Error('No browser environment'));
        return;
      }
      const script = document.createElement('script');
      script.src = PADDLE_JS_URL;
      script.async = true;
      const timer = setTimeout(() => reject(new Error('Paddle.js load timeout')), 10000);
      script.onload = () => {
        clearTimeout(timer);
        try {
          if (config.sandbox) window.Paddle.Environment.set('sandbox');
          window.Paddle.Initialize({
            token: config.token,
            eventCallback: (event) => {
              try {
                if (event && event.name === 'checkout.completed' && paddleSuccessHandler) paddleSuccessHandler();
              } catch (e) {}
            }
          });
          resolve(window.Paddle);
        } catch (err) {
          reject(err);
        }
      };
      script.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Paddle.js failed to load'));
      };
      document.head.appendChild(script);
    } catch (e) {
      reject(e);
    }
  }).catch((err) => {
    paddleLoadPromise = null; // allow a retry next time
    throw err;
  });
  return paddleLoadPromise;
}

/**
 * Opens Paddle's overlay checkout. `paddle` comes from
 * /api/payments/create-checkout: { token, sandbox, priceId, email, customData, successUrl }.
 * The CalendAI user id travels in customData so the webhook credits this account;
 * the email only pre-fills the checkout.
 */
export async function openPaddleCheckout(paddle, { onSuccess } = {}) {
  const Paddle = await loadPaddleJs(paddle);
  paddleSuccessHandler = onSuccess || null;
  Paddle.Checkout.open({
    items: [{ priceId: paddle.priceId, quantity: 1 }],
    customer: paddle.email ? { email: paddle.email } : undefined,
    customData: paddle.customData,
    // Friend discount (backend services/friendInvites.js), when this buyer has one.
    ...(paddle.discountCode ? { discountCode: paddle.discountCode } : {}),
    settings: {
      displayMode: 'overlay',
      successUrl: paddle.successUrl || undefined
    }
  });
}

// ── Lemon Squeezy (Lemon.js overlay) ─────────────

/**
 * @param {string} url - Lemon Squeezy checkout URL from /api/payments/create-checkout
 * @param {{ onSuccess?: () => void, provider?: string, paddle?: object }} [options]
 *   provider 'paddle' opens the Paddle.js overlay with `paddle`;
 *   'lemonsqueezy' (or missing) opens `url` with the Lemon.js overlay.
 */
export async function openCheckout(url, { onSuccess, provider, paddle } = {}) {
  if (provider === 'paddle' && paddle) {
    await openPaddleCheckout(paddle, { onSuccess });
    return;
  }
  try {
    const LemonSqueezy = await loadLemonJs();
    if (LemonSqueezy.Setup) {
      LemonSqueezy.Setup({
        eventHandler: (event) => {
          try {
            if (event && event.event === 'Checkout.Success' && onSuccess) onSuccess();
          } catch (e) {}
        }
      });
    }
    LemonSqueezy.Url.Open(url);
  } catch (e) {
    console.warn('[Checkout] Overlay unavailable, redirecting instead:', e.message);
    if (typeof window !== 'undefined') window.location.href = url;
  }
}

/**
 * True once, when the page was loaded by the post-payment redirect.
 * Removes ?payment=success from the address bar so a refresh does not repeat it.
 */
export function consumePaymentSuccessParam() {
  try {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment') !== 'success') return false;
    params.delete('payment');
    const query = params.toString();
    const cleanUrl = window.location.pathname + (query ? `?${query}` : '') + window.location.hash;
    window.history.replaceState(null, '', cleanUrl);
    return true;
  } catch (e) {
    return false;
  }
}
