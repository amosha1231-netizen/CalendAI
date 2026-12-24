/**
 * Paddle Billing — website payments, replacing Lemon Squeezy, which stops
 * processing payments on 2027-03-31. Same structure as PausePlay's
 * server/src/paddle.js (one Paddle account serves both sites).
 *
 * Paddle is the merchant of record: it charges the buyer, issues the
 * receipt, handles VAT / sales tax, and pays out to the bank.
 *
 * Checkout: the browser opens Paddle.js's overlay with the public client
 * token and a price id. The CalendAI user id goes in customData, which
 * Paddle copies onto the transaction and the subscription. The email is
 * deliberately left out of customData: the same Paddle account sends every
 * event to PausePlay too, whose webhook grants Pro by custom_data.email.
 *
 * Webhook: POST /api/payments/paddle, signed by the notification
 * destination's secret (PADDLE_WEBHOOK_SECRET) in the Paddle-Signature
 * header: "ts=<unix>;h1=<hex HMAC-SHA256 of `${ts}:${rawBody}`>".
 *   - transaction.completed → credit pack, or Pro allowance for a
 *     subscription payment (first one and every renewal)
 *   - subscription.* → how long Pro lasts (proExpiresAt)
 *
 * Env (Render):
 *   PADDLE_CLIENT_TOKEN      public client-side token; "test_…" = sandbox, "live_…" = live
 *   PADDLE_PRICE_PRO         price id (pri_…) of the monthly Pro subscription
 *   PADDLE_PRICE_CREDITS     price id (pri_…) of the one-time credit pack
 *   PADDLE_PRICE_IDS         optional; more Pro price ids, comma-separated (e.g. the old
 *                            price after a price change, so existing subscribers keep renewing)
 *   PADDLE_WEBHOOK_SECRET    secret key of the CalendAI notification destination
 *   PADDLE_API_KEY           optional; read-only API key so the packages screen shows prices
 *   PAYMENT_MANAGE_LINK      optional; Paddle customer portal link ("manage subscription")
 *
 * Only events whose items carry one of these CalendAI price ids do anything.
 * The same Paddle account sends PausePlay's events here too (their
 * custom_data carries an email, which could match a CalendAI user), so any
 * other event is answered 200 and ignored.
 *
 * Each product moves to Paddle once its price id and the token are set;
 * until then Lemon Squeezy keeps selling it.
 */
const crypto = require('crypto');
const pricing = require('../config/pricing');
const { RENEWAL_GRACE_MS } = require('./subscriptions');

const MAX_SKEW_S = 5 * 60;

const SUBSCRIPTION_EVENTS = new Set([
  'subscription.created',
  'subscription.activated',
  'subscription.updated',
  'subscription.resumed',
  'subscription.past_due',
  'subscription.paused',
  'subscription.canceled'
]);

function env(name, source = process.env) {
  return String(source[name] || '').trim();
}

const validPriceId = (id) => /^pri_[a-z0-9]+$/i.test(id);

/**
 * What the browser needs to open Paddle's checkout, or null when Paddle is
 * not set up. The client token is public (Paddle issues it for web pages).
 */
function paddleConfig(source = process.env) {
  const token = env('PADDLE_CLIENT_TOKEN', source);
  const pro = env('PADDLE_PRICE_PRO', source);
  const credits = env('PADDLE_PRICE_CREDITS', source);
  if (!/^(test|live)_[A-Za-z0-9]+$/.test(token)) return null;
  if (!validPriceId(pro) && !validPriceId(credits)) return null;
  return {
    token,
    sandbox: token.startsWith('test_'),
    proPrice: validPriceId(pro) ? pro : '',
    creditsPrice: validPriceId(credits) ? credits : ''
  };
}

/** Price id Paddle sells for this product ('pro' | 'credits'), or ''. */
function paddlePriceFor(product, source = process.env) {
  const cfg = paddleConfig(source);
  if (!cfg) return '';
  return product === 'pro' ? cfg.proPrice : cfg.creditsPrice;
}

/**
 * Every price id that counts as CalendAI Pro: PADDLE_PRICE_PRO plus the
 * optional PADDLE_PRICE_IDS list. Empty when Paddle is not set up.
 */
function proPriceIds(source = process.env) {
  const cfg = paddleConfig(source);
  if (!cfg) return [];
  const extra = env('PADDLE_PRICE_IDS', source).split(',').map((s) => s.trim()).filter(validPriceId);
  return [...new Set([cfg.proPrice, ...extra].filter(Boolean))];
}

function apiBase(source = process.env) {
  return paddleConfig(source)?.sandbox ? 'https://sandbox-api.paddle.com' : 'https://api.paddle.com';
}

/** Customer portal link for "manage or cancel subscription", or null. */
function paddleManageLink(source = process.env) {
  const link = env('PAYMENT_MANAGE_LINK', source);
  return /^https:\/\//.test(link) ? link : null;
}

/**
 * { amount, interval } for a Paddle price, read with PADDLE_API_KEY, or null.
 * amount is in major units (₪).
 */
