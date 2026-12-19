// B6 + B7: the whole chat, end to end, with B's fakes for A and an in-memory MongoDB.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, stopDb, clearDb, recordingScheduler, useTestSalts, testSalt, fakes } from './_setup.js';

const { handleIncoming } = await import('../../src/b/index.js');
const { Farmer, Case, Treatment, CheckIn } = await import('../../src/b/db/models.js');
const { runJob, advanceCase } = await import('../../src/b/scheduler/jobs.js');
const { getSentence, bilingual } = await import('../../src/b/safety/sentences.js');
const { MAIN_PROBLEMS } = await import('../../src/shared/constants.js');

const PHONE = '919876543210';
const PARAVET = '919800000099';
let rec;
let n = 0;

const msg = (fields) => ({ from: PHONE, id: `wamid.T${++n}`, timestamp: 1764000000, ...fields });
const tap = (buttonId, type = 'button') => handleIncoming(msg({ type, buttonId, text: buttonId }));
const text = (t) => handleIncoming(msg({ type: 'text', text: t }));
const photo = (mediaId = 'MEDIA1') => handleIncoming(msg({ type: 'image', mediaId }));
const sent = (to = PHONE) => fakes.outbox.filter((m) => m.to === to);
const sentTexts = (to = PHONE) => sent(to).map((m) => m.text).filter(Boolean);
const farmer = () => Farmer.findOne({ phone: PHONE });
const hi = (key, vars) => bilingual(key, 'hi', vars); // what the farmer reads: Hindi + the English meaning
// First aid as sent: the steps, then "This is first aid only. Contact a vet."
const aid = (sign) => [
  hi('FIRST_AID_TITLE', { title: `Fake ${sign}` }), `1. ${sign} step 1`, `2. ${sign} step 2`, `3. ${sign} step 3`, '',
  hi('FIRST_AID_SOURCE', { source: 'Fake Source, p. 1' }), hi('FIRST_AID_ONLY'),
].join('\n'); // B's fake findFirstAid entry for this problem, as the farmer sees it

async function onboard({ consent = true } = {}) {
  await text('namaste');
  await tap('LANG_hi');
  await tap('VILLAGE_Hosahalli', 'list');
  await tap(consent ? 'CONSENT_YES' : 'CONSENT_NO');
  fakes.outbox.length = 0;
}

/** Photo -> animal -> problem -> symptom questions (calm answers) -> verdict. Returns the case. */
async function photoToVerdict(animal = 'cattle', sign = 'SKIN') {
  await photo();
  await tap(`ANIMAL_${animal}`, 'list');
  // A farmer who already has an animal of this type is asked which one: here, a different one.
  if (sent().at(-1)?.ids?.includes('ANIMALPICK_NEW')) await tap('ANIMALPICK_NEW', 'list');
  await tap(`SIGN_${sign}`, 'list');
  await answerTriage();
  return Case.findOne().sort({ openedAt: -1 });
}

// Symptom questions (flows/triage.js): answer each with the calm option until they are done.
const CALM = { AGE: 'ADULT', SINCE: 'TODAY', EATING: 'YES', STANDING: 'YES', SHIVERING: 'NO', DUNG_BLOOD: 'NO', MILK_CLOTS: 'NO', LEG_WEIGHT: 'YES' };
async function answerTriage() {
  for (let i = 0; i < 7 && (await farmer()).convState === 'AWAITING_TRIAGE'; i++) {
    const q = sent().at(-1).ids[0].split('_')[1];
    const id = sent().at(-1).ids.find((x) => x === `TRI_${q}_${CALM[q]}`) ?? sent().at(-1).ids.find((x) => x.startsWith(`TRI_${q}_${CALM[q]}`));
    await tap(id);
  }
}

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  rec = recordingScheduler();
  fakes.outbox.length = 0;
  fakes.alertCalls.length = 0;
  await useTestSalts([testSalt()]);
  await Farmer.create({ phone: PARAVET, role: 'paravet', village: 'Hosahalli', language: 'hi' });
});

test('first contact: language, village, consent, then "which animal is sick?"', async () => {
  await text('hello');
  assert.deepEqual(sent().at(-1).ids, ['LANG_hi', 'LANG_kn']);
  await tap('LANG_kn');
  assert.ok(sent().at(-1).ids.includes('VILLAGE_Hosahalli'));
  await tap('VILLAGE_Hosahalli', 'list');
  assert.deepEqual(sent().at(-1).ids, ['CONSENT_YES', 'CONSENT_NO']);
  await tap('CONSENT_YES');
  assert.equal(sent().at(-1).text, bilingual('START_ASK_ANIMAL', 'kn'));
  assert.equal(sent().at(-1).ids.length, 6, 'the animal list');
  const f = await farmer();
  assert.equal(f.language, 'kn');
  assert.equal(f.village, 'Hosahalli');
  assert.equal(f.consentToShare, true);
  assert.equal(f.convState, 'AWAITING_ANIMAL');
});

