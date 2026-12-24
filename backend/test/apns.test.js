const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http2 = require('node:http2');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });

function resetEnv() {
  delete process.env.APNS_KEY_P8;
  delete process.env.APNS_KEY_ID;
  delete process.env.APNS_ENV;
}

test('apns is off until the key and key id are set, and web push routes iOS subscriptions to it', async () => {
  resetEnv();
  const apns = require('../services/apns');
  const webPush = require('../services/webPush');
  assert.equal(apns.isConfigured(), false);
  assert.deepEqual(await apns.send({ deviceToken: 'ab'.repeat(32) }, { title: 'x' }), { ok: false, error: 'not-configured' });
  assert.deepEqual(await webPush.send({ platform: 'ios', deviceToken: 'ab'.repeat(32) }, { title: 'x' }), { ok: false, error: 'not-configured' });
  assert.equal(webPush.isAnyConfigured(), false);
  process.env.APNS_KEY_P8 = pem;
  process.env.APNS_KEY_ID = 'ABC123DEFG';
  assert.equal(apns.isConfigured(), true);
  assert.equal(webPush.isAnyConfigured(), true);
  resetEnv();
});

test('readKey accepts a one-line "\\n" paste and a key without BEGIN/END lines', () => {
  const apns = require('../services/apns');
  process.env.APNS_KEY_P8 = pem.trim().replace(/\n/g, '\\n');
  assert.equal(apns.readKey().trim(), pem.trim());
  process.env.APNS_KEY_P8 = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, ' ');
  assert.equal(apns.readKey().trim(), pem.trim());
  resetEnv();
});

test('buildApnsBody carries the title, body, our ping sound and where to go on tap', () => {
  const { buildApnsBody } = require('../services/apns');
  const body = buildApnsBody({ type: 'reminder', title: '🔔 מים', body: '14:38', tag: 'reminder-1-2', url: '/?ack=1', reminderId: '1', fireAt: '2026-12-16T12:38:00.000Z' });
  assert.deepEqual(body.aps.alert, { title: '🔔 מים', body: '14:38' });
  assert.equal(body.aps.sound, 'calendai_ping.wav');
  assert.equal(body.aps['interruption-level'], 'time-sensitive');
  assert.equal(body.aps['thread-id'], 'reminder-1-2');
  assert.equal(body.url, '/?ack=1');
  assert.equal(body.reminderId, '1');
});

test('send posts to APNs over HTTP/2 with a signed token, and maps Apple answers', async () => {
  const apns = require('../services/apns');
  const seen = [];
  let answer = { status: 200, body: '' };
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    let data = '';
    stream.on('data', c => { data += c; });
    stream.on('end', () => {
      seen.push({ headers, body: JSON.parse(data) });
      stream.respond({ ':status': answer.status });
      stream.end(answer.body);
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  // Point the client at the local server instead of Apple.
  const realConnect = http2.connect;
  http2.connect = () => realConnect(`http://127.0.0.1:${port}`);
  process.env.APNS_KEY_P8 = pem;
  process.env.APNS_KEY_ID = 'ABC123DEFG';
  try {
    const token = 'cd'.repeat(32);
    const ok = await apns.send({ deviceToken: token }, { title: 'שלום', body: 'גוף', tag: 't1', url: '/' });
    assert.deepEqual(ok, { ok: true });
    const req = seen[0];
    assert.equal(req.headers[':path'], `/3/device/${token}`);
    assert.equal(req.headers['apns-topic'], 'com.amos.calendai');
    assert.equal(req.headers['apns-push-type'], 'alert');
    assert.equal(req.headers['apns-collapse-id'], 't1');
    const decoded = jwt.verify(req.headers.authorization.replace('bearer ', ''), publicKey.export({ type: 'spki', format: 'pem' }), { algorithms: ['ES256'] });
    assert.equal(decoded.iss, '3HZ7Y98XYW');
    assert.equal(jwt.decode(req.headers.authorization.replace('bearer ', ''), { complete: true }).header.kid, 'ABC123DEFG');

    answer = { status: 410, body: JSON.stringify({ reason: 'Unregistered' }) };
    const gone = await apns.send({ deviceToken: token }, { title: 'x' });
    assert.equal(gone.ok, false);
    assert.equal(gone.gone, true);

    answer = { status: 400, body: JSON.stringify({ reason: 'BadDeviceToken' }) };
    assert.equal((await apns.send({ deviceToken: token }, { title: 'x' })).gone, true);

    answer = { status: 429, body: JSON.stringify({ reason: 'TooManyRequests' }) };
    const busy = await apns.send({ deviceToken: token }, { title: 'x' });
    assert.equal(busy.ok, false);
    assert.equal(busy.gone, false);
  } finally {
    http2.connect = realConnect;
    resetEnv();
    apns.closeSession();
    await new Promise(r => server.close(r));
  }
});
