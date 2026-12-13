// Where Person A's newer features (symptom questions, first aid, vet call-back, 5 km alerts) meet Part B's
// dashboard API, assisted mode and basic phones.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, stopDb, clearDb, recordingScheduler, useTestSalts, testSalt, fakes } from './_setup.js';

const { createApp } = await import('../../src/app.js');
const { handleIncoming } = await import('../../src/b/index.js');
const { Farmer, Case, Alert, Message } = await import('../../src/b/db/models.js');
const { createUser } = await import('../../src/b/api/auth.js');
const { seedSampleData } = await import('../../src/b/db/sampleData.js');
const { runJob } = await import('../../src/b/scheduler/jobs.js');
const { getSentence, bilingual } = await import('../../src/b/safety/sentences.js');
const { useBasicPhoneTransport } = await import('../../src/b/receptionist/messages.js');
const { raiseVillageAlert } = await import('../../src/b/receptionist/flows/villageAlert.js');

const PHONE = '919811100021';
const PV1 = '919800000061';
const PV2 = '919800000062';
const BASIC = '919876543210';
const hi = (k, v) => bilingual(k, 'hi', v); // what the farmer reads: Hindi + the English meaning
const sent = (to) => fakes.outbox.filter((m) => m.to === to);
const texts = (to) => sent(to).map((m) => m.text);
let n = 0;
const from = (phone) => ({
  text: (t) => handleIncoming({ from: phone, id: `wamid.I${++n}`, timestamp: 1764000000, type: 'text', text: t }),
  tap: (id, type = 'button') => handleIncoming({ from: phone, id: `wamid.I${++n}`, timestamp: 1764000000, type, buttonId: id, text: id }),
  photo: () => handleIncoming({ from: phone, id: `wamid.I${++n}`, timestamp: 1764000000, type: 'image', mediaId: 'M1' }),
});
const vet = (phone, over = {}) => Farmer.create({ phone, role: 'paravet', village: 'Hosahalli', language: 'hi', lastInboundAt: new Date(), ...over });

let server;
let base;
let cookie;
const get = async (p) => { const r = await fetch(base + p, { headers: { cookie } }); return { status: r.status, body: await r.json() }; };
async function signIn(username, password) {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
}

before(async () => {
  await startDb();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await stopDb(); });
beforeEach(async () => {
  await clearDb();
  recordingScheduler();
  useBasicPhoneTransport();
  fakes.outbox.length = 0;
  fakes.unreachable.clear();
  fakes.setFakeAlert(null);
  await useTestSalts([testSalt()]);
  await createUser({ username: 'admin', password: 'admin-pass-123', role: 'admin' });
  await signIn('admin', 'admin-pass-123');
});

const readyFarmer = () => Farmer.create({ phone: PHONE, village: 'Hosahalli', language: 'hi', consentToShare: true, consentAt: new Date(), lastInboundAt: new Date() });
/** Photo -> cow -> skin problem -> "since long" -> AMBER. */
async function amber(f) {
  await f.photo();
  await f.tap('ANIMAL_cattle', 'list');
  await f.tap('SIGN_SKIN', 'list');
  for (const id of ['TRI_AGE_ADULT', 'TRI_SINCE_LONG', 'TRI_EATING_YES', 'TRI_STANDING_YES']) await f.tap(id);
  return Case.findOne().sort({ openedAt: -1 });
}

test('the case API shows urgency, first aid and the call-back, and never a full phone number', async () => {
  await readyFarmer();
  await vet(PV1, { name: 'Dr Test' });
  const c = await amber(from(PHONE));
  await from(PV1).tap(`VETCALL_YES_${c._id}`);
  const { body } = await get(`/api/cases/${c._id}`);
  assert.equal(body.case.triageLevel, 'AMBER');
  assert.equal(body.case.ageGroup, 'ADULT');
  assert.equal(body.firstAid.entryId, 'FAKE_SKIN');
  assert.ok(body.firstAid.at);
  assert.equal(body.callback.status, 'ACCEPTED');
  assert.deepEqual(body.callback.by, { name: 'Dr Test', role: 'paravet', phone: '••••0061' });
  assert.ok(!JSON.stringify(body).includes(PV1) && !JSON.stringify(body).includes(PHONE), 'phones stay masked');
  const row = (await get('/api/cases')).body[0];
  assert.deepEqual([row.triageLevel, row.ageGroup, row.callback, row.flags], ['AMBER', 'ADULT', 'ACCEPTED', []]);
});