test('photo -> animal -> problem -> symptom questions -> SAFE verdict -> first aid -> doses', async () => {
  await onboard();
  await photo();
  assert.equal((await farmer()).convState, 'AWAITING_ANIMAL');
  assert.equal(sent().at(-1).ids.length, 6);

  await tap('ANIMAL_cattle', 'list');
  const verdict = hi('VERDICT_SAFE', { brand: 'Fakecillin', milkDays: 3 });
  assert.ok(!sentTexts().includes(verdict), 'no verdict yet: questions first');
  assert.equal(sent().at(-1).ids.length, MAIN_PROBLEMS.length, 'ask problem list (9 rows)');
  assert.equal((await farmer()).convState, 'AWAITING_PROBLEM');
  const c = await Case.findOne();
  assert.equal(c.village, 'Hosahalli');
  assert.ok(c.consentRecordedAt, 'consent recorded on the case');
  assert.equal(await Treatment.countDocuments(), 0);

  await tap('SIGN_LOOSE_DUNG', 'list');
  assert.equal((await Case.findById(c._id)).signCategory, 'LOOSE_DUNG');
  assert.deepEqual(fakes.alertCalls.at(-1), { village: 'Hosahalli', signCategory: 'LOOSE_DUNG', force: false });
  assert.deepEqual(sent().at(-1).ids, ['TRI_AGE_YOUNG', 'TRI_AGE_ADULT', 'TRI_AGE_PREGNANT'], 'then: symptom questions, age first');
  assert.ok(!sentTexts().includes(verdict), 'still no verdict during the questions');
  await answerTriage();

  const texts = sentTexts();
  assert.ok(texts.indexOf(verdict) >= 0, 'verdict after the questions');
  assert.ok(texts.indexOf(aid('LOOSE_DUNG')) > texts.indexOf(verdict), 'then first aid');
  assert.ok(sent().some((m) => m.kind === 'audio'), 'verdict voice note sent');
  const t = await Treatment.findOne({ case: c._id });
  assert.equal(t.verdict, 'SAFE');
  assert.deepEqual([...t.saltIds], ['SALT-0001']);
  assert.ok(t.withdrawalEndsAt);
  const kinds = (await CheckIn.find({ case: c._id })).map((x) => x.kind).sort();
  assert.deepEqual(kinds, ['DAY1', 'DAY3', 'DAY7', 'WAITING_END']);
  assert.deepEqual(rec.scheduled.map((s) => s.name).sort(), ['checkin-day1', 'checkin-day3', 'checkin-day7', 'waiting-period-end']);

  assert.deepEqual(sent().at(-1).ids, ['DOSES_1', 'DOSES_2', 'DOSES_3', 'DOSES_4', 'DOSES_5', 'DOSES_UNKNOWN'], 'then: how many doses?');
  await tap('DOSES_UNKNOWN', 'list');
  assert.deepEqual(sent().at(-1).ids, ['OTHERS_SICK']);
  assert.equal((await farmer()).convState, 'IDLE');

  await tap('OTHERS_SICK');
  assert.equal(fakes.alertCalls.at(-1).force, true);
});

test('verdicts come only from the rulebook: banned, wrong animal, not vet-checked', async () => {
  await onboard();
  await useTestSalts([testSalt({ banned: true, bannedSource: 'test' })]);
  await photoToVerdict();
  assert.ok(sentTexts().includes(hi('VERDICT_BANNED', { brand: 'Fakecillin' })));

  await useTestSalts([testSalt({ allowed: { cattle: false, buffalo: true, goat: true, sheep: true, pig: true, poultry: true } })]);
  await photoToVerdict();
  assert.ok(sentTexts().includes(hi('VERDICT_WRONG_ANIMAL', { brand: 'Fakecillin' })));

  await useTestSalts([testSalt({ vetChecked: false })]);
  await photoToVerdict();
  assert.ok(sentTexts().includes(hi('VERDICT_NOT_IN_LIST', { brand: 'Fakecillin' })));
  assert.equal(await CheckIn.countDocuments({ kind: 'WAITING_END' }), 0, 'no MILK_SAFE for a non-SAFE verdict');
});

