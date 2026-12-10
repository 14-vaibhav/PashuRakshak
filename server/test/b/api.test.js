// Dashboard API through the real Express app (in-memory MongoDB, B's fakes for A).
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, stopDb, clearDb, recordingScheduler, useTestSalts, testSalt, fakes } from './_setup.js';

const { createApp } = await import('../../src/app.js');
const { handleIncoming } = await import('../../src/b/index.js');
const { seedSampleData } = await import('../../src/b/db/sampleData.js');
const { Message } = await import('../../src/b/db/models.js');

let server;
let base;
let cookie = '';
const get = async (p) => { const r = await fetch(base + p, { headers: { cookie } }); return { status: r.status, body: await r.json() }; };
const { createUser } = await import('../../src/b/api/auth.js');

/** Creates an admin and signs in: every dashboard route needs a session. */
async function signInAsAdmin() {
  await createUser({ username: 'admin', password: 'admin-pass-123', role: 'admin' });
  const r = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin-pass-123' }),
  });
  cookie = r.headers.get('set-cookie').split(';')[0];
}
const PHONE = '919811100001';
let n = 0;
const send = (fields) => handleIncoming({ from: PHONE, id: `wamid.API${++n}`, timestamp: 1764000000, ...fields });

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
  await signInAsAdmin();
});

async function liveCase() {
  await send({ type: 'text', text: 'hello' });
  await send({ type: 'button', buttonId: 'LANG_hi', text: 'हिन्दी' });
  await send({ type: 'list', buttonId: 'VILLAGE_Hosahalli', text: 'Hosahalli' });
  await send({ type: 'button', buttonId: 'CONSENT_YES', text: 'Yes' });
  await send({ type: 'image', mediaId: 'P1' });
  await send({ type: 'list', buttonId: 'ANIMAL_cattle', text: 'Cow' });
  await send({ type: 'list', buttonId: 'SIGN_FEVER', text: 'Fever' });
  // Symptom questions; the verdict comes after them.
  await send({ type: 'button', buttonId: 'TRI_AGE_ADULT', text: 'Adult' });
  await send({ type: 'button', buttonId: 'TRI_SINCE_TODAY', text: 'Today' });
  await send({ type: 'button', buttonId: 'TRI_EATING_YES', text: 'Yes' });
  await send({ type: 'button', buttonId: 'TRI_STANDING_YES', text: 'Yes' });
  await send({ type: 'button', buttonId: 'TRI_SHIVERING_NO', text: 'No' });
}

test('every message in and out is logged, in order, including the voice note text', async () => {
  await liveCase();
  const msgs = await Message.find({ phone: PHONE }).sort({ at: 1, _id: 1 });
  const ins = msgs.filter((m) => m.direction === 'in');
  const outs = msgs.filter((m) => m.direction === 'out');
  assert.equal(ins.length, 12);
  assert.equal(outs.length, fakes.outbox.filter((m) => m.to === PHONE).length, 'every send is logged once');
  assert.deepEqual(ins.find((m) => m.kind === 'list' && m.options[0].id === 'SIGN_FEVER').options[0].title, 'Fever');
  assert.ok(outs.some((m) => m.kind === 'audio' && m.text?.includes('Fakecillin')), 'voice note logged with its words');
  assert.ok(outs.some((m) => m.kind === 'buttons' && m.options.length === 2), 'button options logged');
});

test('GET /api/chats and /api/chats/:id show the conversation and the latest case (phone masked)', async () => {
  await liveCase();
  const chats = (await get('/api/chats')).body;
  assert.equal(chats.length, 1);
  assert.equal(chats[0].phone, '••••0001');
  const logged = await Message.countDocuments({ phone: PHONE });
  assert.equal(chats[0].messages, logged, 'counts messages in both directions');
  const chat = (await get(`/api/chats/${chats[0].farmerId}`)).body;
  assert.ok(chat.messages.length >= 14);
  assert.equal(chat.messages[0].direction, 'in', 'oldest first');
  assert.ok(chat.latestCaseId);
  assert.equal(chat.farmer.phone, '••••0001');
  assert.equal((await get('/api/chats/not-an-id')).status, 400);
});

test('GET /api/stats counts verdicts, outcomes, replies and a 30-day daily series', async () => {
  await seedSampleData();
  await liveCase();
  const s = (await get('/api/stats?days=30')).body;
  assert.equal(s.cases.total, 21);
  assert.equal(s.medicinesChecked, 21);
  assert.equal(s.perDay.length, 30);
  // 21 cases, but one sample case is 30 days old: outside "today and the 29 days before".
  assert.equal(s.perDay.reduce((a, d) => a + d.cases, 0), 20, 'every case in the window lands on a day');
  assert.equal(s.perDay.at(-1).cases >= 1, true, 'the live case is on today');
  assert.equal(s.unsafeCaught, s.verdicts.BANNED + s.verdicts.EXPIRED + s.verdicts.WRONG_ANIMAL);
  assert.equal(s.includesSample, true);
  assert.ok(s.checkIns.replyRate > 0 && s.checkIns.replyRate <= 1);
  assert.ok(s.signs.some((x) => x.sign === 'FEVER'));
  assert.ok(s.villages.find((v) => v.name === 'Hosahalli').open >= 1);
});

test('GET /api/villages/:name zooms into one village with its alerts', async () => {
  await seedSampleData();
  const v = (await get('/api/villages/Bidadi')).body;
  assert.equal(v.alerts.length, 1);
  assert.equal(v.alerts[0].caseIds.length, 3);
  assert.equal(v.casesWithLocation, 5);
  assert.equal((await get('/api/villages/Nowhere')).status, 404);
});
