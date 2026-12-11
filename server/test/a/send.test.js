import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import axios from 'axios';

process.env.WA_TOKEN = 'test-token';
process.env.WA_PHONE_NUMBER_ID = '111222333';
process.env.WA_API_VERSION = 'v25.0';
process.env.UPLOAD_DIR = path.join(os.tmpdir(), `pr-uploads-${process.pid}`);

const { sendText, sendButtons, sendList, sendAudio } = await import('../../src/a/whatsapp/send.js');
const { downloadMedia, extForMime } = await import('../../src/a/whatsapp/media.js');

// Replace axios's network layer: every request is recorded and answered by `reply`.
let calls = [];
let reply = () => ({ status: 200, data: { messages: [{ id: 'wamid.SENT' }] } });
axios.defaults.adapter = async (cfg) => {
  calls.push(cfg);
  const r = await reply(cfg, calls.length);
  if (r.status >= 400 || r.networkError) {
    const err = new Error(r.networkError ? 'socket hang up' : `Request failed with status ${r.status}`);
    if (!r.networkError) err.response = { status: r.status, data: r.data ?? {} };
    throw err;
  }
  return { data: r.data, status: r.status, statusText: 'OK', headers: {}, config: cfg };
};
const reset = (fn) => {
  calls = [];
  if (fn) reply = fn;
  else reply = () => ({ status: 200, data: { messages: [{ id: 'wamid.SENT' }] } });
};
const body = (c) => JSON.parse(c.data);
const TO = '919876543210';

test('sendText posts the right payload and returns the message id', async () => {
  reset();
  const id = await sendText(TO, 'namaste');
  assert.equal(id, 'wamid.SENT');
  assert.equal(calls[0].url, 'https://graph.facebook.com/v25.0/111222333/messages');
  assert.equal(calls[0].headers.Authorization, 'Bearer test-token');
  assert.deepEqual(body(calls[0]), { messaging_product: 'whatsapp', to: TO, type: 'text', text: { body: 'namaste' } });
});

test('sendButtons builds reply buttons', async () => {
  reset();
  await sendButtons(TO, 'Which language?', [{ id: 'LANG_hi', title: 'हिंदी' }, { id: 'LANG_kn', title: 'ಕನ್ನಡ' }]);
  const b = body(calls[0]);
  assert.equal(b.interactive.type, 'button');
  assert.deepEqual(b.interactive.action.buttons[0], { type: 'reply', reply: { id: 'LANG_hi', title: 'हिंदी' } });
});

test('sendList builds one section of rows', async () => {
  reset();
  await sendList(TO, 'Which animal?', 'Choose', [{ id: 'ANIMAL_goat', title: 'Goat' }, { id: 'ANIMAL_pig', title: 'Pig', description: 'Suar' }]);
  const a = body(calls[0]).interactive.action;
  assert.equal(a.button, 'Choose');
  assert.equal(a.sections.length, 1);
  assert.deepEqual(a.sections[0].rows[1], { id: 'ANIMAL_pig', title: 'Pig', description: 'Suar' });
});

test('limit violations throw RangeError before any network call', async () => {
  reset();
  const btn = (n) => Array.from({ length: n }, (_, i) => ({ id: `B${i}`, title: `b${i}` }));
  const row = (n) => Array.from({ length: n }, (_, i) => ({ id: `R${i}`, title: `r${i}` }));
  await assert.rejects(sendButtons(TO, 'x', btn(4)), RangeError);
  await assert.rejects(sendButtons(TO, 'x', [{ id: 'A', title: 'x'.repeat(21) }]), RangeError);
  await assert.rejects(sendList(TO, 'x', 'Go', row(11)), RangeError);
  await assert.rejects(sendList(TO, 'x', 'Go', [{ id: 'A', title: 'x'.repeat(25) }]), RangeError);
  await assert.rejects(sendText(TO, 'x'.repeat(1025)), RangeError);
  await assert.rejects(sendText('+919876543210', 'hi'), RangeError);
  assert.equal(calls.length, 0);
});

test('retries once on 5xx, then succeeds', async () => {
  reset((cfg, n) => (n === 1 ? { status: 503 } : { status: 200, data: { messages: [{ id: 'wamid.RETRY' }] } }));
  assert.equal(await sendText(TO, 'hi'), 'wamid.RETRY');
  assert.equal(calls.length, 2);
});

test('retries once on a network error, then throws', async () => {
  reset(() => ({ networkError: true }));
  await assert.rejects(sendText(TO, 'hi'), /after retry/);
  assert.equal(calls.length, 2);
});

test('does not retry a 4xx (our mistake, not Meta\'s)', async () => {
  reset(() => ({ status: 400, data: { error: { message: 'Invalid parameter' } } }));
  await assert.rejects(sendText(TO, 'hi'), /Invalid parameter/);
  assert.equal(calls.length, 1);
});

test('sendAudio uploads the file, then sends it by media id', async () => {
  const file = path.join(os.tmpdir(), `voice-${process.pid}.ogg`);
  await fs.writeFile(file, 'OggS fake audio');
  reset((cfg) => (cfg.url.endsWith('/media') ? { status: 200, data: { id: 'MEDIA_UP' } } : { status: 200, data: { messages: [{ id: 'wamid.AUDIO' }] } }));
  assert.equal(await sendAudio(TO, file), 'wamid.AUDIO');
  assert.equal(calls[0].url, 'https://graph.facebook.com/v25.0/111222333/media');
  assert.deepEqual(body(calls[1]).audio, { id: 'MEDIA_UP' });
});

test('downloadMedia saves the file with the right extension', async () => {
  reset((cfg) => (cfg.url.endsWith('/MEDIA9')
    ? { status: 200, data: { url: 'https://lookaside.example/abc', mime_type: 'audio/ogg; codecs=opus' } }
    : { status: 200, data: Buffer.from('OggS bytes') }));
  const p = await downloadMedia('MEDIA9');
  assert.ok(path.isAbsolute(p));
  assert.ok(p.endsWith('MEDIA9.ogg'));
  assert.equal(await fs.readFile(p, 'utf8'), 'OggS bytes');
  assert.equal(calls[1].headers.Authorization, 'Bearer test-token');
});

test('mime types map to the PRD extensions', () => {
  assert.equal(extForMime('image/jpeg'), 'jpg');
  assert.equal(extForMime('image/png'), 'png');
  assert.equal(extForMime('image/webp'), 'webp');
  assert.equal(extForMime('audio/ogg; codecs=opus'), 'ogg');
  assert.equal(extForMime('audio/mpeg'), 'mp3');
  assert.equal(extForMime('audio/amr'), 'amr');
  assert.equal(extForMime('audio/mp4'), 'm4a');
});