test('not in our list: a medicine card from the catalogue (what is in it, type, maker, form), then "ask a vet"', async () => {
  const { Product } = await import('../../src/b/db/models.js');
  await onboard();
  await Product.create({ productId: 'PRD-00001', brand: 'FAKECILLIN 500', manufacturer: 'Test Animal Health', form: 'bolus', strength: '500 mg', saltIds: ['SALT-0001'] });
  await useTestSalts([testSalt({ vetChecked: false, class: 'anthelmintic' })]);
  await photoToVerdict();
  const card = sentTexts().find((x) => x.startsWith(hi('MED_TITLE', { brand: 'FAKECILLIN 500' })));
  assert.ok(card, 'the card is sent');
  for (const line of [hi('MED_CONTAINS', { salts: 'Test salt' }), hi('MED_TYPE', { type: hi('CLASS_anthelmintic') }),
    hi('MED_MADE_BY', { maker: 'Test Animal Health' }), hi('MED_FORM', { form: 'bolus, 500 mg' }), hi('MED_HOW_bolus')]) assert.ok(card.includes(line), line);
  assert.doesNotMatch(card, /safe|allowed|\bdays?\b/i, 'facts only: never safe, never waiting days');
  const texts = sentTexts();
  assert.ok(texts.indexOf(card) < texts.indexOf(hi('VERDICT_NOT_IN_LIST', { brand: 'Fakecillin' })), 'card, then "ask a vet"');
  assert.ok(texts.indexOf(hi('MED_NO_CHANGE_VET')) > texts.indexOf(hi('VERDICT_NOT_IN_LIST', { brand: 'Fakecillin' })), 'then: no change in 3 days -> a vet');
  assert.equal(await CheckIn.countDocuments({ kind: 'WAITING_END' }), 0, 'still no milk record');
});

test('medicine card: an injection says who should give it; a liquid says nothing about how', async () => {
  const { Product } = await import('../../src/b/db/models.js');
  await onboard();
  await Product.create({ productId: 'PRD-00001', brand: 'FAKECILLIN 500', form: 'injection', saltIds: ['SALT-0001'] });
  await useTestSalts([testSalt({ vetChecked: false })]);
  await photoToVerdict();
  assert.ok(sentTexts().some((x) => x.includes(hi('MED_HOW_injection'))));
  await Product.updateOne({ productId: 'PRD-00001' }, { form: 'liquid' });
  const before = sentTexts().length;
  await photoToVerdict();
  const later = sentTexts().slice(before);
  assert.ok(later.some((x) => x.startsWith(hi('MED_TITLE', { brand: 'FAKECILLIN 500' }))));
  assert.ok(!later.some((x) => x.includes(hi('MED_HOW_injection')) || x.includes(hi('MED_HOW_bolus'))));
});

// ---- Medicine first: the answer comes right after the photo, before any question -------------------
const bannedSalt = () => testSalt({ banned: true, bannedSource: 'test' });

test('medicine first: banned is said right after the photo, then "is an animal sick now?"', async () => {
  await onboard();
  await useTestSalts([bannedSalt()]);
  await photo();
  const stop = hi('VERDICT_BANNED', { brand: 'Fakecillin' });
  assert.ok(sentTexts().includes(stop), 'told before any question');
  assert.ok(!sentTexts().some((x) => x.startsWith(hi('MED_TITLE', { brand: 'Fakecillin' }))), 'what a banned medicine is for is never explained');
  assert.deepEqual(sent().at(-1).ids, ['SICK_YES', 'SICK_NO']);
  assert.equal(await Case.countDocuments(), 0);

  await tap('SICK_YES');
  assert.equal(sent().at(-1).ids.length, 6, 'the animal list');
  await tap('ANIMAL_cattle', 'list');
  await tap('SIGN_FEVER', 'list');
  await answerTriage();
  assert.equal(sentTexts().filter((x) => x === stop).length, 1, 'said once, not again after the questions');
  assert.ok(sentTexts().includes(aid('FEVER')));
  assert.equal((await Treatment.findOne()).verdict, 'BANNED', 'saved with the case for the dashboard');
});

test('medicine first: an unchecked one is explained at once; "No" ends there with no case', async () => {
  await onboard();
  await useTestSalts([testSalt({ vetChecked: false })]);
  await photo();
  const card = sentTexts().find((x) => x.startsWith(hi('MED_TITLE', { brand: 'Fakecillin' })));
  assert.ok(card.includes(hi('MED_NOT_BANNED')));
  assert.ok(sentTexts().includes(hi('VERDICT_NOT_IN_LIST', { brand: 'Fakecillin' })));
  await tap('SICK_NO');
  assert.equal(sentTexts().at(-1), hi('MED_CHECK_DONE'));
  assert.equal((await farmer()).convState, 'IDLE');
  assert.equal(await Case.countDocuments(), 0);
  assert.equal(await CheckIn.countDocuments(), 0);
});

test('medicine first: a typed "no" ends it, but "nahi kha rahi" is a problem, and danger words still win', async () => {
  await onboard();
  await useTestSalts([testSalt({ vetChecked: false })]);
  await photo();
  await text('nahi');
  assert.equal((await farmer()).convState, 'IDLE');

  await photo();
  await text('gaay kuch kha nahi rahi hai');
  assert.equal(sent().at(-1).ids.length, 6, 'their words start the case: which animal?');
  await tap('ANIMAL_cattle', 'list');
  assert.equal((await Case.findOne()).signCategory, 'NOT_EATING');

  await text('naya');
  await photo();
  await text('saanp ne kaata');
  assert.equal(sentTexts().at(-1), hi('EMERGENCY_ASK_ANIMAL'));
});

