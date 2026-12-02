import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import axios from 'axios';

process.env.WA_TOKEN = 'test-token';
process.env.WA_PHONE_NUMBER_ID = '111222333';
process.env.UPLOAD_DIR = path.join(os.tmpdir(), `pr-echo-${process.pid}`);

const { handleEcho, createEchoApp } = await import('../../scripts/echo-bot.js');

// Fake WhatsApp: media lookups return a URL, file fetches return bytes, sends return an id.
let calls = [];
let failSends = false;
axios.defaults.adapter = async (cfg) => {
  calls.push(cfg);
  const ok = (data) => ({ data, status: 200, statusText: 'OK', headers: {}, config: cfg });
  if (cfg.url.endsWith('/messages')) {
    if (failSends) {
      const err = new Error('Request failed with status 401');
      err.response = { status: 401, data: { error: { message: 'Invalid OAuth access token' } } };
      throw err;
    }
    return ok({ messages: [{ id: 'wamid.ECHO' }] });
  }
  if (cfg.url.startsWith('https://files.example')) return ok(Buffer.from('fake-bytes'));
  return ok({ url: 'https://files.example/m', mime_type: cfg.url.includes('AUD') ? 'audio/ogg; codecs=opus' : 'image/jpeg' });
};

const sent = () => calls.filter((c) => c.url.endsWith('/messages')).map((c) => JSON.parse(c.data));
const base = { from: '919876543210', timestamp: 1764000000 };
const reset = () => {
  calls = [];
  failSends = false;
};

test.after(() => fs.rm(process.env.UPLOAD_DIR, { recursive: true, force: true }));

test('text is echoed back to the sender', async () => {
  reset();
  await handleEcho({ ...base, id: 'w1', type: 'text', text: 'namaste' });
  assert.deepEqual(sent()[0], { messaging_product: 'whatsapp', to: base.from, type: 'text', text: { body: 'Echo: namaste' } });
});

test('image is downloaded and the saved file name is sent', async () => {
  reset();
  const reply = await handleEcho({ ...base, id: 'w2', type: 'image', mediaId: 'IMG123' });
  assert.equal(reply, 'Saved: IMG123.jpg');
  assert.equal(sent()[0].text.body, 'Saved: IMG123.jpg');
  assert.equal(await fs.readFile(path.join(process.env.UPLOAD_DIR, 'IMG123.jpg'), 'utf8'), 'fake-bytes');
});

test('voice note is saved as .ogg', async () => {
  reset();
  assert.equal(await handleEcho({ ...base, id: 'w3', type: 'audio', mediaId: 'AUD9' }), 'Saved: AUD9.ogg');
});

test('button and list taps send back the buttonId', async () => {
  reset();
  await handleEcho({ ...base, id: 'w4', type: 'button', buttonId: 'LANG_hi', text: 'Hindi' });
  await handleEcho({ ...base, id: 'w5', type: 'list', buttonId: 'ANIMAL_goat', text: 'Goat' });
  assert.deepEqual(sent().map((b) => b.text.body), ['Tapped: LANG_hi', 'Tapped: ANIMAL_goat']);
});

test('unsupported type gets a short note', async () => {
  reset();
  assert.equal(await handleEcho({ ...base, id: 'w6', type: 'unsupported' }), 'Unsupported message type');
});

test('a failed send (no valid token) is logged, not thrown', async () => {
  reset();
  failSends = true;
  const reply = await handleEcho({ ...base, id: 'w7', type: 'text', text: 'hi' });
  assert.equal(reply, 'Echo: hi');
});

test('very long text is clipped to the WhatsApp body limit', async () => {
  reset();
  await handleEcho({ ...base, id: 'w8', type: 'text', text: 'x'.repeat(2000) });
  assert.equal(sent()[0].text.body.length, 1024);
});

test('a real webhook POST goes through the router to the echo reply', async () => {
  reset();
  const server = createEchoApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ value: { messages: [{ from: base.from, id: 'wamid.ROUTER1', timestamp: '1764000000', type: 'text', text: { body: 'via router' } }] } }] }],
      }),
    });
    assert.equal(res.status, 200);
    // The reply is sent after the 200, so wait briefly for it.
    for (let i = 0; i < 50 && sent().length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(sent()[0].text.body, 'Echo: via router');
  } finally {
    server.close();
  }
});