test('a first-aid entry of the real library is shown with its title, steps and source', async () => {
  await seedSampleData();
  const c = await Case.findOne({ 'firstAid.entryId': 'FEVER' });
  const { firstAid } = (await get(`/api/cases/${c._id}`)).body;
  assert.ok(firstAid.title && firstAid.steps.length >= 3 && firstAid.source.includes('FAO'));
});

test('overview counts and the "needs attention" list; sample cases carry the new details', async () => {
  await seedSampleData();
  const s = (await get('/api/stats')).body;
  assert.equal(s.triage.RED + s.triage.AMBER + s.triage.GREEN, 20);
  assert.equal(s.firstAidSent, 20);
  assert.ok(s.triage.RED && s.triage.AMBER && s.triage.GREEN && s.callbacks.accepted && s.callbacks.waiting);
  const list = (await get('/api/cases?attention=1')).body;
  assert.equal(list.length, s.needsAttention);
  assert.ok(list.length > 0 && list.every((c) => c.flags.length > 0));
});

test('the department sees urgency but still not the farmer', async () => {
  await seedSampleData();
  await createUser({ username: 'dept', password: 'dept-pass-123', role: 'department' });
  await signIn('dept', 'dept-pass-123');
  const row = (await get('/api/cases')).body[0];
  assert.ok(row.triageLevel);
  assert.equal(row.farmerPhone, null);
});

test('an alert marks every village it covers', async () => {
  const now = new Date();
  await Alert.create({ village: 'Bidadi', villages: ['Bidadi', 'Hosahalli'], signCategory: 'FEVER', caseCount: 3, caseIds: [], windowStart: now, windowEnd: now });
  const byName = Object.fromEntries((await get('/api/villages')).body.map((v) => [v.name, v.alert]));
  assert.deepEqual([byName.Bidadi, byName.Hosahalli, byName.Magadi], [true, true, false]);
  const v = (await get('/api/villages/Hosahalli')).body;
  assert.equal(v.alerts[0].village, 'Bidadi');
  assert.equal((await get('/api/villages/Magadi')).body.alerts.length, 0);
});

test('a possible outbreak also reaches farmers with a basic phone; one failure does not stop the rest', async () => {
  await vet(PV1);
  await Farmer.create({ phone: BASIC, village: 'Bidadi', language: 'hi', channel: 'sms' });
  await Farmer.create({ phone: '919876500001', village: 'Hosahalli', language: 'hi', channel: 'sms' });
  await Farmer.create({ phone: '919876500002', village: 'Magadi', language: 'hi', channel: 'sms' });
  await readyFarmer(); // WhatsApp: Person A's Watchtower tells them
  fakes.setFakeAlert({ villages: ['Hosahalli', 'Bidadi'], caseCount: 3 });
  await raiseVillageAlert({ village: 'Hosahalli', signCategory: 'FEVER' });
  assert.deepEqual(texts('919876500001'), [hi('ALERT_NEIGHBOUR', { village: 'Hosahalli' })]);
  assert.deepEqual(texts(BASIC), [hi('ALERT_NEARBY', { village: 'Hosahalli' })]);
  assert.equal(sent('919876500002').length, 0, 'outside the alert');
  assert.equal(sent(PHONE).length, 0, 'not told twice');
});

