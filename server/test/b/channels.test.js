// Farmers without a smartphone, and proof checks from any phone.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startDb, stopDb, clearDb, recordingScheduler, useTestSalts, testSalt, fakes } from './_setup.js';

const { handleIncoming } = await import('../../src/b/index.js');
const { Farmer, Case, Treatment, CheckIn } = await import('../../src/b/db/models.js');
const { runJob } = await import('../../src/b/scheduler/jobs.js');
const { getSentence, bilingual } = await import('../../src/b/safety/sentences.js');
const { useBasicPhoneTransport } = await import('../../src/b/receptionist/messages.js');
const { normalizePhone, normalizeProofCode, makeProofCode } = await import('../../src/b/db/helpers.js');
const { parseAssistedCommand } = await import('../../src/b/receptionist/flows/assisted.js');

const PARAVET = '919800000099';
const BASIC = '919876543210'; // the farmer's basic phone (typed by the para-vet as 98765 43210)
const DAIRY = '919700000001';
let n = 0;
const from = (phone) => ({
  text: (t) => handleIncoming({ from: phone, id: `wamid.C${++n}`, timestamp: 1764000000, type: 'text', text: t }),
  tap: (id, type = 'button') => handleIncoming({ from: phone, id: `wamid.C${++n}`, timestamp: 1764000000, type, buttonId: id, text: id }),
  photo: () => handleIncoming({ from: phone, id: `wamid.C${++n}`, timestamp: 1764000000, type: 'image', mediaId: 'M1' }),
});
const sent = (to, kind) => fakes.outbox.filter((m) => m.to === to && (!kind || m.kind === kind));
const hi = (k, v) => bilingual(k, 'hi', v); // what the farmer reads: Hindi + the English meaning
// After the animal: problem 6 = skin, then the symptom questions by number (1 = today, yes eating,
// yes standing). The verdict comes after these (flows/triage.js).
async function problemAndQuestions(f) {
  await f.text('4'); // skin problem (row 4 of the problem list)
  await f.text('2'); // age: adult
  await f.text('1');
  await f.text('1');
  await f.text('1');
}
let rec;

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  rec = recordingScheduler();
  useBasicPhoneTransport(); // the fakes' sendSms / placeCall
  fakes.outbox.length = 0;
  await useTestSalts([testSalt()]);
  await Farmer.create({ phone: PARAVET, role: 'paravet', village: 'Hosahalli', language: 'hi', lastInboundAt: new Date(), consentToShare: true });
});