async function fetchPaddlePrice(priceId, { fetchImpl = fetch, source = process.env } = {}) {
  const key = env('PADDLE_API_KEY', source);
  if (!priceId || !key) return null;
  try {
    const res = await fetchImpl(`${apiBase(source)}/prices/${encodeURIComponent(priceId)}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const p = body?.data || {};
    const minor = Number(p.unit_price?.amount);
    if (!Number.isFinite(minor) || minor <= 0) return null;
    return {
      amount: Math.round(minor) / 100,
      currency: String(p.unit_price?.currency_code || '').toUpperCase() || null,
      interval: p.billing_cycle?.interval || null
    };
  } catch (err) {
    console.warn(`[plans] Paddle price ${priceId} unavailable: ${err.message}`);
    return null;
  }
}

// ── Webhook ─────────────────────────────────────

/** Checks the Paddle-Signature header against the raw request body. */
function validSignature(secret, rawBody, header, nowS = Math.floor(Date.now() / 1000)) {
  try {
    if (!secret || typeof header !== 'string') return false;
    const parts = header.split(';').map((p) => p.trim());
    const tsPart = parts.find((p) => p.startsWith('ts='));
    const ts = tsPart ? tsPart.slice(3) : '';
    if (!/^\d+$/.test(ts) || Math.abs(nowS - Number(ts)) > MAX_SKEW_S) return false;
    const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''), 'utf8');
    const expected = crypto.createHmac('sha256', secret).update(`${ts}:`).update(body).digest();
    return parts
      .filter((p) => p.startsWith('h1='))
      .map((p) => p.slice(3))
      .some((sig) => /^[0-9a-f]{64}$/i.test(sig) && crypto.timingSafeEqual(expected, Buffer.from(sig, 'hex')));
  } catch (e) {
    return false;
  }
}

function toDate(value) {
  if (!value) return null;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** CalendAI user id and email carried in custom_data. */
function paddleCustomer(data) {
  const custom = data?.custom_data || {};
  return {
    userId: typeof custom.userId === 'string' ? custom.userId : null,
    email: typeof custom.email === 'string' ? custom.email.toLowerCase() : null
  };
}

/**
 * Pro expiry implied by a Paddle subscription. A cancellation the customer
 * scheduled keeps status 'active' until the period ends, then arrives as
 * status 'canceled'.
 */
function paddleSubscriptionExpiry(sub, now = Date.now()) {
  const status = String(sub?.status || '');
  if (['active', 'trialing', 'past_due'].includes(status)) {
    const end = toDate(sub?.next_billed_at) || toDate(sub?.current_billing_period?.ends_at);
    // A renewal Paddle is still retrying keeps Pro a few more days.
    if (end) return new Date(end.getTime() + RENEWAL_GRACE_MS);
    return new Date(now + 30 * 24 * 60 * 60 * 1000);
  }
  // canceled, paused
  return new Date(now);
}

function itemPriceIds(data) {
  return (Array.isArray(data?.items) ? data.items : [])
    .map((item) => item?.price?.id || item?.price_id)
    .filter(Boolean)
    .map(String);
}

/**
 * What a Paddle notification means for the user, in the same shape as
 * subscriptions.lemonEventEffect.
 * @returns {{kind: 'credits'|'subscription'|'renewal'|'ignore', ...}}
 */
function paddleEventEffect(body, { now = Date.now(), source = process.env } = {}) {
  const type = body?.event_type;
  const data = body?.data || {};
  const id = data.id ? String(data.id) : null;
  const cfg = paddleConfig(source) || { proPrice: '', creditsPrice: '' };
  const proPrices = proPriceIds(source);
  const isPro = (prices) => prices.some((p) => proPrices.includes(p));

  if (type === 'transaction.completed') {
    if (!id) return { kind: 'ignore', reason: 'missing transaction id' };
    const prices = itemPriceIds(data);
    // Only a CalendAI Pro price counts. A subscription_id alone is not
    // enough: PausePlay's subscription payments carry one too.
    if (isPro(prices)) {
      return {
        kind: 'renewal',
        eventKey: `paddle_txn:${id}`,
        orderId: id,
        subscriptionId: data.subscription_id ? String(data.subscription_id) : null,
        credits: pricing.proMonthlyPoints
      };
    }
    if (cfg.creditsPrice && prices.includes(cfg.creditsPrice)) {
      return { kind: 'credits', eventKey: `paddle_txn:${id}`, orderId: id, credits: pricing.creditPackPoints };
    }
    // Another site's product on the same Paddle account (e.g. PausePlay).
    return { kind: 'ignore', otherProduct: true, reason: 'transaction for another product' };
  }

  if (SUBSCRIPTION_EVENTS.has(type)) {
    if (!id) return { kind: 'ignore', reason: 'missing subscription id' };
    const prices = itemPriceIds(data);
    if (!isPro(prices)) {
      return { kind: 'ignore', otherProduct: true, reason: 'subscription for another product' };
    }
    return { kind: 'subscription', subscriptionId: id, expiresAt: paddleSubscriptionExpiry(data, now) };
  }

  return { kind: 'ignore', reason: `unhandled event ${type}` };
}

module.exports = {
  paddleConfig,
  paddlePriceFor,
  proPriceIds,
  paddleManageLink,
  fetchPaddlePrice,
  validSignature,
  paddleCustomer,
  paddleSubscriptionExpiry,
  paddleEventEffect
};
