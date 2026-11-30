import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

// Config is read when first imported, so set the token before importing.
process.env.WA_VERIFY_TOKEN = 'test-verify-token';
const { createWebhookRouter } = await import('../../src/a/whatsapp/webhook.js');
const { _resetDedupe } = await import('../../src/a/whatsapp/dedupe.js');

const wrap = (message) => ({ entry: [{ changes: [{ value: { messages: [message] } }] }] });
const textMsg = (id) => wrap({ from: '919876543210', id, timestamp: '1764000000', type: 'text', text: { body: 'hi' } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer(onMessage) {
  const app = express();
  app.use(express.json());
  app.use('/', createWebhookRouter({ onMessage }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const url = `http://127.0.0.1:${server.address().port}/webhook`;
  return { url, close: () => new Promise((r) => server.close(r)) };
}

const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('GET /webhook echoes the challenge when the token matches', async () => {
  const s = await startServer(() => {});
  const ok = await fetch(`${s.url}?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=12345`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '12345');

  const wrongToken = await fetch(`${s.url}?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=12345`);
  assert.equal(wrongToken.status, 403);

  const wrongMode = await fetch(`${s.url}?hub.mode=unsubscribe&hub.verify_token=test-verify-token&hub.challenge=1`);
  assert.equal(wrongMode.status, 403);
  await s.close();
});

test('POST /webhook passes a parsed message to onMessage once', async () => {
  _resetDedupe();
  const got = [];
  const s = await startServer((msg) => got.push(msg));

  const res = await post(s.url, textMsg('wamid.ONE'));
  assert.equal(res.status, 200);
  await post(s.url, textMsg('wamid.ONE')); // Meta's retry: must be skipped
  await wait(20);

  assert.equal(got.length, 1);
  assert.equal(got[0].text, 'hi');
  assert.equal(got[0].timestamp, 1764000000);
  await s.close();
});

test('status updates never reach onMessage', async () => {
  _resetDedupe();
  let calls = 0;
  const s = await startServer(() => { calls++; });
  const res = await post(s.url, { entry: [{ changes: [{ value: { statuses: [{ id: 'x', status: 'delivered' }] } }] }] });
  assert.equal(res.status, 200);
  await wait(20);
  assert.equal(calls, 0);
  await s.close();
});

test('replies 200 before slow work finishes, and survives onMessage errors', async () => {
  _resetDedupe();
  const s = await startServer(async (msg) => {
    if (msg.id === 'wamid.SLOW') await wait(500);
    throw new Error('boom from B');
  });
  const errors = [];
  const origError = console.error;
  console.error = (...a) => errors.push(a);

  const t = Date.now();
  const res = await post(s.url, textMsg('wamid.SLOW'));
  assert.equal(res.status, 200);
  assert.ok(Date.now() - t < 300, 'webhook waited for onMessage');

  const res2 = await post(s.url, textMsg('wamid.THROWS'));
  assert.equal(res2.status, 200, 'server still up after an onMessage error');
  await wait(600);
  console.error = origError;

  assert.equal(errors.length, 2);
  await s.close();
});

test('needs an onMessage function', () => {
  assert.throws(() => createWebhookRouter({}), TypeError);
});
