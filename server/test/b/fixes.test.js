// Bugs found in the 11 Dec check of the main repo, plus guards so the fixes never weaken an emergency.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, stopDb, clearDb, recordingScheduler, useTestSalts, testSalt, fakes } from './_setup.js';

const { handleIncoming } = await import('../../src/b/index.js');
const { Farmer, Case } = await import('../../src/b/db/models.js');
const { getSentence, bilingual } = await import('../../src/b/safety/sentences.js');
const { deniesBlood } = await import('../../src/b/receptionist/keywords.js');

const PHONE = '919876543210';
const PARAVET = '919800000099';
let n = 0;
const msg = (fields) => ({ from: PHONE, id: `wamid.X${++n}`, timestamp: 1764000000, ...fields });
const tap = (buttonId) => handleIncoming(msg({ type: 'button', buttonId, text: buttonId }));
const text = (t) => handleIncoming(msg({ type: 'text', text: t }));
const sent = (to = PHONE) => fakes.outbox.filter((m) => m.to === to);
const sentTexts = (to = PHONE) => sent(to).map((m) => m.text).filter(Boolean);
const hi = (key, vars) => bilingual(key, 'hi', vars); // what the farmer reads: Hindi + the English meaning
const farmer = () => Farmer.findOne({ phone: PHONE }).lean();
const addParavet = () => Farmer.create({ phone: PARAVET, role: 'paravet', village: 'Hosahalli', language: 'hi' });
const addFarmer = (over = {}) => Farmer.create({ phone: PHONE, language: 'hi', village: 'Hosahalli', consentToShare: true, lastInboundAt: new Date(), ...over });

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  recordingScheduler();
  fakes.outbox.length = 0;
  fakes.unreachable.clear();
  await useTestSalts([testSalt()]);
});

// ---- "We have told your para-vet" only when true ----

test('emergency with no para-vet: call 1962, and no claim that one was told', async () => {
  await addFarmer();
  await text('my cow is bleeding');
  await tap('ANIMAL_cattle');
  assert.ok(sentTexts().includes(hi('DANGER_CALL_1962')));
  assert.ok(!sentTexts().includes(hi('PARAVET_TOLD')));
});

test('emergency with a para-vet who was really told: the farmer is told so', async () => {
  await addParavet();
  await addFarmer();
  await text('my cow is bleeding');
  await tap('ANIMAL_cattle');
  assert.ok(sent(PARAVET).length > 0);
  assert.ok(sentTexts().includes(hi('PARAVET_TOLD')));
});

test('emergency and the para-vet cannot be reached: no claim that one was told', async () => {
  await addParavet();
  await addFarmer();
  fakes.unreachable.add(PARAVET);
  await text('my cow is bleeding');
  await tap('ANIMAL_cattle');
  assert.ok(sentTexts().includes(hi('DANGER_CALL_1962')));
  assert.ok(!sentTexts().includes(hi('PARAVET_TOLD')));
});

// ---- "No blood" is an answer, not an emergency ----

async function toBloodQuestion() {
  await addFarmer();
  await text('loose dung');
  for (const id of ['ANIMAL_cattle', 'TRI_AGE_ADULT', 'TRI_SINCE_TODAY', 'TRI_EATING_YES', 'TRI_STANDING_YES']) await tap(id);
  assert.deepEqual(sent().at(-1).ids, ['TRI_DUNG_BLOOD_YES', 'TRI_DUNG_BLOOD_NO']);
}

for (const said of ['no blood', 'khoon nahi hai', 'खून नहीं है']) {
  test(`blood question answered "${said}": No, not an emergency`, async () => {
    await toBloodQuestion();
    await text(said);
    const c = await Case.findOne().lean();
    assert.equal(c.status, 'OPEN');
    assert.equal(c.triage.at(-1).answer, 'NO');
    assert.ok(!sentTexts().includes(hi('DANGER_CALL_1962')));
  });
}

for (const said of ['khoon aa raha hai', 'nahi, khoon hai', 'no blood but pet phool gaya', 'no, there is blood']) {
  test(`blood question answered "${said}": still an emergency`, async () => {
    await toBloodQuestion();
    await text(said);
    assert.ok(sentTexts().includes(hi('DANGER_CALL_1962')));
  });
}

test('"no blood" outside that question is still treated as danger', async () => {
  await addFarmer();
  await text('no blood');
  await tap('ANIMAL_cattle');
  assert.ok(sentTexts().includes(hi('DANGER_CALL_1962')));
  assert.equal(deniesBlood('no blood but swollen'), false);
});

// ---- A button tapped twice ----

