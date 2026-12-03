import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import axios from 'axios';

process.env.VISION_API_KEY = 'test-vision-key';
process.env.VISION_MODEL = 'gemini-test-model';

const { readLabel, parseReply, PROMPT } = await import('../../src/a/vision/readLabel.js');
const A = await import('../../src/a/index.js');

// ---- fake Gemini ----
let calls = [];
let reply = () => ({ status: 200, data: {} });
axios.defaults.adapter = async (cfg) => {
  calls.push(cfg);
  const r = await reply(cfg, calls.length);
  if (r.networkError || r.status >= 400) {
    const err = new Error(r.networkError ? 'socket hang up' : `Request failed with status ${r.status}`);
    if (!r.networkError) err.response = { status: r.status, data: r.data ?? {} };
    throw err;
  }
  return { data: r.data, status: r.status, statusText: 'OK', headers: {}, config: cfg };
};
const set = (fn) => {
  calls = [];
  reply = fn;
};
// Gemini's reply shape, with `text` as the model's answer.
const gem = (text) => ({ status: 200, data: { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] } });
const answer = (o) =>
  gem(JSON.stringify({
    isMedicine: true, brand: 'Ivomec', salt: 'Ivermectin', strength: '1% w/v', form: 'injection',
    expiry: 'EXP 03/27', forVeterinaryUse: true, targetAnimals: ['cattle'], unreadableFields: [], confidence: 0.93, ...o,
  }));

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-vision-'));
const photo = path.join(dir, 'IMG_0001.jpg');
await fs.writeFile(photo, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
test.after(() => fs.rm(dir, { recursive: true, force: true }));

test('good photo: request is right and the label comes back', async () => {
  set(() => answer({}));
  const r = await readLabel(photo);
  assert.deepEqual(r, {
    ok: true,
    label: {
      brand: 'Ivomec', salt: 'Ivermectin', strength: '1% w/v', form: 'injection', expiry: 'EXP 03/27',
      forVeterinaryUse: true, targetAnimals: ['cattle'], unreadableFields: [], confidence: 0.93,
    },
  });
  const c = calls[0];
  assert.equal(c.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent');
  assert.equal(c.headers['x-goog-api-key'], 'test-vision-key');
  const body = JSON.parse(c.data);
  assert.equal(body.generationConfig.temperature, 0);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.contents[0].parts[0].text, PROMPT);
  assert.equal(body.contents[0].parts[1].inline_data.mime_type, 'image/jpeg');
  assert.equal(body.contents[0].parts[1].inline_data.data, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64'));
});

test('bad JSON once, then good: retried and read', async () => {
  set((cfg, n) => (n === 1 ? gem('Sure! The label says Ivomec') : answer({})));
  const r = await readLabel(photo);
  assert.equal(r.ok, true);
  assert.equal(calls.length, 2);
});

test('bad JSON twice: UNREADABLE', async () => {
  set(() => gem('{"brand": "Ivomec", '));
  assert.deepEqual(await readLabel(photo), { ok: false, reason: 'UNREADABLE' });
  assert.equal(calls.length, 2);
});

test('valid JSON but wrong shape twice: UNREADABLE', async () => {
  set(() => answer({ confidence: 1.7 }));
  assert.deepEqual(await readLabel(photo), { ok: false, reason: 'UNREADABLE' });
  set(() => gem(JSON.stringify({ brand: 'Ivomec' })));
  assert.deepEqual(await readLabel(photo), { ok: false, reason: 'UNREADABLE' });
});

test('empty reply (e.g. blocked) twice: UNREADABLE', async () => {
  set(() => ({ status: 200, data: { candidates: [], promptFeedback: { blockReason: 'OTHER' } } }));
  assert.deepEqual(await readLabel(photo), { ok: false, reason: 'UNREADABLE' });
});

test('low confidence: LOW_CONFIDENCE', async () => {
  set(() => answer({ confidence: 0.74 }));
  assert.deepEqual(await readLabel(photo), { ok: false, reason: 'LOW_CONFIDENCE' });
  set(() => answer({ confidence: 0.75 }));
  assert.equal((await readLabel(photo)).ok, true, '0.75 itself is enough');
});

test('not a medicine: NOT_MEDICINE', async () => {
  set(() => answer({ isMedicine: false, brand: null, salt: null, confidence: 0 }));
  assert.deepEqual(await readLabel(photo), { ok: false, reason: 'NOT_MEDICINE' });
});

test('brand and salt both unreadable: UNREADABLE even with high confidence', async () => {
  set(() => answer({ brand: null, salt: '  ', confidence: 0.9 }));
  assert.deepEqual(await readLabel(photo), { ok: false, reason: 'UNREADABLE' });
});

test('500 twice: API_ERROR is returned, not thrown', async () => {
  set(() => ({ status: 500, data: { error: { message: 'Internal error' } } }));
  assert.deepEqual(await readLabel(photo), { ok: false, reason: 'API_ERROR' });
  assert.equal(calls.length, 2);
});

test('500 then good: one retry fixes it', async () => {
  set((cfg, n) => (n === 1 ? { status: 503 } : answer({})));
  assert.equal((await readLabel(photo)).ok, true);
});

test('network error twice: API_ERROR', async () => {
  set(() => ({ networkError: true }));
  assert.deepEqual(await readLabel(photo), { ok: false, reason: 'API_ERROR' });
});

test('bad key (400/403) is not retried: API_ERROR', async () => {
  set(() => ({ status: 400, data: { error: { message: 'API key not valid' } } }));
  assert.deepEqual(await readLabel(photo), { ok: false, reason: 'API_ERROR' });
  assert.equal(calls.length, 1);
});

test('targetAnimals keeps only the six allowed words', async () => {
  set(() => answer({ targetAnimals: ['Cattle', 'cow', 'dog', 'goat', 'goat', 'horses'] }));
  assert.deepEqual((await readLabel(photo)).label.targetAnimals, ['cattle', 'goat']);
});

test('null fields are always listed in unreadableFields; unknown names dropped', async () => {
  set(() => answer({ expiry: null, strength: '', unreadableFields: ['expiry', 'colour'] }));
  const { label } = await readLabel(photo);
  assert.equal(label.expiry, null);
  assert.equal(label.strength, null);
  assert.deepEqual(label.unreadableFields.sort(), ['expiry', 'strength']);
});

test('salt with several ingredients is kept as printed', async () => {
  set(() => answer({ brand: null, salt: 'Amoxycillin 250 mg + Cloxacillin 250 mg' }));
  assert.equal((await readLabel(photo)).label.salt, 'Amoxycillin 250 mg + Cloxacillin 250 mg');
});

test('markdown code fences around the JSON are tolerated', () => {
  assert.equal(parseReply('```json\n{"isMedicine":false,"brand":null,"salt":null,"strength":null,"form":null,"expiry":null,"forVeterinaryUse":null,"targetAnimals":[],"unreadableFields":[],"confidence":0}\n```').isMedicine, false);
});

test('png photos are sent as image/png', async () => {
  const png = path.join(dir, 'x.PNG');
  await fs.writeFile(png, 'png');
  set(() => answer({}));
  await readLabel(png);
  assert.equal(JSON.parse(calls[0].data).contents[0].parts[1].inline_data.mime_type, 'image/png');
});

test('programming mistakes throw: no path, missing file', async () => {
  set(() => answer({}));
  await assert.rejects(readLabel(''), RangeError);
  await assert.rejects(readLabel(path.join(dir, 'missing.jpg')), /ENOENT/);
  assert.equal(calls.length, 0);
});

test('index.js exports the real readLabel', () => {
  assert.equal(A.readLabel, readLabel);
});

test('missing VISION_API_KEY / VISION_MODEL gives a clear error', async () => {
  const mod = new URL('../../src/a/vision/readLabel.js', import.meta.url).href; // file:// URL works on Windows too
  const code = `const { readLabel } = await import(${JSON.stringify(mod)});
    try { await readLabel(${JSON.stringify(photo)}); } catch (e) { console.log(e.message); }`;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, VISION_API_KEY: '', VISION_MODEL: '' },
  });
  assert.match(stdout, /VISION_API_KEY and VISION_MODEL not set/);
});