test('helpers: phone numbers, proof codes and para-vet commands', () => {
  assert.equal(normalizePhone('98765 43210'), '919876543210');
  assert.equal(normalizePhone('+91 98765-43210'), '919876543210');
  assert.equal(normalizePhone('12345'), null);
  const code = makeProofCode();
  assert.match(code, /^PR-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.equal(normalizeProofCode(code.toLowerCase().replace(/-/g, ' ')), code, 'typed loosely, still found');
  assert.equal(normalizeProofCode('PR-0000-1111'), null, 'look-alike characters are not valid');
  assert.deepEqual(parseAssistedCommand('farmer 98765 43210 call'), { cmd: 'FARMER', phone: '98765 43210', mode: 'call' });
  assert.deepEqual(parseAssistedCommand('FOR 3210 2'), { cmd: 'FOR', digits: '3210', reply: '2' });
  assert.equal(parseAssistedCommand('my cow is sick'), null);
});

test('every question works with a number reply, no buttons needed', async () => {
  const f = from('919811122233');
  await f.text('hello');
  await f.text('1'); // language: 1 = हिन्दी
  await f.text('1'); // village: 1 = Hosahalli
  await f.text('1'); // consent: 1 = yes
  const me = await Farmer.findOne({ phone: '919811122233' });
  assert.equal(me.language, 'hi');
  assert.equal(me.village, 'Hosahalli');
  assert.equal(me.consentToShare, true);
  await f.photo();
  await f.text('1'); // animal: 1 = cattle
  const c = await Case.findOne({ farmer: me._id });
  assert.ok(c, 'case opened from a number reply');
  await f.text('2'); // problem: 2 = FEVER
  assert.equal((await Case.findById(c._id)).signCategory, 'FEVER');
});

test('assisted mode over SMS: the para-vet reports, the case is the farmer\'s, follow-ups reach the basic phone', async () => {
  const pv = from(PARAVET);
  await pv.text('FARMER 98765 43210');
  assert.deepEqual(sent(PARAVET, 'buttons').at(-1).ids, ['PROXY_CONSENT_YES', 'PROXY_CONSENT_NO']);
  await pv.text('1'); // farmer agreed
  assert.equal(sent(PARAVET).at(-1).text, hi('PROXY_READY', { phone: '3210' }));
  await pv.photo();
  await pv.text('1'); // cattle
  await problemAndQuestions(pv);

  const farmer = await Farmer.findOne({ phone: BASIC });
  assert.equal(farmer.channel, 'sms');
  assert.equal(farmer.village, 'Hosahalli', 'village taken from the para-vet');
  assert.equal(farmer.consentToShare, true, 'consent recorded on the farmer');
  const c = await Case.findOne({ farmer: farmer._id });
  assert.ok(c, 'the case is in the FARMER\'s passbook');
  assert.equal(String(c.reportedBy), String((await Farmer.findOne({ phone: PARAVET }))._id));
  const verdict = hi('VERDICT_SAFE', { brand: 'Fakecillin', milkDays: 3 });
  assert.ok(sent(PARAVET, 'text').some((m) => m.text === verdict), 'para-vet sees the verdict');
  assert.ok(sent(BASIC, 'sms').some((m) => m.text === verdict), 'farmer gets the verdict by SMS');
  assert.equal(sent(BASIC, 'buttons').length + sent(BASIC, 'list').length, 0, 'never buttons to a basic phone');

  // Day 3 goes to the farmer's basic phone as a numbered SMS; the farmer replies "2" by SMS.
  const day3 = await CheckIn.findOne({ case: c._id, kind: 'DAY3' });
  await runJob('checkin-day3', { caseId: String(c._id), checkInId: String(day3._id) });
  const q = sent(BASIC, 'sms').at(-1).text;
  assert.match(q, /1 - .*\n2 - .*\n3 - /, 'options are numbered');
  assert.doesNotMatch(q, /\d - \d/, 'no doubled numbers like "1 - 1 Better"');
  await from(BASIC).text('2');
  assert.equal((await CheckIn.findById(day3._id)).answer, 'SAME');
  assert.equal((await Case.findById(c._id)).outcome, 'REFERRED');
  assert.ok(sent(BASIC, 'sms').some((m) => m.text === hi('SEE_VET')), 'referral reaches the basic phone');
});

test('a para-vet registered in advance (never messaged before) is not asked the farmer sign-up questions', async () => {
  await Farmer.create({ phone: '919800000088', role: 'paravet', village: 'Bidadi', language: 'hi' }); // no lastInboundAt
  const pv = from('919800000088');
  await pv.text('FARMER 98765 43210');
  assert.deepEqual(sent('919800000088', 'buttons').at(-1).ids, ['PROXY_CONSENT_YES', 'PROXY_CONSENT_NO'], 'straight to the consent question');
  assert.equal((await Farmer.findOne({ phone: BASIC })).village, 'Bidadi');
});

test('no SMS provider yet: follow-ups are relayed through the para-vet, who answers with FOR', async () => {
  useBasicPhoneTransport({ sendSms: null, placeCall: null });
  const pv = from(PARAVET);
  await pv.text('FARMER 98765 43210');
  await pv.text('1');
  await pv.photo();
  await pv.text('1');
  const farmer = await Farmer.findOne({ phone: BASIC });
  const c = await Case.findOne({ farmer: farmer._id });
  const day3 = await CheckIn.findOne({ case: c._id, kind: 'DAY3' });
  fakes.outbox.length = 0;
  await runJob('checkin-day3', { caseId: String(c._id), checkInId: String(day3._id) });
  const relay = sent(PARAVET, 'text').at(-1).text;
  assert.match(relay, /\*\*\*\*3210/, 'relayed for the farmer (last 4 digits)');
  assert.match(relay, /FOR 3210/);
  await pv.text('FOR 3210 2');
  assert.equal((await Case.findById(c._id)).outcome, 'REFERRED', 'the para-vet answered for the farmer');
  await pv.text('FOR 9999 2');
  assert.equal(sent(PARAVET).at(-1).text, hi('PROXY_NOT_FOUND', { digits: '9999' }), 'unknown farmer: refused, never guessed');
});

test('each SMS says which sentence it is (for its DLT template); a failed SMS falls back to the para-vet relay', async () => {
  const pv = from(PARAVET);
  await pv.text('FARMER 98765 43210');
  await pv.text('1');
  await pv.photo();
  await pv.text('1');
  await problemAndQuestions(pv);
  const verdictSms = sent(BASIC, 'sms').find((m) => m.key?.startsWith('VERDICT_'));
  assert.ok(verdictSms, 'the verdict SMS carries its sentence key');
  assert.equal(verdictSms.vars.brand, 'Fakecillin');

  const c = await Case.findOne({ farmer: (await Farmer.findOne({ phone: BASIC }))._id });
  const day3 = await CheckIn.findOne({ case: c._id, kind: 'DAY3' });
  await runJob('checkin-day3', { caseId: String(c._id), checkInId: String(day3._id) });
  assert.equal(sent(BASIC, 'sms').at(-1).key, 'CHECKIN_DAY3:Q', 'a numbered question uses the ":Q" template');

  // The provider refuses (e.g. no DLT template yet): the farmer still gets it, through the para-vet.
  const { SmsNotSentError } = await import('../../src/a/sms/sendSms.js');
  useBasicPhoneTransport({ sendSms: async () => { throw new SmsNotSentError('No DLT template'); }, placeCall: null });
  fakes.outbox.length = 0;
  await runJob('no-reply-retry', { caseId: String(c._id), checkInId: String(day3._id) });
  assert.match(sent(PARAVET, 'text').at(-1).text, /\*\*\*\*3210/, 'relayed instead');
});

test('voice-call farmer: the verdict is a phone call (spoken), plus the text', async () => {
  const pv = from(PARAVET);
  await pv.text('FARMER 98765 43210 CALL');
  await pv.text('1');
  await pv.photo();
  await pv.text('1');
  await problemAndQuestions(pv);
  assert.equal((await Farmer.findOne({ phone: BASIC })).channel, 'ivr');
  assert.ok(sent(BASIC, 'call').length >= 1, 'a call was placed');
});

test('a farmer already on WhatsApp keeps WhatsApp when a para-vet helps them', async () => {
  await Farmer.create({ phone: BASIC, village: 'Hosahalli', lastInboundAt: new Date(), channel: 'whatsapp' });
  await from(PARAVET).text('FARMER 98765 43210');
  assert.equal((await Farmer.findOne({ phone: BASIC })).channel, 'whatsapp');
});

test('VERIFY from any phone: no sign-up, no farmer record, the right answer', async () => {
  const farmer = await Farmer.create({ phone: '919811100009', village: 'Hosahalli', lastInboundAt: new Date() });
  const { createCase, addTreatment } = await import('../../src/b/db/helpers.js');
  const { case: c } = await createCase({ farmer, animalType: 'cattle' });
  await Treatment.create({ case: c._id, verdict: 'SAFE', label: { brand: 'Fakecillin' }, waitingDays: { milk: 3 },
    givenAt: new Date('2026-11-25'), lastDoseAt: new Date('2026-11-25'), dosesTotal: 1, dosesGiven: 1,
    withdrawalEndsAt: new Date('2026-11-28'), cleanMilkIssuedAt: new Date('2026-11-28'), proofCode: 'PR-7K3M-Q9TX' });
  const { case: c2 } = await createCase({ farmer, animalType: 'buffalo' }); // another animal, still waiting
  await addTreatment(c2._id, { verdict: 'SAFE', waitingDays: { milk: 5 } });
  await Treatment.updateOne({ case: c2._id }, { $set: { proofCode: 'PR-AAAA-BBBB' } });

  const dairy = from(DAIRY);
  await dairy.text('verify pr 7k3m q9tx');
  assert.match(sent(DAIRY).at(-1).text, /PR-7K3M-Q9TX/);
  assert.match(sent(DAIRY).at(-1).text, /Hosahalli/);
  assert.doesNotMatch(sent(DAIRY).at(-1).text, /919811100009/, 'never the farmer\'s phone');
  await dairy.text('VERIFY PR-AAAA-BBBB');
  assert.ok(sent(DAIRY).at(-1).text.endsWith(getSentence('VERIFY_WAITING', 'hi').split('}').pop()), 'still waiting: do not accept the milk yet');
  await dairy.text('VERIFY PR-2222-3333');
  assert.equal(sent(DAIRY).at(-1).text, getSentence('VERIFY_NOT_FOUND', 'hi', { code: 'PR-2222-3333' }));
  assert.equal(await Farmer.countDocuments({ phone: DAIRY }), 0, 'the dairy was not signed up as a farmer');
});
