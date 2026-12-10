import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';

process.env.WA_VERIFY_TOKEN = 'test-verify-token';
const { createWebhookRouter, keepRawBody, validSignature } = await import('../../src/a/whatsapp/webhook.js');
const { _resetDedupe } = await import('../../src/a/whatsapp/dedupe.js');

const SECRET = 'test-app-secret';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sign = (raw, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
const m = (id, from = '919876543210') => ({ from, id, timestamp: '1764000000', type: 'text', text: { body: id } });

async function start(opts) {
  const got = [];
  const app = express();
  app.use(express.json({ verify: keepRawBody }));
  app.use('/', createWebhookRouter({ onMessage: (msg) => got.push(msg), ...opts }));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const url = `http://127.0.0.1:${server.address().port}/webhook`;
  const post = (body, headers = {}) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: raw });
  };
  return { got, post, close: () => new Promise((r) => server.close(r)) };
}

test('a correctly signed POST is accepted; wrong or missing signature -> 401', async () => {
  _resetDedupe();
  const s = await start({ appSecret: SECRET, demoMode: false });
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { messages: [m('wamid.S1')] } }] }] });
  assert.equal((await s.post(raw, { 'x-hub-signature-256': sign(raw) })).status, 200);
  assert.equal((await s.post(raw, { 'x-hub-signature-256': sign(raw, 'other-secret') })).status, 401);
  assert.equal((await s.post(raw)).status, 401, 'missing');
  assert.equal((await s.post(raw, { 'x-hub-signature-256': 'sha256=abc' })).status, 401, 'wrong length');
  const reformatted = JSON.stringify(JSON.parse(raw), null, 2); // same JSON, different bytes
  assert.equal((await s.post(reformatted, { 'x-hub-signature-256': sign(raw) })).status, 401, 'signed over the RAW bytes');
  await wait(20);
  assert.deepEqual(s.got.map((x) => x.id), ['wamid.S1']);
  await s.close();
});

test('no WA_APP_SECRET: accepted only in demo mode', async () => {
  _resetDedupe();
  const body = { entry: [{ changes: [{ value: { messages: [m('wamid.D1')] } }] }] };
  const demo = await start({ appSecret: '', demoMode: true });
  assert.equal((await demo.post(body)).status, 200);
  await demo.close();
  const live = await start({ appSecret: '', demoMode: false });
  assert.equal((await live.post(body)).status, 401);
  await live.close();
});

test('every entry, change and message in one webhook reaches onMessage, in order', async () => {
  _resetDedupe();
  const s = await start({ appSecret: SECRET, demoMode: false });
  const raw = JSON.stringify({ entry: [
    { changes: [{ value: { messages: [m('wamid.A1'), m('wamid.A2')] } }, { value: { messages: [m('wamid.A3')] } }] },
    { changes: [{ value: { messages: [m('wamid.B1')], statuses: [{ status: 'read' }] } }] },
  ] });
  assert.equal((await s.post(raw, { 'x-hub-signature-256': sign(raw) })).status, 200);
  await wait(30);
  assert.deepEqual(s.got.map((x) => x.id), ['wamid.A1', 'wamid.A2', 'wamid.A3', 'wamid.B1']);
  await s.close();
});

test('failed delivery statuses are logged with Meta\'s error code and only the last 4 digits', async () => {
  const s = await start({ appSecret: SECRET, demoMode: false });
  const lines = [];
  const orig = console.warn;
  console.warn = (...a) => lines.push(a.join(' '));
  try {
    const raw = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [
      { status: 'failed', recipient_id: '919876543210', errors: [{ code: 131047, title: 'Re-engagement message' }] },
      { status: 'delivered', recipient_id: '919811112222' },
    ] } }] }] });
    assert.equal((await s.post(raw, { 'x-hub-signature-256': sign(raw) })).status, 200);
    await wait(20);
  } finally {
    console.warn = orig;
  }
  const failed = lines.filter((l) => l.includes('delivery FAILED'));
  assert.equal(failed.length, 1);
  assert.match(failed[0], /131047/);
  assert.match(failed[0], /••••3210/);
  assert.doesNotMatch(failed.join('\n'), /9198765/, 'never the full number');
  assert.equal(s.got.length, 0, 'statuses never reach onMessage');
  await s.close();
});

test('validSignature is constant-time safe for odd input', () => {
  const raw = Buffer.from('{}');
  assert.equal(validSignature(raw, sign(raw), SECRET), true);
  for (const h of [undefined, '', 'sha1=00', 'sha256=', sign(raw).toUpperCase()]) assert.equal(validSignature(raw, h, SECRET), false, String(h));
  assert.equal(validSignature(null, sign(raw), SECRET), false);
  assert.equal(validSignature(raw, sign(raw), ''), false);
});
