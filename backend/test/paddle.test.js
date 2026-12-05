const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test, beforeEach } = require('node:test');
const paddle = require('../services/paddle');
const plans = require('../services/planPrices');

const NOW = Date.parse('2026-12-02T21:00:00Z');
const NOW_S = Math.floor(NOW / 1000);
const KEYS = ['PADDLE_CLIENT_TOKEN', 'PADDLE_PRICE_PRO', 'PADDLE_PRICE_CREDITS', 'PADDLE_PRICE_IDS', 'PADDLE_API_KEY', 'PAYMENT_MANAGE_LINK',
  'LEMON_SQUEEZY_PRO_VARIANT_ID', 'LEMON_SQUEEZY_VARIANT_ID'];

beforeEach(() => {
  plans._cache.clear();
  for (const k of KEYS) delete process.env[k];
});

function enablePaddle(token = 'test_abc123') {
  process.env.PADDLE_CLIENT_TOKEN = token;
  process.env.PADDLE_PRICE_PRO = 'pri_pro01';
  process.env.PADDLE_PRICE_CREDITS = 'pri_pack01';
}

function signature(secret, body, ts = NOW_S) {
  const h1 = crypto.createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex');
  return `ts=${ts};h1=${h1}`;
}

test('Paddle is off until a valid token and a price id are set', () => {
  assert.equal(paddle.paddleConfig(), null);
  process.env.PADDLE_CLIENT_TOKEN = 'test_abc';
  assert.equal(paddle.paddleConfig(), null);
  process.env.PADDLE_PRICE_PRO = 'not-a-price';
  assert.equal(paddle.paddleConfig(), null);
  process.env.PADDLE_PRICE_PRO = 'pri_pro01';
  assert.deepEqual(paddle.paddleConfig(), { token: 'test_abc', sandbox: true, proPrice: 'pri_pro01', creditsPrice: '' });
  assert.equal(paddle.paddlePriceFor('pro'), 'pri_pro01');
  assert.equal(paddle.paddlePriceFor('credits'), '');
});

test('a live_ token means the live environment', () => {
  enablePaddle('live_xyz789');
  assert.equal(paddle.paddleConfig().sandbox, false);
});

test('signature: accepts a valid one, rejects tampering, wrong secret, old timestamps and junk', () => {
  const body = '{"event_type":"transaction.completed"}';
  const header = signature('pdl_ntfset_secret', body);
  assert.equal(paddle.validSignature('pdl_ntfset_secret', Buffer.from(body), header, NOW_S), true);
  assert.equal(paddle.validSignature('pdl_ntfset_secret', Buffer.from(body + ' '), header, NOW_S), false);
  assert.equal(paddle.validSignature('other', Buffer.from(body), header, NOW_S), false);
  assert.equal(paddle.validSignature('pdl_ntfset_secret', Buffer.from(body), signature('pdl_ntfset_secret', body, NOW_S - 3600), NOW_S), false);
  assert.equal(paddle.validSignature('pdl_ntfset_secret', Buffer.from(body), 'garbage', NOW_S), false);
  assert.equal(paddle.validSignature('pdl_ntfset_secret', Buffer.from(body), undefined, NOW_S), false);
  assert.equal(paddle.validSignature('', Buffer.from(body), header, NOW_S), false);
});

test('signature: any of several h1 values may match (secret rotation)', () => {
  const body = '{}';
  const good = signature('s1', body).split(';')[1];
  const header = `ts=${NOW_S};h1=${'0'.repeat(64)};${good}`;
  assert.equal(paddle.validSignature('s1', Buffer.from(body), header, NOW_S), true);
});

test('completed one-time transaction for the pack adds credits', () => {
  enablePaddle();
  const e = paddle.paddleEventEffect({ event_type: 'transaction.completed', data: { id: 'txn_1', items: [{ price: { id: 'pri_pack01' } }], custom_data: { userId: 'u1' } } }, { now: NOW });
  assert.equal(e.kind, 'credits');
  assert.equal(e.credits, 1500);
  assert.equal(e.eventKey, 'paddle_txn:txn_1');
});

test('completed subscription transaction tops up the Pro allowance', () => {
  enablePaddle();
  const e = paddle.paddleEventEffect({ event_type: 'transaction.completed', data: { id: 'txn_2', subscription_id: 'sub_1', items: [{ price: { id: 'pri_pro01' } }] } }, { now: NOW });
  assert.equal(e.kind, 'renewal');
  assert.equal(e.credits, 3000);
  assert.equal(e.subscriptionId, 'sub_1');
});

test('events for another site on the same Paddle account are ignored', () => {
  enablePaddle();
  const txn = paddle.paddleEventEffect({ event_type: 'transaction.completed', data: { id: 'txn_3', items: [{ price: { id: 'pri_pauseplay' } }] } }, { now: NOW });
  assert.equal(txn.kind, 'ignore');
  const sub = paddle.paddleEventEffect({ event_type: 'subscription.activated', data: { id: 'sub_9', status: 'active', items: [{ price: { id: 'pri_pauseplay' } }] } }, { now: NOW });
  assert.equal(sub.kind, 'ignore');
});

