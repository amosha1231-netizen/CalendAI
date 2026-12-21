/**
 * Apple Push Notification service (APNs) — pushes to the CalendAI iPhone app.
 *
 * The app registers its device token with POST /api/reminders/push/native-register;
 * the server then pings it like it pings a browser, so reminders, digests and
 * notices arrive with the app closed and even if they were created elsewhere
 * (the website, Siri, a booking), not just when the phone synced them.
 *
 * No extra dependency: HTTP/2 comes from Node, the JWT from jsonwebtoken.
 * Needs, from Apple Developer → Keys (a key with "Apple Push Notifications
 * service" ticked), in the server environment:
 *   APNS_KEY_P8     the .p8 file's text (a "\n" for each line break is fine)
 *   APNS_KEY_ID     the key's 10-character id
 *   APNS_TEAM_ID    Apple Team ID (default: CalendAI's team)
 *   APNS_BUNDLE_ID  default com.amos.calendai
 *   APNS_ENV        "production" (default; TestFlight and App Store) or "sandbox"
 */
const http2 = require('http2');
const jwt = require('jsonwebtoken');

const DEFAULT_TEAM_ID = '3HZ7Y98XYW';
const DEFAULT_BUNDLE_ID = 'com.amos.calendai';
const SOUND = 'calendai_ping.wav';
const TOKEN_TTL_MS = 40 * 60 * 1000; // Apple wants a fresh token between 20 and 60 minutes
const EXPIRY_S = 30 * 60;
const REQUEST_TIMEOUT_MS = 10000;

function readKey() {
  const raw = String(process.env.APNS_KEY_P8 || '').trim();
  if (!raw) return null;
  const text = raw.replace(/\\n/g, '\n');
  if (text.includes('BEGIN PRIVATE KEY')) return text;
  // Pasted without the BEGIN/END lines: rebuild them.
  const body = text.replace(/\s+/g, '');
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`;
}

function isConfigured() {
  return Boolean(readKey() && process.env.APNS_KEY_ID);
}

function host() {
  return String(process.env.APNS_ENV || '').toLowerCase() === 'sandbox'
    ? 'https://api.sandbox.push.apple.com'
    : 'https://api.push.apple.com';
}

let cachedToken = null;
function authToken(now = Date.now()) {
  if (cachedToken && now - cachedToken.at < TOKEN_TTL_MS) return cachedToken.value;
  const value = jwt.sign({}, readKey(), {
    algorithm: 'ES256',
    issuer: process.env.APNS_TEAM_ID || DEFAULT_TEAM_ID,
    header: { alg: 'ES256', kid: process.env.APNS_KEY_ID }
  });
  cachedToken = { value, at: now };
  return value;
}

/** The JSON body APNs shows from one of our push payloads (same shape the web push uses). */
function buildApnsBody(payload) {
  const p = payload || {};
  return {
    aps: {
      alert: { title: String(p.title || 'CalendAI'), body: String(p.body || '') },
      sound: SOUND,
      'interruption-level': 'time-sensitive',
      ...(p.tag ? { 'thread-id': String(p.tag).slice(0, 64) } : {})
    },
    type: p.type || 'notice',
    url: p.url || '/',
    reminderId: p.reminderId || undefined,
    fireAt: p.fireAt || undefined
  };
}

let session = null;
function getSession() {
  if (session && !session.closed && !session.destroyed) return session;
  const s = http2.connect(host());
  const drop = () => { if (session === s) session = null; };
  s.on('error', drop);
  s.on('close', drop);
  s.on('goaway', drop);
  s.unref();
  session = s;
  return s;
}

/** Close the shared connection (used by tests and on shutdown). */
function closeSession() {
  if (session) { try { session.destroy(); } catch (e) {} session = null; }
}

function request(deviceToken, headers, body) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (result) => { if (!done) { done = true; resolve(result); } };
    let req;
    try {
      req = getSession().request({
        ':method': 'POST',
        ':path': `/3/device/${deviceToken}`,
        ...headers
      });
    } catch (err) {
      session = null;
      return finish({ status: 0, error: err.message });
    }
    let status = 0;
    let data = '';
    req.setTimeout(REQUEST_TIMEOUT_MS, () => { req.close(http2.constants.NGHTTP2_CANCEL); finish({ status: 0, error: 'timeout' }); });
    req.on('response', (h) => { status = Number(h[':status']) || 0; });
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      let reason = '';
      try { reason = JSON.parse(data || '{}').reason || ''; } catch (e) {}
      finish({ status, reason });
    });
    req.on('error', (err) => finish({ status: 0, error: err.message }));
    req.end(JSON.stringify(body));
  });
}

/**
 * Send one payload to one iPhone.
 * @returns {Promise<{ ok: boolean, gone?: boolean, error?: string }>} gone = Apple says the token is dead.
 */
async function send(subscription, payload) {
  if (!isConfigured()) return { ok: false, error: 'not-configured' };
  const token = subscription && subscription.deviceToken;
  if (!token) return { ok: false, gone: true, error: 'no-token' };
  try {
    const headers = {
      authorization: `bearer ${authToken()}`,
      'apns-topic': process.env.APNS_BUNDLE_ID || DEFAULT_BUNDLE_ID,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(Date.now() / 1000) + EXPIRY_S)
    };
    if (payload && payload.tag) headers['apns-collapse-id'] = String(payload.tag).slice(0, 64);
    const res = await request(token, headers, buildApnsBody(payload));
    if (res.status === 200) return { ok: true };
    const gone = res.status === 410 || (res.status === 400 && ['BadDeviceToken', 'DeviceTokenNotForTopic', 'Unregistered'].includes(res.reason));
    if (res.reason === 'ExpiredProviderToken' || res.reason === 'InvalidProviderToken') cachedToken = null;
    return { ok: false, gone, error: res.error || res.reason || `status ${res.status}` };
  } catch (err) {
    return { ok: false, error: (err && err.message) || 'apns failed' };
  }
}

module.exports = { isConfigured, send, closeSession, buildApnsBody, readKey };
