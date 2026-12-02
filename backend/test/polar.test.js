const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test, beforeEach } = require('node:test');
const polar = require('../services/polar');
const plans = require('../services/planPrices');

const NOW = Date.parse('2026-12-02T10:00:00Z');

beforeEach(() => {
  plans._cache.clear();
  for (const k of ['POLAR_ACCESS_TOKEN', 'POLAR_SERVER', 'POLAR_PRO_PRODUCT_ID', 'POLAR_CREDITS_PRODUCT_ID', 'POLAR_ORG_SLUG',
    'LEMON_SQUEEZY_PRO_VARIANT_ID', 'LEMON_SQUEEZY_VARIANT_ID']) delete process.env[k];
});

function enablePolar() {
  process.env.POLAR_ACCESS_TOKEN = 'tok';
  process.env.POLAR_PRO_PRODUCT_ID = 'prod-pro';
  process.env.POLAR_CREDITS_PRODUCT_ID = 'prod-pack';
}

function sign(body, secretKey, id = 'msg_1', ts = Math.floor(NOW / 1000)) {
  const sig = crypto.createHmac('sha256', secretKey).update(`${id}.${ts}.${body}`).digest('base64');
  return { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': `v1,${sig}` };
}

test('Polar is used only once the token and the product id are set', () => {
  assert.equal(polar.isPolarEnabled('pro'), false);
  process.env.POLAR_ACCESS_TOKEN = 'tok';
  assert.equal(polar.isPolarEnabled('pro'), false);
  process.env.POLAR_PRO_PRODUCT_ID = 'prod-pro';
  assert.equal(polar.isPolarEnabled('pro'), true);
  assert.equal(polar.isPolarEnabled('credits'), false);
});

test('sandbox switches the API host and the portal link', () => {
  process.env.POLAR_ORG_SLUG = 'calendai';
  assert.equal(polar.apiBase(), 'https://api.polar.sh/v1');
  assert.equal(polar.polarPortalUrl(), 'https://polar.sh/calendai/portal');
  process.env.POLAR_SERVER = 'sandbox';
  assert.equal(polar.apiBase(), 'https://sandbox-api.polar.sh/v1');
  assert.equal(polar.polarPortalUrl(), 'https://sandbox.polar.sh/calendai/portal');
});

test('checkout sends the product, the user id and the return address', async () => {
  enablePolar();
  let sent = null;
  const fetchImpl = async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return { ok: true, status: 201, json: async () => ({ id: 'co_1', url: 'https://polar.sh/checkout/x' }) };
  };
  const r = await polar.createPolarCheckout({ product: 'pro', userId: 'u1', email: 'a@b.c', successUrl: 'https://www.calendai.org/?payment=success' }, { fetchImpl });
  assert.equal(r.url, 'https://polar.sh/checkout/x');
  assert.equal(sent.url, 'https://api.polar.sh/v1/checkouts/');
  assert.equal(sent.init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(sent.body.products, ['prod-pro']);
  assert.equal(sent.body.external_customer_id, 'u1');
  assert.equal(sent.body.metadata.userId, 'u1');
  assert.equal(sent.body.customer_email, 'a@b.c');
});

test('checkout failure carries Polar\'s reason', async () => {
  enablePolar();
  const fetchImpl = async () => ({ ok: false, status: 422, json: async () => ({ detail: [{ msg: 'bad product' }] }) });
  await assert.rejects(polar.createPolarCheckout({ product: 'credits', userId: 'u1', successUrl: 'https://x' }, { fetchImpl }), /422: bad product/);
});

test('webhook signature: accepts standard whsec_ secrets and legacy raw secrets', () => {
  const body = JSON.stringify({ type: 'order.paid', data: { id: 'o1' } });
  const raw = crypto.randomBytes(24);
  const whsec = `whsec_${raw.toString('base64')}`;
  assert.equal(polar.verifyPolarWebhook(Buffer.from(body), sign(body, raw), whsec, NOW), true);

  const legacy = 'polar_whs_legacysecret';
  assert.equal(polar.verifyPolarWebhook(Buffer.from(body), sign(body, Buffer.from(legacy, 'utf8')), legacy, NOW), true);
});

test('webhook signature: rejects tampering, wrong secrets and old timestamps', () => {
  const body = '{"type":"order.paid"}';
  const key = Buffer.from('secret-a', 'utf8');
  const headers = sign(body, key);
  assert.equal(polar.verifyPolarWebhook(Buffer.from(body + ' '), headers, 'secret-a', NOW), false);
  assert.equal(polar.verifyPolarWebhook(Buffer.from(body), headers, 'secret-b', NOW), false);
  assert.equal(polar.verifyPolarWebhook(Buffer.from(body), sign(body, key, 'm', Math.floor(NOW / 1000) - 3600), 'secret-a', NOW), false);
  assert.equal(polar.verifyPolarWebhook(Buffer.from(body), {}, 'secret-a', NOW), false);
});

test('one-time order adds a credit pack; subscription orders top up Pro credits', () => {
  enablePolar();
  const pack = polar.polarEventEffect({ type: 'order.paid', data: { id: 'o1', billing_reason: 'purchase', product_id: 'prod-pack', metadata: { userId: 'u1' } } }, NOW);
  assert.equal(pack.kind, 'credits');
  assert.equal(pack.credits, 1500);
  assert.equal(pack.eventKey, 'polar_order:o1');

  const renewal = polar.polarEventEffect({ type: 'order.paid', data: { id: 'o2', billing_reason: 'subscription_cycle', subscription_id: 's1', product_id: 'prod-pro' } }, NOW);
  assert.equal(renewal.kind, 'renewal');
  assert.equal(renewal.credits, 3000);
  assert.equal(renewal.subscriptionId, 's1');

  const other = polar.polarEventEffect({ type: 'order.paid', data: { id: 'o3', billing_reason: 'purchase', product_id: 'something-else' } }, NOW);
  assert.equal(other.kind, 'ignore');
});

test('subscription events set how long Pro lasts', () => {
  enablePolar();
  const end = '2027-01-02T10:00:00Z';
  const active = polar.polarEventEffect({ type: 'subscription.active', data: { id: 's1', product_id: 'prod-pro', status: 'active', current_period_end: end } }, NOW);
  assert.equal(active.kind, 'subscription');
  assert.ok(active.expiresAt.getTime() > Date.parse(end)); // grace for renewal retries

  const cancelling = polar.polarEventEffect({ type: 'subscription.canceled', data: { id: 's1', product_id: 'prod-pro', status: 'active', cancel_at_period_end: true, current_period_end: end } }, NOW);
  assert.equal(cancelling.expiresAt.toISOString(), new Date(end).toISOString());

  const revoked = polar.polarEventEffect({ type: 'subscription.revoked', data: { id: 's1', product_id: 'prod-pro', status: 'canceled' } }, NOW);
  assert.equal(revoked.expiresAt.getTime(), NOW);

  assert.equal(polar.polarEventEffect({ type: 'checkout.created', data: { id: 'c' } }, NOW).kind, 'ignore');
});

test('user id comes from checkout metadata or the external customer id', () => {
  assert.equal(polar.polarUserId({ metadata: { userId: 'a' } }), 'a');
  assert.equal(polar.polarUserId({ customer: { external_id: 'b' } }), 'b');
  assert.equal(polar.polarUserId({}), null);
});

test('plans screen reads Polar prices once Polar sells the product', async () => {
  enablePolar();
  const fetchImpl = async (url) => {
    const id = url.split('/').pop();
    const prices = {
      'prod-pro': { is_recurring: true, recurring_interval: 'month', prices: [{ price_amount: 2900, price_currency: 'ils' }] },
      'prod-pack': { is_recurring: false, prices: [{ price_amount: 1990, price_currency: 'ils' }] }
    };
    return { ok: true, json: async () => prices[id] };
  };
  const r = await plans.getPlans({ fetchImpl });
  const pro = r.plans.find(p => p.id === 'pro');
  const pack = r.plans.find(p => p.id === 'credits');
  assert.equal(pro.available, true);
  assert.equal(pro.price, 29);
  assert.equal(pack.price, 19.9);
});