test('medicine first: an answer that depends on the animal still waits for the animal', async () => {
  await onboard();
  await photo(); // the default test salt is vet-checked and allowed
  assert.equal(sent().at(-1).ids.length, 6, 'the animal list, not "is an animal sick?"');
  assert.ok(!sentTexts().some((x) => x.includes('Fakecillin')), 'nothing said about it yet');
});

test('an unreadable photo is refused, never guessed', async () => {
  await onboard();
  await photo('blurry-1');
  assert.ok(sentTexts().includes(hi('LABEL_UNREADABLE')));
  assert.equal((await farmer()).convState, 'AWAITING_PHOTO_RETRY');
  assert.equal(await Case.countDocuments(), 0);
});

test('a danger word escalates first, whatever the state: 1962 + summary to para-vet + ESCALATED', async () => {
  await onboard();
  const c = await photoToVerdict();
  fakes.outbox.length = 0;
  await text('meri gaay khadi nahi ho rahi');
  assert.equal(sentTexts()[0], aid('COLLAPSE'), 'first aid for the danger sign first');
  assert.equal(sentTexts()[1], hi('DANGER_CALL_1962'));
  assert.match(sentTexts(PARAVET)[0], /PashuRakshak case summary/);
  const closed = await Case.findById(c._id);
  assert.equal(closed.outcome, 'ESCALATED');
  assert.equal(closed.status, 'CLOSED');
  assert.equal((await farmer()).convState, 'IDLE');
});

test('without consent the para-vet gets an alert but no case details', async () => {
  await onboard({ consent: false });
  await photoToVerdict();
  await text('bleeding from the nose');
  assert.doesNotMatch(sentTexts(PARAVET)[0], /case summary/);
  assert.equal(sentTexts(PARAVET)[0], getSentence('PARAVET_URGENT_NO_CONSENT', 'hi', { village: 'Hosahalli' }));
});

test('day 3 "same": SEE_VET + case summary, outcome REFERRED (the demo moment)', async () => {
  await onboard();
  const c = await photoToVerdict('cattle', 'FEVER');

  const r = await advanceCase(c._id, 3);
  assert.equal(r.ok, true);
  assert.equal(rec.ran.at(-1).name, 'checkin-day3');
  assert.equal((await CheckIn.findOne({ case: c._id, kind: 'DAY1' })).actionTaken, 'SKIPPED_DEMO');

  fakes.outbox.length = 0;
  await runJob('checkin-day3', rec.ran.at(-1).data); // what Agenda would run now
  assert.deepEqual(sent().at(-1).ids, ['CHECKIN_BETTER', 'CHECKIN_SAME', 'CHECKIN_WORSE']);
  assert.equal((await farmer()).convState, 'AWAITING_CHECKIN');
  assert.equal(rec.scheduled.at(-1).name, 'no-reply-retry');

  fakes.outbox.length = 0;
  await tap('CHECKIN_SAME');
  assert.equal(sentTexts()[0], hi('SEE_VET'));
  assert.match(sentTexts()[1], /PashuRakshak case summary.*FEVER/);
  assert.match(sentTexts()[1], /Check-ins: DAY3:SAME/, 'the summary includes the answer that caused the referral');
  assert.match(sentTexts(PARAVET)[0], /DAY3:SAME/, 'so does the para-vet copy');
  assert.match(sentTexts(PARAVET)[0], /case summary/);
  const done = await Case.findById(c._id);
  assert.equal(done.outcome, 'REFERRED');
  assert.equal((await CheckIn.findOne({ case: c._id, kind: 'DAY3' })).answer, 'SAME');
  assert.equal((await farmer()).convState, 'IDLE');
});

test('day 1 "better" continues; day 7 "yes" closes as RECOVERED', async () => {
  await onboard();
  const c = await photoToVerdict('cattle', 'SKIN');
  const day1 = await CheckIn.findOne({ case: c._id, kind: 'DAY1' });
  await runJob('checkin-day1', { caseId: String(c._id), checkInId: String(day1._id) });
  await text('1');
  assert.equal((await CheckIn.findById(day1._id)).answer, 'BETTER');
  assert.equal((await Case.findById(c._id)).status, 'OPEN');

  const day7 = await CheckIn.findOne({ case: c._id, kind: 'DAY7' });
  await runJob('checkin-day7', { caseId: String(c._id), checkInId: String(day7._id) });
  await tap('DAY7_YES');
  const done = await Case.findById(c._id);
  assert.equal(done.outcome, 'RECOVERED');
  assert.ok(sentTexts().includes(hi('CASE_RECOVERED')));
});