test('a PausePlay subscription payment never gives CalendAI Pro or credits', () => {
  enablePaddle();
  // PausePlay renewals carry a subscription_id and an email in custom_data.
  const data = { id: 'txn_pp', subscription_id: 'sub_pp', items: [{ price: { id: 'pri_pauseplay_month' } }], custom_data: { email: 'someone@example.com' } };
  for (const type of ['transaction.completed', 'subscription.created', 'subscription.activated', 'subscription.updated']) {
    const e = paddle.paddleEventEffect({ event_type: type, data: { ...data, status: 'active' } }, { now: NOW });
    assert.equal(e.kind, 'ignore', type);
    assert.equal(e.otherProduct, true, type);
  }
  // No items at all: ignored too.
  assert.equal(paddle.paddleEventEffect({ event_type: 'transaction.completed', data: { id: 'txn_x', subscription_id: 'sub_x' } }, { now: NOW }).kind, 'ignore');
});

test('nothing is granted while Paddle is not configured', () => {
  const e = paddle.paddleEventEffect({ event_type: 'transaction.completed', data: { id: 'txn_4', subscription_id: 'sub_1', items: [{ price: { id: 'pri_pro01' } }] } }, { now: NOW });
  assert.equal(e.kind, 'ignore');
});

test('PADDLE_PRICE_IDS adds more Pro prices (e.g. an old price), and only valid ids', () => {
  enablePaddle();
  process.env.PADDLE_PRICE_IDS = ' pri_oldpro , junk, ,pri_pro01';
  assert.deepEqual(paddle.proPriceIds(), ['pri_pro01', 'pri_oldpro']);
  const e = paddle.paddleEventEffect({ event_type: 'transaction.completed', data: { id: 'txn_5', subscription_id: 'sub_2', items: [{ price: { id: 'pri_oldpro' } }] } }, { now: NOW });
  assert.equal(e.kind, 'renewal');
  const s = paddle.paddleEventEffect({ event_type: 'subscription.updated', data: { id: 'sub_2', status: 'active', items: [{ price_id: 'pri_oldpro' }] } }, { now: NOW });
  assert.equal(s.kind, 'subscription');
});

test('subscription events set how long Pro lasts', () => {
  enablePaddle();
  const next = '2027-01-02T21:00:00Z';
  const items = [{ price: { id: 'pri_pro01' } }];
  const active = paddle.paddleEventEffect({ event_type: 'subscription.activated', data: { id: 'sub_1', status: 'active', next_billed_at: next, items } }, { now: NOW });
  assert.equal(active.kind, 'subscription');
  assert.ok(active.expiresAt.getTime() > Date.parse(next)); // grace for renewal retries

  const canceled = paddle.paddleEventEffect({ event_type: 'subscription.canceled', data: { id: 'sub_1', status: 'canceled', items } }, { now: NOW });
  assert.equal(canceled.expiresAt.getTime(), NOW);

  const fromPeriod = paddle.paddleSubscriptionExpiry({ status: 'past_due', current_billing_period: { ends_at: next } }, NOW);
  assert.ok(fromPeriod.getTime() > Date.parse(next));

  assert.equal(paddle.paddleEventEffect({ event_type: 'customer.created', data: { id: 'ctm_1' } }, { now: NOW }).kind, 'ignore');
});

test('custom data gives the CalendAI user id and email', () => {
  assert.deepEqual(paddle.paddleCustomer({ custom_data: { userId: 'u1', email: 'A@B.C' } }), { userId: 'u1', email: 'a@b.c' });
  assert.deepEqual(paddle.paddleCustomer({}), { userId: null, email: null });
});

test('manage link only accepts https', () => {
  process.env.PAYMENT_MANAGE_LINK = 'javascript:alert(1)';
  assert.equal(paddle.paddleManageLink(), null);
  process.env.PAYMENT_MANAGE_LINK = 'https://customer-portal.paddle.com/cpl_1';
  assert.equal(paddle.paddleManageLink(), 'https://customer-portal.paddle.com/cpl_1');
});

test('packages screen: Paddle products are available and priced with PADDLE_API_KEY', async () => {
  enablePaddle();
  process.env.PADDLE_API_KEY = 'pdl_sdbx_apikey';
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, auth: init.headers.Authorization });
    const id = url.split('/').pop();
    const data = {
      pri_pro01: { unit_price: { amount: '2900', currency_code: 'ILS' }, billing_cycle: { interval: 'month', frequency: 1 } },
      pri_pack01: { unit_price: { amount: '1990', currency_code: 'ILS' }, billing_cycle: null }
    }[id];
    return { ok: true, json: async () => ({ data }) };
  };
  const r = await plans.getPlans({ fetchImpl });
  const pro = r.plans.find(p => p.id === 'pro');
  const pack = r.plans.find(p => p.id === 'credits');
  assert.equal(pro.available, true);
  assert.equal(pro.price, 29);
  assert.equal(pack.price, 19.9);
  assert.ok(seen.every(s => s.url.startsWith('https://sandbox-api.paddle.com/prices/') && s.auth === 'Bearer pdl_sdbx_apikey'));
});

test('packages screen: without an API key the price is left to the checkout', async () => {
  enablePaddle();
  const r = await plans.getPlans({ fetchImpl: async () => { throw new Error('should not fetch'); } });
  assert.equal(r.plans.find(p => p.id === 'pro').price, null);
  assert.equal(r.plans.find(p => p.id === 'pro').available, true);
});
