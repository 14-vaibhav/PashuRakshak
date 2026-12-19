// The website chat (api/webchat.js): the same receptionist as WhatsApp, reached from a web page.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, stopDb, clearDb, recordingScheduler, useTestSalts, testSalt, fakes } from './_setup.js';

const { createApp } = await import('../../src/app.js');
const { Farmer, Case, Treatment } = await import('../../src/b/db/models.js');

let server;
let base;
before(async () => {
  await startDb();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await stopDb();
});
beforeEach(async () => {
  await clearDb();
  recordingScheduler();
  fakes.outbox.length = 0;
  await useTestSalts([testSalt()]);
});

// Each call comes from its own address (behind a proxy), so the per-address limits never mix tests up.
let ip = 0;
const post = async (p, body, token, from = `10.0.${Math.floor(++ip / 250)}.${ip % 250}`) => {
  const r = await fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': from, ...(token ? { 'x-chat-token': token } : {}) },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
};
const messages = async (token, after) => {
  const r = await fetch(`${base}/api/web/messages${after ? `?after=${encodeURIComponent(after)}` : ''}`, { headers: { 'x-chat-token': token } });
  return { status: r.status, body: await r.json() };
};
const start = async (lang) => (await post('/api/web/start', { lang })).body.token;
const tap = (token, buttonId, title) => post('/api/web/send', { buttonId, title }, token);
const lastBot = async (token) => (await messages(token)).body.messages.filter((m) => m.from === 'bot').at(-1);
// A 1x1 JPEG is enough: the fake label reader only looks at the file name.
const PHOTO = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`;

test('start in English: the language is the first answer, then the village question; nothing goes to WhatsApp', async () => {
  const token = await start('en');
  assert.ok(token && token.length >= 32);
  const { messages: m, language } = (await messages(token)).body;
  assert.equal(language, 'en');
  assert.deepEqual(m.map((x) => x.from), ['you', 'bot']);
  assert.equal(m[0].text, 'English');
  assert.match(m[1].text, /village/i);
  assert.ok(m[1].options.some((o) => o.id === 'VILLAGE_Hosahalli'));
  assert.equal(fakes.outbox.length, 0, 'no WhatsApp / SMS / voice note was sent');
  const f = await Farmer.findOne({ channel: 'web' }).select('+webTokenHash').lean();
  assert.match(f.phone, /^web\d{10}$/);
  assert.notEqual(f.webTokenHash, token, 'only a hash of the token is stored');
});

test('Hindi and Kannada start the same way; an unknown language is refused', async () => {
  for (const lang of ['hi', 'kn']) {
    const token = await start(lang);
    assert.equal((await messages(token)).body.language, lang);
  }
  assert.equal((await post('/api/web/start', { lang: 'fr' })).status, 400);
});

test('a full chat: sign-up, medicine photo, animal, problem, symptom questions -> case, verdict and first aid', async () => {
  const token = await start('en');
  await tap(token, 'VILLAGE_Hosahalli', 'Hosahalli');
  await tap(token, 'CONSENT_YES', 'Yes');
  assert.match((await lastBot(token)).text, /photo/i);
  assert.equal((await post('/api/web/send', { photo: PHOTO }, token)).status, 200);
  await tap(token, 'ANIMAL_cattle', 'Cow');
  await tap(token, 'SIGN_FEVER', 'Fever');
  for (const id of ['TRI_AGE_ADULT', 'TRI_SINCE_TODAY', 'TRI_EATING_YES', 'TRI_STANDING_YES', 'TRI_SHIVERING_NO']) await tap(token, id, id);
  const c = await Case.findOne({}).lean();
  assert.equal(c.signCategory, 'FEVER');
  assert.equal(c.village, 'Hosahalli');
  const t = await Treatment.findOne({ case: c._id }).lean();
  assert.match(t.photoPath, /web-[\w-]+\.jpg$/);
  const bot = (await messages(token)).body.messages.filter((m) => m.from === 'bot').map((m) => m.text).join('\n');
  assert.match(bot, /Fakecillin/);
  assert.match(bot, /first aid/i);
  assert.ok(!/\n\(/.test(bot), 'English chat: no second English copy in brackets');
  assert.equal(fakes.outbox.filter((o) => o.kind === 'audio').length, 0, 'no voice notes: the browser speaks');
});

test('danger words on the website get the same emergency help: the animal, then first aid and 1962', async () => {
  const token = await start('en');
  await tap(token, 'VILLAGE_Hosahalli', 'Hosahalli');
  await tap(token, 'CONSENT_YES', 'Yes');
  await post('/api/web/send', { text: 'my cow is bleeding badly' }, token);
  // Emergencies ask which animal first (one tap), then first aid and 1962.
  assert.match((await lastBot(token)).text, /urgent/i);
  await tap(token, 'ANIMAL_cattle', 'Cow');
  const bot = (await messages(token)).body.messages.filter((m) => m.from === 'bot').map((m) => m.text).join('\n');
  assert.match(bot, /1962/);
});

test('test mode still sends REAL first-aid steps (A\'s sourced library), never placeholders', async () => {
  fakes.useStandInFirstAid(false);
  try {
    const token = await start('en');
    await tap(token, 'VILLAGE_Hosahalli', 'Hosahalli');
    await tap(token, 'CONSENT_YES', 'Yes');
    await post('/api/web/send', { text: 'my cow is bleeding badly' }, token);
    await tap(token, 'ANIMAL_cattle', 'Cow');
    const bot = (await messages(token)).body.messages.filter((m) => m.from === 'bot').map((m) => m.text).join('\n');
    assert.match(bot, /Press a clean cloth/i, 'the real bleeding steps');
    assert.match(bot, /FAO/, 'with their source');
    assert.doesNotMatch(bot, /step 1|Fake Source/, 'no stand-in text');
    assert.match(bot, /1962/);
  } finally {
    fakes.useStandInFirstAid(true);
  }
});

test('"after" returns only newer messages; a wrong token sees nothing', async () => {
  const token = await start('en');
  const first = (await messages(token)).body.messages;
  await tap(token, 'VILLAGE_Hosahalli', 'Hosahalli');
  const newer = (await messages(token, first.at(-1).at)).body.messages;
  assert.ok(newer.length >= 2);
  assert.ok(newer.every((m) => new Date(m.at) > new Date(first.at(-1).at)));
  assert.equal((await messages('x'.repeat(40))).status, 401);
  assert.equal((await post('/api/web/send', { text: 'hi' }, 'x'.repeat(40))).status, 401);
  assert.equal((await post('/api/web/send', { text: 'hi' })).status, 401);
});

test('bad input is refused: empty message, a non-image, an oversized photo', async () => {
  const token = await start('en');
  assert.equal((await post('/api/web/send', {}, token)).status, 400);
  assert.equal((await post('/api/web/send', { photo: 'data:text/html;base64,PGI+' }, token)).status, 400);
  const big = `data:image/jpeg;base64,${Buffer.alloc(1.6 * 1024 * 1024).toString('base64')}`;
  assert.equal((await post('/api/web/send', { photo: big }, token)).status, 413);
});

test('WhatsApp farmers still get only Hindi and Kannada (English is website-only)', async () => {
  const { handleIncoming } = await import('../../src/b/index.js');
  await handleIncoming({ from: '919811100099', id: 'w1', timestamp: 1, type: 'text', text: 'hello' });
  const ask = fakes.outbox.find((o) => o.kind === 'buttons');
  assert.deepEqual(ask.ids, ['LANG_hi', 'LANG_kn']);
  await handleIncoming({ from: '919811100099', id: 'w2', timestamp: 2, type: 'button', buttonId: 'LANG_en', text: 'English' });
  assert.equal((await Farmer.findOne({ phone: '919811100099' })).language, 'hi', 'LANG_en is ignored on WhatsApp');
});

test('one address can start only 5 chats a minute', async () => {
  const codes = [];
  for (let i = 0; i < 6; i += 1) codes.push((await post('/api/web/start', { lang: 'en' }, undefined, '10.9.9.9')).status);
  assert.deepEqual(codes, [201, 201, 201, 201, 201, 429]);
});

test('website chats get no voice notes at check-ins either (the browser reads the text aloud)', async () => {
  const token = await start('en');
  const farmer = await Farmer.findOne({ channel: 'web' });
  const { sendCheckInQuestion } = await import('../../src/b/receptionist/messages.js');
  fakes.outbox.length = 0;
  for (const kind of ['DAY1', 'DAY3', 'DAY7']) await sendCheckInQuestion(farmer, kind);
  assert.equal(fakes.outbox.filter((o) => o.kind === 'audio').length, 0, 'no voice note to a website chat');
  const bot = (await messages(token)).body.messages.filter((m) => m.from === 'bot');
  assert.ok(bot.some((m) => m.options.some((o) => o.id === 'DAY7_YES')), 'the check-in question itself is shown');
});

test('the medicine card never quotes the company\'s "uses" lines (they name diseases)', async () => {
  await start('en');
  const farmer = await Farmer.findOne({ channel: 'web' });
  const { sayMedicineInfo } = await import('../../src/b/receptionist/messages.js');
  const text = await sayMedicineInfo(farmer, {
    brand: 'Test brand',
    product: { brand: 'Test brand', manufacturer: 'Test maker', form: 'bolus' },
    salts: [],
    info: { species: 'Cattle, Buffalo', uses: ['Treatment of Pyometra (Chronic Endometritis)'] },
  });
  assert.match(text, /Cattle, Buffalo/, 'the animals the company names are still shown');
  assert.doesNotMatch(text, /Pyometra|Endometritis/, 'no disease name from the company text');
});