test('no reply: one retry, then NO_RESPONSE and the para-vet is told; nothing more to the farmer', async () => {
  await onboard();
  const c = await photoToVerdict('cattle', 'FEVER');
  const day3 = await CheckIn.findOne({ case: c._id, kind: 'DAY3' });
  const data = { caseId: String(c._id), checkInId: String(day3._id) };
  await runJob('checkin-day3', data);
  await runJob('no-reply-retry', data);
  assert.ok(sentTexts().includes(hi('NO_REPLY_RETRY')));
  fakes.outbox.length = 0;
  await runJob('no-reply-retry', data);
  assert.equal(sent().length, 0, 'nothing more sent to the farmer');
  assert.ok(sentTexts(PARAVET)[0].startsWith(getSentence('PARAVET_NO_RESPONSE', 'hi', { phone: PHONE, village: 'Hosahalli' }).slice(0, 10)), 'the para-vet hears there was no reply');
  assert.equal((await Case.findById(c._id)).outcome, 'NO_RESPONSE');
});

test('waiting period end: MILK_SAFE and the clean-milk proof is issued', async () => {
  await onboard();
  const c = await photoToVerdict();
  assert.equal((await advanceCase(c._id, 'milk')).status, 409, 'doses not told yet: never released');
  await tap('DOSES_1', 'list'); // one dose, the one in the photo
  const r = await advanceCase(c._id, 'milk');
  assert.equal(r.ran, 'waiting-period-end');
  await runJob('waiting-period-end', rec.ran.at(-1).data);
  const t = await Treatment.findOne({ case: c._id });
  assert.ok(t.cleanMilkIssuedAt);
  assert.match(t.proofCode, /^PR-[2-9A-Z]{4}-[2-9A-Z]{4}$/, 'a readable proof code is issued');
  assert.ok(sentTexts().includes(hi('MILK_SAFE', { brand: 'Fakecillin', code: t.proofCode })), 'the farmer gets the code');
});

test('voice-first: problem, then animal, then photo joins the same case', async () => {
  await onboard();
  await handleIncoming(msg({ type: 'audio', mediaId: 'VOICE1' })); // fake transcribe: "गाय खाना नहीं खा रही"
  assert.equal((await farmer()).convState, 'AWAITING_ANIMAL');
  await tap('ANIMAL_cattle', 'list');
  const c = await Case.findOne();
  assert.equal(c.signCategory, 'NOT_EATING');
  assert.equal((await farmer()).convState, 'AWAITING_TRIAGE', 'symptom questions before the photo');
  await answerTriage();
  assert.ok(sentTexts().includes(aid('NOT_EATING')), 'first aid');
  assert.equal(sentTexts().at(-1), hi('ASK_PHOTO'));
  await photo();
  assert.equal(await Case.countDocuments(), 1, 'photo joined the voice case');
  assert.equal((await Treatment.findOne({ case: c._id })).verdict, 'SAFE');
  assert.deepEqual(sent().at(-1).ids.slice(0, 2), ['DOSES_1', 'DOSES_2'], 'then the dose plan');
});

test('after "I can\'t read this", saying the medicine name works (expiry unknown is flagged)', async () => {
  await onboard();
  await photo('blurry-2');
  assert.equal((await farmer()).convState, 'AWAITING_PHOTO_RETRY');
  await text('Fakecillin');
  assert.equal((await farmer()).convState, 'AWAITING_ANIMAL');
  assert.equal(await Case.countDocuments(), 0, 'the name did not open a problem case');
  await tap('ANIMAL_cattle', 'list');
  await tap('SIGN_SKIN', 'list');
  await answerTriage();
  const t = await Treatment.findOne();
  assert.equal(t.verdict, 'SAFE');
  assert.ok(t.reasons.includes('EXPIRY_UNKNOWN'));
  assert.ok(sentTexts().includes(hi('EXPIRY_UNKNOWN')));
});

test('a closed case keeps its outcome: a later danger word does not rewrite RECOVERED', async () => {
  await onboard();
  const c = await photoToVerdict('cattle', 'SKIN'); // chat now remembers this case id
  const day7 = await CheckIn.findOne({ case: c._id, kind: 'DAY7' });
  await runJob('checkin-day7', { caseId: String(c._id), checkInId: String(day7._id) });
  await tap('DAY7_YES');
  assert.equal((await Case.findById(c._id)).outcome, 'RECOVERED');
  await Farmer.updateOne({ phone: PHONE }, { $set: { convContext: { caseId: String(c._id) } } });
  fakes.outbox.length = 0;
  await text('cow is bleeding');
  assert.equal(sentTexts().at(-1), hi('EMERGENCY_ASK_ANIMAL'), 'the animal first');
  fakes.outbox.length = 0;
  await tap('ANIMAL_cattle', 'list');
  assert.deepEqual(sentTexts().slice(0, 2), [aid('BLEEDING'), hi('DANGER_CALL_1962')], 'first aid, then call 1962');
  assert.equal((await Case.findById(c._id)).outcome, 'RECOVERED', 'history not rewritten');
  assert.match(sentTexts(PARAVET)[0], /Animal: cattle\. Problem: BLEEDING \/ cow is bleeding/, 'the para-vet gets the new case');
  assert.equal(await Case.countDocuments({ farmer: c.farmer }), 2, 'the emergency is a new case');
});

