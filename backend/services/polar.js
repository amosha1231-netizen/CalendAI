/**
 * Polar (polar.sh) — website payments, replacing Lemon Squeezy, which stops
 * processing payments on 2027-03-31.
 *
 * Polar is the merchant of record: it charges the buyer, issues the receipt
 * and pays sales tax / VAT in every country, and pays CalendAI out in one
 * transfer. It sells the same two things Lemon did:
 *   - Pro, a monthly subscription (POLAR_PRO_PRODUCT_ID)
 *   - the one-time credit pack (POLAR_CREDITS_PRODUCT_ID)
 *
 * Env (Render):
 *   POLAR_ACCESS_TOKEN      organization access token (Polar → Settings → Developers)
 *   POLAR_SERVER            'sandbox' for test mode, anything else = production
 *   POLAR_PRO_PRODUCT_ID    product id of the monthly Pro subscription
 *   POLAR_CREDITS_PRODUCT_ID product id of the one-time credit pack
 *   POLAR_WEBHOOK_SECRET    secret of the webhook pointing at /api/payments/polar-webhook
 *   POLAR_ORG_SLUG          organization slug, for the customer portal link
 *
 * While POLAR_ACCESS_TOKEN or a product id is missing, checkout keeps using
 * Lemon Squeezy, so turning Polar on is only a matter of setting the env vars.
 *
 * The event-mapping functions are pure so they can be tested without a
 * database; services/subscriptions.js applyEntitlement does the write.
 */
const crypto = require('crypto');
const pricing = require('../config/pricing');
const { RENEWAL_GRACE_MS } = require('./subscriptions');

const DAY_MS = 24 * 60 * 60 * 1000;
// Standard Webhooks: reject deliveries signed more than 5 minutes away from now.
const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;

function env(name) {
  return process.env[name]?.trim() || '';
}

function isSandbox() {
  return env('POLAR_SERVER').toLowerCase() === 'sandbox';
}

function apiBase() {
  return isSandbox() ? 'https://sandbox-api.polar.sh/v1' : 'https://api.polar.sh/v1';
}

function polarProductId(product) {
  return product === 'pro' ? env('POLAR_PRO_PRODUCT_ID') : env('POLAR_CREDITS_PRODUCT_ID');
}

/** True when Polar can sell this product ('pro' | 'credits'). */
function isPolarEnabled(product) {
  return !!env('POLAR_ACCESS_TOKEN') && !!polarProductId(product);
}

/** Where a Polar customer manages or cancels their subscription. */
function polarPortalUrl() {
  const slug = env('POLAR_ORG_SLUG');
  if (!slug) return null;
  return `${isSandbox() ? 'https://sandbox.polar.sh' : 'https://polar.sh'}/${encodeURIComponent(slug)}/portal`;
}

/**
 * Create a hosted checkout and return its URL.
 * The CalendAI user id travels as external_customer_id and in metadata, so
 * webhooks can find the user.
 */