test('the animal tapped twice quickly opens one case', async () => {
  await addFarmer();
  await text('fever');
  await Promise.all([tap('ANIMAL_cattle'), tap('ANIMAL_cattle')]);
  assert.equal(await Case.countDocuments(), 1);
});

test('one farmer waiting never holds up another', async () => {
  await addFarmer();
  await Promise.all([text('fever'), handleIncoming({ ...msg({ type: 'text', text: 'hi' }), from: '919876500000' })]);
  assert.ok(sent('919876500000').length > 0);
});

// ---- Sign-up skipped ----

test('sign-up skipped: asked again, then the message kept is answered', async () => {
  await text('hello');
  fakes.outbox.length = 0;
  await text('fever');
  assert.deepEqual(sent().at(-1).ids, ['LANG_hi', 'LANG_kn']);
  await tap('LANG_hi');
  await tap('VILLAGE_Hosahalli');
  await tap('CONSENT_YES');
  assert.ok(sent().at(-1).ids.includes('ANIMAL_cattle'), 'goes on with the fever');
  assert.equal((await farmer()).convState, 'AWAITING_ANIMAL');
  await tap('ANIMAL_cattle');
  assert.equal((await Case.findOne().lean()).signCategory, 'FEVER');
});

test('sign-up skipped with a photo: the photo is kept too', async () => {
  await addFarmer({ consentToShare: undefined });
  await handleIncoming(msg({ type: 'image', mediaId: 'KEEP1' }));
  assert.deepEqual(sent().at(-1).ids, ['CONSENT_YES', 'CONSENT_NO']);
  await tap('CONSENT_NO');
  assert.equal((await farmer()).convContext.pending.label.brand, 'Fakecillin');
});

test('sign-up ignored twice: the farmer is helped anyway', async () => {
  await text('hello');
  await text('fever');
  await text('fever');
  assert.equal((await farmer()).convState, 'AWAITING_ANIMAL');
});

test('sign-up ignored: the first message is not forgotten', async () => {
  await text('hello');
  await text('my goat has fever');
  await text('please help');
  await tap('ANIMAL_goat');
  assert.equal((await Case.findOne().lean()).signCategory, 'FEVER');
});

test('sign-up ignored after a photo: the photo is used, with the new words', async () => {
  await addFarmer({ consentToShare: undefined });
  await handleIncoming(msg({ type: 'image', mediaId: 'KEEP2' }));
  await text('fever');
  const { pending } = (await farmer()).convContext;
  assert.equal(pending.label.brand, 'Fakecillin');
  assert.equal(pending.caption, 'fever');
});

test('sign-up ignored, words then a photo: both are used', async () => {
  await addFarmer({ consentToShare: undefined });
  await text('fever');
  await handleIncoming(msg({ type: 'image', mediaId: 'KEEP3' }));
  const { pending } = (await farmer()).convContext;
  assert.equal(pending.label.brand, 'Fakecillin');
  assert.equal(pending.caption, 'fever');
});

test('sign-up ignored: an old photo is never mixed into a new problem', async () => {
  await addFarmer({ consentToShare: undefined });
  await handleIncoming(msg({ type: 'image', mediaId: 'OLD1' }));
  await Farmer.updateOne({ phone: PHONE }, { $set: { 'convContext.held.at': Date.now() - 16 * 60 * 1000 } });
  await text('fever');
  const ctx = (await farmer()).convContext;
  assert.equal(ctx.pending, undefined);
  assert.equal(ctx.voice.problemText, 'fever');
});

test('an emergency is never held up by the sign-up reminder', async () => {
  await text('hello');
  await text('my cow is bleeding');
  await tap('ANIMAL_cattle');
  assert.ok(sentTexts().includes(hi('DANGER_CALL_1962')));
});

// ---- Emergencies: nothing may hold up "call 1962" ----

test('emergency: every text goes out before any voice note', async () => {
  await addParavet();
  await addFarmer();
  await text('my cow is bleeding');
  fakes.outbox.length = 0; // the animal question (and its voice note) came before the emergency
  await tap('ANIMAL_cattle');
  const kinds = sent().map((m) => m.kind);
  const firstAudio = kinds.indexOf('audio');
  assert.ok(firstAudio > 0);
  assert.ok(kinds.slice(firstAudio).every((k) => k === 'audio'), kinds.join(','));
});

test('emergency: the farmer\'s phone fails, the para-vet is still told and the case closed', async () => {
  await addParavet();
  await addFarmer();
  await text('fever');
  await tap('ANIMAL_cattle');
  fakes.unreachable.add(PHONE);
  await text('bleeding');
  assert.ok(sent(PARAVET).length > 0);
  assert.equal((await Case.findOne().lean()).outcome, 'ESCALATED');
});