test('a free-text "not better" on day 3 is never taken as BETTER', async () => {
  await onboard();
  const c = await photoToVerdict('cattle', 'FEVER');
  const day3 = await CheckIn.findOne({ case: c._id, kind: 'DAY3' });
  await runJob('checkin-day3', { caseId: String(c._id), checkInId: String(day3._id) });
  fakes.outbox.length = 0;
  await text('not better');
  assert.equal((await CheckIn.findById(day3._id)).answer ?? null, null, 'not recorded as an answer');
  assert.deepEqual(sent().at(-1).ids, ['CHECKIN_BETTER', 'CHECKIN_SAME', 'CHECKIN_WORSE'], 'asked again with buttons');
});

test('a shared WhatsApp location is saved and new cases are placed there on the map', async () => {
  await onboard();
  const open = await photoToVerdict();
  assert.equal(open.location, undefined, 'no location before it is shared');
  await handleIncoming(msg({ type: 'location', location: { lat: 12.7231, lng: 77.2815 } }));
  assert.equal(sentTexts().at(-1), hi('LOCATION_SAVED'));
  const f = await farmer();
  assert.equal(f.location.lat, 12.7231);
  assert.equal(f.location.source, 'whatsapp');
  assert.equal((await Case.findById(open._id)).location.lng, 77.2815, 'the open case got the location too');
  const next = await photoToVerdict('goat');
  assert.equal(next.location.lat, 12.7231, 'a new case copies the farmer location');

  await handleIncoming(msg({ type: 'location', location: { lat: 999, lng: 77 } }));
  assert.equal((await farmer()).location.lat, 12.7231, 'an invalid point is ignored');
});

test('dose reminders: only the count and interval the treater said; "Don\'t know" means none', async () => {
  await onboard();
  const c = await photoToVerdict('cattle', 'FEVER');
  await tap('DOSES_3', 'list');
  assert.deepEqual(sent().at(-1).ids, ['DOSEGAP_8', 'DOSEGAP_12', 'DOSEGAP_24', 'DOSEGAP_48', 'DOSEGAP_UNKNOWN']);
  rec.scheduled.length = 0;
  await text('3'); // number reply = option 3 = once a day
  const t = await Treatment.findOne({ case: c._id });
  assert.equal(t.dosesTotal, 3);
  assert.equal(t.dosesGiven, 1, 'the dose the photo was for');
  const doseJobs = rec.scheduled.filter((s) => s.name === 'dose-reminder');
  assert.equal(doseJobs.length, 2, 'reminders for dose 2 and dose 3');
  assert.equal(doseJobs[1].when - doseJobs[0].when, 24 * 3600 * 1000, 'one day apart, as stated');
  assert.ok(sentTexts().includes(hi('DOSE_PLAN_SAVED', { count: 2 })));
  assert.deepEqual(sent().at(-1).ids, ['OTHERS_SICK'], 'then the usual next question');

  // Don't know: nothing scheduled, never a guess.
  const c2 = await photoToVerdict('goat', 'SKIN');
  rec.scheduled.length = 0;
  await tap('DOSES_UNKNOWN', 'list');
  assert.equal(rec.scheduled.filter((s) => s.name === 'dose-reminder').length, 0);
  assert.equal((await Treatment.findOne({ case: c2._id })).dosesTotal, undefined);
});

test('two cows, two passbooks: a farmer with a cow already is asked which one', async () => {
  await onboard();
  const first = await photoToVerdict('cattle');
  await photo();
  await tap('ANIMAL_cattle', 'list');
  const pick = sent().at(-1);
  assert.equal(pick.ids.length, 2, 'the existing cow + "a different one"');
  assert.equal(pick.ids[1], 'ANIMALPICK_NEW');
  await tap(pick.ids[0], 'list'); // the same cow as before
  const same = await Case.findOne({ status: 'OPEN' }).sort({ openedAt: -1 });
  assert.equal(String(same.animal), String(first.animal), 'same animal, same passbook');

  await text('naya'); // "what is wrong?" is open for that cow: a photo now would belong to it
  await photo();
  await tap('ANIMAL_cattle', 'list');
  await tap('ANIMALPICK_NEW', 'list');
  const other = await Case.findOne({ status: 'OPEN' }).sort({ openedAt: -1 });
  assert.notEqual(String(other.animal), String(first.animal), 'a new animal gets its own passbook');
  const { Animal } = await import('../../src/b/db/models.js');
  assert.equal((await Animal.findById(other.animal)).name, `${getSentence('ANIMAL_cattle', 'hi')} 2`);
});

test('an error inside the flow becomes TRY_AGAIN, never a crash', async () => {
  await onboard();
  await useTestSalts([testSalt()]);
  await Farmer.updateOne({ phone: PHONE }, { $set: { convState: 'AWAITING_PROBLEM', convContext: { caseId: 'not-an-id' } } });
  await tap('SIGN_FEVER', 'list');
  assert.equal(sentTexts().at(-1), hi('TRY_AGAIN'));
});