async function createPolarCheckout({ product, userId, email, successUrl, lang }, { fetchImpl = fetch } = {}) {
  const productId = polarProductId(product);
  const body = {
    products: [productId],
    success_url: successUrl,
    external_customer_id: String(userId),
    metadata: { userId: String(userId), product, lang: lang || 'he' }
  };
  if (email) body.customer_email = email;

  const res = await fetchImpl(`${apiBase()}/checkouts/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env('POLAR_ACCESS_TOKEN')}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(body)
  });
  let data = null;
  try { data = await res.json(); } catch (e) {}
  if (!res.ok || !data?.url) {
    const detail = typeof data?.detail === 'string' ? data.detail : (data?.detail?.[0]?.msg || data?.error || '');
    const err = new Error(`Polar checkout failed (${res.status}${detail ? `: ${detail}` : ''})`);
    err.status = res.status;
    throw err;
  }
  return { url: data.url, id: data.id };
}

/**
 * { amount, interval } of a Polar product's first fixed price, or null.
 * amount is in major units (₪).
 */
async function fetchPolarProductPrice(productId, { fetchImpl = fetch } = {}) {
  if (!productId || !env('POLAR_ACCESS_TOKEN')) return null;
  try {
    const res = await fetchImpl(`${apiBase()}/products/${encodeURIComponent(productId)}`, {
      headers: { Authorization: `Bearer ${env('POLAR_ACCESS_TOKEN')}`, Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const p = await res.json();
    const price = (p?.prices || []).find((x) => !x.is_archived && Number(x.price_amount) > 0);
    if (!price) return null;
    return {
      amount: Math.round(Number(price.price_amount)) / 100,
      currency: String(price.price_currency || '').toUpperCase() || null,
      interval: p.is_recurring ? (p.recurring_interval || price.recurring_interval || 'month') : null
    };
  } catch (err) {
    console.warn(`[plans] Polar price for ${productId} unavailable: ${err.message}`);
    return null;
  }
}

// ── Webhooks (Standard Webhooks signature) ──────

/**
 * HMAC keys a Polar webhook secret may stand for. Secrets created since
 * 2026-09-08 are standard "whsec_<base64>" secrets (key = the decoded part);
 * older ones were used as raw UTF-8 bytes. Both are tried.
 */
function polarSigningKeys(secret) {
  const keys = [Buffer.from(secret, 'utf8')];
  if (secret.startsWith('whsec_')) {
    const decoded = Buffer.from(secret.slice('whsec_'.length), 'base64');
    if (decoded.length) keys.unshift(decoded);
  }
  return keys;
}

/**
 * Verify a Polar webhook. Polar signs with the Standard Webhooks scheme:
 *   signature = base64(HMAC-SHA256(key, `${webhook-id}.${webhook-timestamp}.${body}`))
 * The webhook-signature header holds one or more space-separated "v1,<sig>".
 * @returns {boolean}
 */
function verifyPolarWebhook(rawBody, headers, secret, now = Date.now()) {
  try {
    const id = headers['webhook-id'];
    const timestamp = headers['webhook-timestamp'];
    const signatureHeader = headers['webhook-signature'];
    if (!id || !timestamp || !signatureHeader || !secret) return false;
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(now - ts * 1000) > WEBHOOK_TOLERANCE_MS) return false;

    const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
    const signed = `${id}.${timestamp}.${body}`;
    const expectedSigs = polarSigningKeys(secret).map((key) => crypto.createHmac('sha256', key).update(signed).digest());

    return String(signatureHeader).split(' ').some((part) => {
      const [version, sig] = part.split(',');
      if (version !== 'v1' || !sig) return false;
      const received = Buffer.from(sig, 'base64');
      return expectedSigs.some((expected) => received.length === expected.length && crypto.timingSafeEqual(received, expected));
    });
  } catch (e) {
    return false;
  }
}

function toDate(value) {
  if (!value) return null;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** CalendAI user id carried by a Polar order or subscription. */
function polarUserId(data) {
  return data?.metadata?.userId || data?.customer?.external_id || null;
}

/**
 * Pro expiry implied by a Polar subscription object.
 * A subscription the customer cancelled keeps status 'active' with
 * cancel_at_period_end until the paid period ends, so it stays Pro until then.
 */
function polarSubscriptionExpiry(sub, now = Date.now()) {
  const status = String(sub?.status || '');
  const periodEnd = toDate(sub?.current_period_end);
  if (['active', 'trialing', 'past_due'].includes(status)) {
    if (!periodEnd) return new Date(now + 30 * DAY_MS);
    // A renewal that is still being retried keeps Pro for a few days.
    return sub?.cancel_at_period_end ? periodEnd : new Date(periodEnd.getTime() + RENEWAL_GRACE_MS);
  }
  if (status === 'canceled') {
    const ends = toDate(sub?.ends_at);
    return ends && ends.getTime() > now ? ends : new Date(now);
  }
  // incomplete, incomplete_expired, unpaid
  return new Date(now);
}

const SUBSCRIPTION_EVENTS = new Set([
  'subscription.created',
  'subscription.active',
  'subscription.updated',
  'subscription.canceled',
  'subscription.uncanceled',
  'subscription.revoked'
]);

/**
 * What a Polar webhook means for the user, in the same shape as
 * subscriptions.lemonEventEffect.
 * @returns {{kind: 'credits'|'subscription'|'renewal'|'ignore', ...}}
 */
function polarEventEffect(payload, now = Date.now()) {
  const type = payload?.type;
  const data = payload?.data || {};
  const id = data.id ? String(data.id) : null;

  if (type === 'order.paid') {
    if (!id) return { kind: 'ignore', reason: 'missing order id' };
    const productId = data.product_id || data.product?.id || null;
    const isSubscriptionOrder = !!data.subscription_id || String(data.billing_reason || '').startsWith('subscription');
    if (isSubscriptionOrder) {
      // First payment and every renewal top the credits up to the Pro allowance.
      // proExpiresAt itself comes from the subscription.* events.
      return {
        kind: 'renewal',
        eventKey: `polar_order:${id}`,
        orderId: id,
        subscriptionId: data.subscription_id ? String(data.subscription_id) : null,
        credits: pricing.proMonthlyPoints
      };
    }
    const creditsProduct = env('POLAR_CREDITS_PRODUCT_ID');
    if (creditsProduct && productId && String(productId) !== creditsProduct) {
      return { kind: 'ignore', reason: `order for another product ${productId}` };
    }
    return { kind: 'credits', eventKey: `polar_order:${id}`, orderId: id, credits: pricing.creditPackPoints };
  }

  if (SUBSCRIPTION_EVENTS.has(type)) {
    if (!id) return { kind: 'ignore', reason: 'missing subscription id' };
    const proProduct = env('POLAR_PRO_PRODUCT_ID');
    const productId = data.product_id || data.product?.id || null;
    if (proProduct && productId && String(productId) !== proProduct) {
      return { kind: 'ignore', reason: `subscription for another product ${productId}` };
    }
    return {
      kind: 'subscription',
      subscriptionId: id,
      expiresAt: type === 'subscription.revoked' ? new Date(now) : polarSubscriptionExpiry(data, now)
    };
  }

  return { kind: 'ignore', reason: `unhandled event ${type}` };
}

module.exports = {
  apiBase,
  isPolarEnabled,
  polarProductId,
  polarPortalUrl,
  createPolarCheckout,
  fetchPolarProductPrice,
  verifyPolarWebhook,
  polarUserId,
  polarSubscriptionExpiry,
  polarEventEffect
};