test('call-back: a late "I\'ll call" counts, even after everyone was asked', async () => {
  await readyFarmer();
  const v1 = await vet(PV1);
  const c = await amber(from(PHONE));
  await runJob('vet-callback-timeout', { caseId: String(c._id), vetId: String(v1._id) });
  assert.equal((await Case.findById(c._id)).callback.status, 'GAVE_UP');
  fakes.outbox.length = 0;
  await from(PV1).tap(`VETCALL_YES_${c._id}`);
  assert.equal(texts(PV1).at(-1), getSentence('VETCALL_THANKS', 'hi', { phone: PHONE }), 'never "already being helped" when nobody is helping');
  assert.ok(texts(PHONE).includes(hi('VET_WILL_CALL')));
  const saved = await Case.findById(c._id);
  assert.equal(saved.callback.status, 'ACCEPTED');
  assert.ok(!saved.flags?.includes('NO_VET_RESPONSE'), 'no longer needs attention');
});

test('call-back: the first vet says yes while the second is being asked; the second is told it is taken', async () => {
  await readyFarmer();
  const v1 = await vet(PV1);
  await vet(PV2);
  const c = await amber(from(PHONE));
  await runJob('vet-callback-timeout', { caseId: String(c._id), vetId: String(v1._id) });
  await from(PV1).tap(`VETCALL_YES_${c._id}`);
  await from(PV2).tap(`VETCALL_YES_${c._id}`);
  assert.equal(String((await Case.findById(c._id)).callback.by), String(v1._id));
  assert.equal(texts(PV2).at(-1), getSentence('VETCALL_TAKEN', 'hi'));
});

test('call-back: a vet who was never asked cannot take the case or get the phone number', async () => {
  await readyFarmer();
  await vet(PV1);
  const c = await amber(from(PHONE));
  await vet(PV2);
  await from(PV2).tap(`VETCALL_YES_${c._id}`);
  assert.ok(!texts(PV2).some((t) => t?.includes(PHONE)));
  assert.equal((await Case.findById(c._id)).callback.status, 'WAITING');
});

test('an emergency finishes even when the para-vet cannot be reached: the next vet is asked', async () => {
  await readyFarmer();
  await vet(PV1);
  await vet(PV2);
  fakes.unreachable.add(PV1);
  const f = from(PHONE);
  await f.photo();
  await f.tap('ANIMAL_cattle', 'list');
  fakes.outbox.length = 0;
  await f.tap('SIGN_BLEEDING', 'list');
  assert.ok(texts(PHONE).includes(hi('DANGER_CALL_1962')));
  assert.ok(!texts(PHONE).includes(hi('TRY_AGAIN')), 'no error shown to the farmer');
  const c = await Case.findOne();
  assert.equal(c.outcome, 'ESCALATED');
  assert.deepEqual(sent(PV2).at(-1).ids, [`VETCALL_YES_${c._id}`, `VETCALL_NO_${c._id}`]);
});

test('an emergency finishes when no vet at all can be reached', async () => {
  await readyFarmer();
  await vet(PV1);
  fakes.unreachable.add(PV1);
  const f = from(PHONE);
  await f.photo();
  await f.tap('ANIMAL_cattle', 'list');
  await f.tap('SIGN_BLEEDING', 'list');
  const c = await Case.findOne();
  assert.deepEqual([c.outcome, c.callback.status], ['ESCALATED', 'GAVE_UP']);
  assert.ok(texts(PHONE).includes(hi('VETCALL_NONE_URGENT')));
});

test('a para-vet reporting for a farmer is not asked to call themselves; the farmer hears the warning too', async () => {
  const me = await vet(PV1, { consentToShare: true });
  await vet(PV2);
  const pv = from(PV1);
  await pv.text('FARMER 98765 43210');
  await pv.text('1'); // consent
  const c = await amber(pv);
  assert.ok(!sent(PV1).some((m) => m.ids?.[0]?.startsWith('VETCALL_')), 'not asked to call themselves');
  assert.deepEqual(sent(PV2).at(-1).ids, [`VETCALL_YES_${c._id}`, `VETCALL_NO_${c._id}`], 'another vet is');
  assert.ok(texts(BASIC).some((t) => t === hi('SEE_VET_SOON')), 'the farmer is told by SMS');
  await from(PV2).tap(`VETCALL_NO_${c._id}`);
  assert.equal((await Case.findById(c._id)).callback.status, 'GAVE_UP');
  assert.ok(!sent(PV1).some((m) => m.ids?.[0]?.startsWith('VETCALL_')), `never ${me.phone}`);
});