// ---- Milk waiting period counts from the LAST dose (safety/milkRelease.js) ----------------------
const { milkReleaseCheck } = await import('../../src/b/safety/milkRelease.js');
const DAY = 24 * 60 * 60 * 1000;
const endJob = async (c, asOf) => {
  const ci = await CheckIn.findOne({ case: c._id, kind: 'WAITING_END' });
  return runJob('waiting-period-end', { caseId: String(c._id), checkInId: String(ci._id), asOf: new Date(asOf).toISOString() });
};
const milkSent = () => sentTexts().some((t) => t.startsWith(hi('MILK_SAFE', { brand: 'Fakecillin', code: 'X' }).split('Fakecillin')[0]));

test('milk: 5 daily doses with a 3-day wait are not released on day 3; the end moves with each dose', async () => {
  await onboard();
  const c = await photoToVerdict();
  await tap('DOSES_5', 'list');
  await tap('DOSEGAP_24', 'list');
  let t = await Treatment.findOne({ case: c._id });
  const start = t.givenAt.getTime();
  assert.equal(t.withdrawalEndsAt.getTime(), start + 3 * DAY, 'first dose + 3 days');

  fakes.outbox.length = 0;
  await endJob(c, start + 3 * DAY + 1000); // day 3: an early job, 4 doses still to come
  assert.ok(!(await Treatment.findById(t._id)).cleanMilkIssuedAt, 'not released on day 3');
  assert.ok(!milkSent(), 'no MILK_SAFE message');
  assert.ok((await milkReleaseCheck(t, new Date(start + 3 * DAY + 1000))).blockers.includes('DOSES_NOT_CONFIRMED'));

  for (const d of await CheckIn.find({ case: c._id, kind: 'DOSE' }).sort({ dueAt: 1 })) {
    const before = t.withdrawalEndsAt.getTime();
    await runJob('dose-reminder', { caseId: String(c._id), checkInId: String(d._id) });
    await tap('DOSE_GIVEN');
    t = await Treatment.findById(t._id);
    assert.ok(t.withdrawalEndsAt.getTime() >= before, 'the end never moves earlier');
    assert.equal(t.withdrawalEndsAt.getTime(), t.lastDoseAt.getTime() + 3 * DAY, 'last dose + 3 days');
  }
  assert.equal(t.dosesGiven, 5);
  const moved = rec.scheduled.filter((j) => j.name === 'waiting-period-end').at(-1);
  assert.equal(new Date(moved.when).getTime(), t.withdrawalEndsAt.getTime(), 'the job was moved to the new end');
  assert.ok(rec.cancelled.some((q) => q.name === 'waiting-period-end'), 'the old job was cancelled');

  await endJob(c, t.withdrawalEndsAt.getTime() - 1000);
  assert.ok(!(await Treatment.findById(t._id)).cleanMilkIssuedAt, 'one second early: still waiting');
  await endJob(c, t.withdrawalEndsAt.getTime() + 1000);
  assert.ok((await Treatment.findById(t._id)).cleanMilkIssuedAt, 'released after the last dose + 3 days');
  assert.ok(milkSent());
});

test('milk: never released when the number of doses is unknown', async () => {
  await onboard();
  const c = await photoToVerdict();
  await tap('DOSES_UNKNOWN', 'list');
  await endJob(c, Date.now() + 30 * DAY);
  assert.ok(!(await Treatment.findOne({ case: c._id })).cleanMilkIssuedAt);
  assert.match((await advanceCase(c._id, 'milk')).error, /DOSES_UNKNOWN/);
});

test('milk: blocked while another medicine for the same animal is waiting or has unknown milk days', async () => {
  await onboard();
  const c = await photoToVerdict();
  await tap('DOSES_1', 'list');
  const t = await Treatment.findOne({ case: c._id });
  const other = await Treatment.create({ case: c._id, verdict: 'SAFE', waitingDays: { milk: 10 }, givenAt: new Date(), lastDoseAt: new Date() });
  await endJob(c, t.withdrawalEndsAt.getTime() + 1000);
  assert.ok(!(await Treatment.findById(t._id)).cleanMilkIssuedAt, 'the other medicine still waits 10 days');
  const retry = rec.scheduled.filter((j) => j.name === 'waiting-period-end').at(-1);
  assert.equal(new Date(retry.when).getTime(), other.lastDoseAt.getTime() + 10 * DAY, 'tries again when that one ends');
  await Treatment.updateOne({ _id: other._id }, { $set: { 'waitingDays.milk': null } });
  const r = await milkReleaseCheck(t, new Date(Date.now() + 60 * DAY));
  assert.deepEqual(r.blockers, ['OTHER_MEDICINE_UNKNOWN'], 'unknown milk days on the other medicine block it');
});

// ---- No dose plan or reminders for a medicine that is not allowed ------------------------------
for (const [verdict, salt] of [
  ['BANNED', { banned: true, bannedSource: 'Test ban order' }],
  ['WRONG_ANIMAL', { allowed: { cattle: false, buffalo: true, goat: true, sheep: true, pig: true, poultry: true } }],
  ['NOT_IN_LIST', { vetChecked: false }],
]) {
  test(`${verdict}: the farmer is never asked about doses`, async () => {
    await useTestSalts([testSalt(salt)]);
    await onboard();
    const c = await photoToVerdict();
    assert.equal((await Treatment.findOne({ case: c._id })).verdict, verdict);
    assert.ok(!sent().some((m) => m.ids?.includes('DOSES_1')), 'no dose question');
    assert.ok(sent().at(-1).ids?.includes('OTHERS_SICK') || sentTexts().length, 'the usual closing question instead');
  });
}

test('dose taps, gaps, reminders and reminder jobs do nothing for BANNED / EXPIRED / WRONG_ANIMAL / NOT_IN_LIST', async () => {
  const { scheduleDoseReminders } = await import('../../src/b/scheduler/jobs.js');
  await onboard();
  const c = await photoToVerdict();
  for (const verdict of ['BANNED', 'EXPIRED', 'WRONG_ANIMAL', 'NOT_IN_LIST']) {
    await Treatment.updateMany({ case: c._id }, { $set: { verdict }, $unset: { dosesTotal: 1 } });
    await Farmer.updateOne({ phone: PHONE }, { $set: { 'convContext.caseId': String(c._id) } });
    rec.scheduled.length = 0;
    await tap('DOSES_3', 'list');
    await tap('DOSEGAP_24', 'list');
    const t = await Treatment.findOne({ case: c._id });
    assert.equal(t.dosesTotal, undefined, `${verdict}: dose count not recorded`);
    assert.equal(rec.scheduled.filter((j) => j.name === 'dose-reminder').length, 0, `${verdict}: no reminders`);
    assert.deepEqual(await scheduleDoseReminders({ ...t.toObject(), dosesTotal: 3 }, 24), [], `${verdict}: scheduler refuses`);
    const ci = await CheckIn.create({ case: c._id, kind: 'DOSE', treatment: t._id, dueAt: new Date() });
    fakes.outbox.length = 0;
    await runJob('dose-reminder', { caseId: String(c._id), checkInId: String(ci._id) });
    assert.equal(sent().length, 0, `${verdict}: an old reminder job sends nothing`);
  }
});

// ---- NOT_IN_LIST: what the pack says (A's label reader), never a verdict -------------------------
async function photoFlow(mediaId) {
  await photo(mediaId);
  await tap('ANIMAL_cattle', 'list');
  await tap('SIGN_SKIN', 'list');
  await answerTriage();
  return Case.findOne().sort({ openedAt: -1 });
}

test('NOT_IN_LIST + a readable pack: the verdict stays, then the pack\'s animals and milk wait, "Confirm with a vet"', async () => {
  await useTestSalts([testSalt({ vetChecked: false })]);
  await onboard();
  const c = await photoFlow('PACK1');
  const all = sentTexts();
  const i = all.indexOf(hi('VERDICT_NOT_IN_LIST', { brand: 'Fakecillin' }));
  assert.ok(i > -1, 'the NOT_IN_LIST message is kept');
  const pack = all.find((x) => x.startsWith(hi('PACK_SAYS_TITLE').split('\n')[0]));
  assert.ok(all.indexOf(pack) > i, 'after the verdict');
  assert.ok(pack.includes(hi('PACK_ANIMALS', { animals: `${getSentence('ANIMAL_cattle', 'hi')}, ${getSentence('ANIMAL_buffalo', 'hi')}` })));
  assert.ok(pack.includes(hi('PACK_MILK_DAYS', { milkDays: 3, printed: 'Milk: 72 hours' })));
  assert.ok(pack.trim().endsWith(hi('PACK_CONFIRM_VET')), 'ends with "Confirm with a vet"');
  assert.doesNotMatch(pack, /safe|allowed/i, 'never called safe');
  const t = await Treatment.findOne({ case: c._id });
  assert.equal(t.verdict, 'NOT_IN_LIST');
  assert.equal(t.waitingDays.milk, null, 'the pack\'s days are never stored as our waiting days');
  assert.equal(await CheckIn.countDocuments({ case: c._id, kind: 'WAITING_END' }), 0, 'no milk record can come from it');
});

test('NOT_IN_LIST + a pack whose milk days cannot be read: says so', async () => {
  await useTestSalts([testSalt({ vetChecked: false })]);
  await onboard();
  await photoFlow('PACKNODAYS1');
  const pack = sentTexts().find((x) => x.startsWith(hi('PACK_SAYS_TITLE').split('\n')[0]));
  assert.ok(pack.includes(hi('PACK_MILK_UNCLEAR', { printed: 'see leaflet' })));
});

test('a SAFE verdict never adds the pack text', async () => {
  await onboard();
  await photoFlow('PACK2');
  assert.ok(!sentTexts().some((x) => x.startsWith(hi('PACK_SAYS_TITLE').split('\n')[0])));
});