test('a para-vet reporting alone, or without the farmer\'s consent: nobody is asked, nothing breaks', async () => {
  await vet(PV1);
  const pv = from(PV1);
  await pv.text('FARMER 98765 43210');
  await pv.text('1');
  const c = await amber(pv);
  assert.equal(c.callback, undefined);
  await vet(PV2);
  await Farmer.updateOne({ phone: BASIC }, { $set: { consentToShare: false } });
  await pv.text('cow is bleeding');
  assert.ok(!sent(PV2).length, 'no consent: no details to anyone');
  assert.ok(texts(BASIC).includes(hi('DANGER_CALL_1962')), 'the farmer is told to call 1962');
});

test('the live chat masks phone numbers and says who is a para-vet', async () => {
  await readyFarmer();
  await vet(PV1);
  const c = await amber(from(PHONE));
  await from(PV1).tap(`VETCALL_YES_${c._id}`);
  const chats = (await get('/api/chats')).body;
  const pv = chats.find((x) => x.role === 'paravet');
  const body = JSON.stringify((await get(`/api/chats/${pv.farmerId}`)).body);
  assert.ok(body.includes('••••0021') && !body.includes(PHONE));
});

test('an emergency in a new farmer\'s very first message: help first, then sign-up', async () => {
  await from(PHONE).text('bakri ko saanp ne kaata');
  const got = sent(PHONE).filter((m) => m.kind !== 'audio');
  assert.ok(got[0].text.includes('POISONING step 1'), 'first aid first');
  assert.equal(got[1].text, hi('DANGER_CALL_1962'));
  assert.deepEqual(got[2].ids, ['LANG_hi', 'LANG_kn']);
  fakes.outbox.length = 0;
  await from('919811100099').text('namaste');
  assert.equal(sent('919811100099').length, 1, 'an ordinary first message only asks the language');
});

test('a danger word mid-questions records the first aid and urgency on the case', async () => {
  await readyFarmer();
  const f = from(PHONE);
  await f.text('gaay ko bukhar hai');
  await f.tap('ANIMAL_cattle', 'list');
  await f.text('cow is bleeding');
  const c = await Case.findOne();
  assert.deepEqual([c.outcome, c.triageLevel, c.firstAid.entryId], ['ESCALATED', 'RED', 'FAKE_BLEEDING']);
  assert.ok(await Message.exists({ phone: PHONE, text: new RegExp('1962') }));
});

test('a new farmer\'s first voice note is transcribed once and checked for danger before sign-up', async () => {
  fakes.transcribeCalls.length = 0;
  await handleIncoming({ from: PHONE, id: 'wamid.VOICE-FIRST-1', timestamp: 1764000000, type: 'audio', mediaId: 'DANGER1' });
  const got = sent(PHONE).filter((m) => m.kind !== 'audio');
  assert.ok(got[0].text.includes('BLOAT step 1'), 'first aid for what was said');
  assert.equal(got[1].text, hi('DANGER_CALL_1962'));
  assert.deepEqual(got.at(-1).ids, ['LANG_hi', 'LANG_kn'], 'then sign-up');
  assert.equal(fakes.transcribeCalls.length, 1, 'transcribed only once');
  assert.equal((await Message.findOne({ waMessageId: 'wamid.VOICE-FIRST-1' })).text, 'गाय का पेट फूल गया है', 'the log keeps what was heard');
});

test('a new farmer\'s first voice note: transcription fails -> sign-up goes on', async () => {
  await handleIncoming({ from: PHONE, id: 'wamid.VOICE-FIRST-2', timestamp: 1764000000, type: 'audio', mediaId: 'FAIL1' });
  assert.deepEqual(sent(PHONE).map((m) => m.ids).filter(Boolean).at(-1), ['LANG_hi', 'LANG_kn']);
  assert.ok(!texts(PHONE).includes(hi('DANGER_CALL_1962')));
});
