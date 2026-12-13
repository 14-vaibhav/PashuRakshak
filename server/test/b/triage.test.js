// Symptom questions (hybrid vet tree), first aid and danger escalation, end to end with B's fakes for A.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startDb, stopDb, clearDb, recordingScheduler, useTestSalts, testSalt, fakes, voiceQuestions } from './_setup.js';

const { handleIncoming } = await import('../../src/b/index.js');
const { Farmer, Case } = await import('../../src/b/db/models.js');
const { getSentence, bilingual } = await import('../../src/b/safety/sentences.js');
const { triageLevel, questionsFor, QUESTIONS, allButtonKeys } = await import('../../src/b/receptionist/flows/triage.js');
const { triageAnswerFromText } = await import('../../src/b/receptionist/keywords.js');
const { SIGN_CATEGORIES, MAIN_PROBLEMS, LIMITS } = await import('../../src/shared/constants.js');
const { config } = await import('../../src/shared/config.js');

const PHONE = '919876543211';
const PARAVET = '919800000098';
let n = 0;
const msg = (fields) => ({ from: PHONE, id: `wamid.TR${++n}`, timestamp: 1764000000, ...fields });
const tap = (buttonId, type = 'button') => handleIncoming(msg({ type, buttonId, text: buttonId }));
const text = (t) => handleIncoming(msg({ type: 'text', text: t }));
const photo = (caption) => handleIncoming(msg({ type: 'image', mediaId: 'MEDIA1', text: caption }));
const sent = (to = PHONE) => fakes.outbox.filter((m) => m.to === to);
const sentTexts = (to = PHONE) => sent(to).map((m) => m.text).filter(Boolean);
const lastIds = () => sent().at(-1)?.ids ?? [];
const farmer = () => Farmer.findOne({ phone: PHONE });
const hi = (key, vars) => bilingual(key, 'hi', vars); // what the farmer reads: Hindi + the English meaning
// First aid as sent: the steps, then "This is first aid only. Contact a vet."
const aid = (sign) => [
  hi('FIRST_AID_TITLE', { title: `Fake ${sign}` }), `1. ${sign} step 1`, `2. ${sign} step 2`, `3. ${sign} step 3`, '',
  hi('FIRST_AID_SOURCE', { source: 'Fake Source, p. 1' }), hi('FIRST_AID_ONLY'),
].join('\n'); // B's fake findFirstAid entry for this problem, as the farmer sees it
const VERDICT = hi('VERDICT_SAFE', { brand: 'Fakecillin', milkDays: 3 });
/** The given lines were all sent, in this order. */
function inOrder(...lines) {
  const texts = sentTexts();
  const at = lines.map((l) => texts.indexOf(l));
  at.forEach((i, k) => assert.ok(i >= 0, `not sent: ${lines[k]}`));
  for (let k = 1; k < at.length; k++) assert.ok(at[k] > at[k - 1], `out of order: "${lines[k - 1]}" should come before "${lines[k]}"`);
}

async function onboard() {
  await text('namaste');
  await tap('LANG_hi');
  await tap('VILLAGE_Hosahalli', 'list');
  await tap('CONSENT_YES');
}
/** The age question comes first for an animal whose age is not known: answer "Adult". */
async function answerAge() {
  if (lastIds()[0]?.startsWith('TRI_AGE_')) await tap('TRI_AGE_ADULT');
}
async function toProblem(sign, animal = 'cattle') {
  await photo();
  await tap(`ANIMAL_${animal}`, 'list');
  fakes.outbox.length = 0;
  await tap(`SIGN_${sign}`, 'list');
  await answerAge();
  return Case.findOne().sort({ openedAt: -1 });
}

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  recordingScheduler();
  fakes.outbox.length = 0;
  fakes.interpretCalls.length = 0;
  fakes.firstAidCalls.length = 0;
  await useTestSalts([testSalt()]);
  await Farmer.create({ phone: PARAVET, role: 'paravet', village: 'Hosahalli', language: 'hi' });
  await onboard();
});

test('the tree: 3 questions for every problem, 1 extra for fever, loose dung, udder, lameness', () => {
  assert.deepEqual(questionsFor('SKIN'), ['SINCE', 'EATING', 'STANDING']);
  assert.deepEqual(questionsFor('FEVER'), ['SINCE', 'EATING', 'STANDING', 'SHIVERING']);
  assert.deepEqual(questionsFor('LAMENESS').at(-1), 'LEG_WEIGHT');
  for (const q of Object.values(QUESTIONS)) assert.ok(Object.keys(q.answers).length <= LIMITS.buttonsMax);
});

test('vet rules: RED, AMBER, GREEN', () => {
  assert.equal(triageLevel({ SINCE: 'TODAY', EATING: 'YES', STANDING: 'YES' }), 'GREEN');
  assert.equal(triageLevel({ SINCE: 'TODAY', EATING: 'NO' }), 'AMBER', 'not eating today only');
  assert.equal(triageLevel({ SINCE: 'FEW_DAYS', EATING: 'NO' }), 'RED', 'not eating for more than a day');
  assert.equal(triageLevel({ STANDING: 'NO' }), 'RED');
  assert.equal(triageLevel({ STANDING: 'DIFFICULT' }), 'AMBER');
  assert.equal(triageLevel({ SINCE: 'LONG' }), 'AMBER');
  assert.equal(triageLevel({ DUNG_BLOOD: 'YES' }), 'RED');
  assert.equal(triageLevel({ LEG_WEIGHT: 'NO' }), 'RED');
  assert.equal(triageLevel({ SHIVERING: 'YES' }), 'AMBER');
  assert.equal(triageLevel({ MILK_CLOTS: 'YES' }), 'AMBER');
  assert.equal(triageLevel({ EATING: 'UNKNOWN', STANDING: 'UNKNOWN' }), 'GREEN');
});

test('GREEN: questions one at a time, answers saved, then verdict, first aid, doses', async () => {
  const c = await toProblem('FEVER');
  await answerAge();
  assert.deepEqual(lastIds(), ['TRI_SINCE_TODAY', 'TRI_SINCE_FEW_DAYS', 'TRI_SINCE_LONG']);
  assert.equal(sent().at(-1).text, hi('TRIAGE_SINCE'));
  assert.ok(!sentTexts().includes(VERDICT), 'no verdict before the questions');
  await tap('TRI_SINCE_TODAY');
  assert.deepEqual(lastIds(), ['TRI_EATING_YES', 'TRI_EATING_LITTLE', 'TRI_EATING_NO']);
  await tap('TRI_EATING_YES');
  assert.deepEqual(lastIds(), ['TRI_STANDING_YES', 'TRI_STANDING_DIFFICULT', 'TRI_STANDING_NO']);
  await tap('TRI_STANDING_YES');
  assert.deepEqual(lastIds(), ['TRI_SHIVERING_YES', 'TRI_SHIVERING_NO']);
  fakes.outbox.length = 0;
  await tap('TRI_SHIVERING_NO');

  assert.equal(sentTexts()[0], VERDICT, 'the medicine verdict comes after the questions');
  inOrder(VERDICT, aid('FEVER'));
  assert.ok(sent().some((m) => m.kind === 'audio'), 'spoken too');
  assert.ok(!sentTexts().includes(hi('SEE_VET_SOON')));
  assert.equal(lastIds()[0], 'DOSES_1', 'then the dose plan');
  const saved = await Case.findById(c._id).lean();
  assert.equal(saved.triageLevel, 'GREEN');
  assert.deepEqual(saved.triage.map((t) => `${t.question}:${t.answer}`), ['AGE:ADULT', 'SINCE:TODAY', 'EATING:YES', 'STANDING:YES', 'SHIVERING:NO']);
  assert.equal(saved.status, 'OPEN');
  assert.equal((await farmer()).convState, 'IDLE');
});

test('AMBER: verdict, first aid, see a vet within a day; the para-vet gets the summary', async () => {
  const c = await toProblem('SKIN');
  await tap('TRI_SINCE_LONG');
  await tap('TRI_EATING_LITTLE');
  fakes.outbox.length = 0;
  await tap('TRI_STANDING_YES');
  inOrder(VERDICT, aid('SKIN'), hi('SEE_VET_SOON'));
  assert.match(sentTexts(PARAVET).at(-2), /case summary/);
  assert.ok(sent(PARAVET).at(-1).ids[0].startsWith('VETCALL_YES_'), 'then: can you call?');
  assert.equal((await Case.findById(c._id)).triageLevel, 'AMBER');
  assert.equal((await Case.findById(c._id)).status, 'OPEN', 'not closed: check-ins continue');
});

test('RED mid-way: not eating for 2-3 days stops the questions: first aid, verdict, then 1962', async () => {
  const c = await toProblem('NOT_EATING');
  await tap('TRI_SINCE_FEW_DAYS');
  fakes.outbox.length = 0;
  await tap('TRI_EATING_NO');
  assert.equal(sentTexts()[0], aid('NOT_EATING'), 'first aid first');
  inOrder(aid('NOT_EATING'), VERDICT, hi('DANGER_CALL_1962'));
  assert.ok(!sent().some((m) => m.ids?.[0]?.startsWith('TRI_')), 'no more questions');
  assert.match(sentTexts(PARAVET).at(-2), /case summary/);
  assert.ok(sent(PARAVET).at(-1).ids[0].startsWith('VETCALL_YES_'), 'then: can you call?');
  const saved = await Case.findById(c._id);
  assert.equal(saved.outcome, 'ESCALATED');
  assert.equal(saved.triageLevel, 'RED');
  assert.equal((await farmer()).convState, 'IDLE');
});

test('RED by the extra question: lameness with no weight on the leg', async () => {
  await toProblem('LAMENESS');
  await tap('TRI_SINCE_TODAY');
  await tap('TRI_EATING_YES');
  await tap('TRI_STANDING_DIFFICULT');
  fakes.outbox.length = 0;
  await tap('TRI_LEG_WEIGHT_NO');
  inOrder(aid('LAMENESS'), VERDICT, hi('DANGER_CALL_1962'));
});

test('a danger problem (bleeding): no questions; first aid, verdict, then 1962', async () => {
  const c = await toProblem('BLEEDING');
  inOrder(aid('BLEEDING'), VERDICT, hi('DANGER_CALL_1962'));
  assert.ok(!sent().some((m) => m.ids?.[0]?.startsWith('TRI_')));
  assert.equal((await Case.findById(c._id)).triageLevel, 'RED');
});

test('answers in words: keywords first, AI only when keywords fail, unclear twice = UNKNOWN', async () => {
  const c = await toProblem('SKIN');
  await text('aaj subah se');
  assert.equal(lastIds()[0], 'TRI_EATING_YES', 'Hinglish "today" understood');
  await text('थोड़ा थोड़ा खा रही है');
  assert.equal(lastIds()[0], 'TRI_STANDING_YES', 'Hindi "a little" understood');
  assert.equal(fakes.interpretCalls.length, 0, 'no AI call while keywords work');

  await text('fakeword'); // keywords fail -> A's interpretReply (fake picks the first option)
  assert.equal(fakes.interpretCalls.length, 1);
  assert.deepEqual(fakes.interpretCalls[0].ids, ['YES', 'DIFFICULT', 'NO']);
  const saved = await Case.findById(c._id).lean();
  assert.deepEqual(saved.triage.map((t) => `${t.question}:${t.answer}`), ['AGE:ADULT', 'SINCE:TODAY', 'EATING:LITTLE', 'STANDING:YES']);
});

test('unclear words: asked again once, then skipped as UNKNOWN (never guessed); a number works', async () => {
  const c = await toProblem('SKIN');
  await text('hmm');
  assert.equal(lastIds()[0], 'TRI_SINCE_TODAY', 'asked again');
  await text('hmm hmm');
  assert.equal(lastIds()[0], 'TRI_EATING_YES', 'skipped after the second unclear reply');
  await text('3'); // option 3 of the eating question = No
  const saved = await Case.findById(c._id).lean();
  assert.deepEqual(saved.triage.map((t) => `${t.question}:${t.answer}`), ['AGE:ADULT', 'SINCE:UNKNOWN', 'EATING:NO']);
});

test('a danger word during the questions stops them: first aid, verdict, then 1962', async () => {
  const c = await toProblem('SKIN');
  fakes.outbox.length = 0;
  await text('ab khada nahi ho raha');
  inOrder(aid('COLLAPSE'), VERDICT, hi('DANGER_CALL_1962')); // first aid for what was said, not the old problem
  assert.equal((await Case.findById(c._id)).outcome, 'ESCALATED');
  assert.equal((await farmer()).convState, 'IDLE');
});

test('a photo caption that names the problem skips "what is wrong?" and starts the questions', async () => {
  await photo('isko bukhar hai');
  await tap('ANIMAL_cattle', 'list');
  const c = await Case.findOne();
  assert.equal(c.signCategory, 'FEVER');
  assert.equal(c.problemText, 'isko bukhar hai');
  await answerAge();
  assert.deepEqual(lastIds(), ['TRI_SINCE_TODAY', 'TRI_SINCE_FEW_DAYS', 'TRI_SINCE_LONG']);
  assert.deepEqual(fakes.alertCalls.at(-1), { village: 'Hosahalli', signCategory: 'FEVER', force: false });
});

test('a danger word in a photo caption escalates', async () => {
  fakes.outbox.length = 0;
  await photo('khoon aa raha hai');
  assert.equal(sentTexts().at(-1), hi('EMERGENCY_ASK_ANIMAL'), 'the animal first');
  fakes.outbox.length = 0;
  await tap('ANIMAL_cattle', 'list');
  assert.deepEqual(sentTexts().slice(0, 2), [aid('BLEEDING'), hi('DANGER_CALL_1962')]);
});

test('a check-in a day later takes over unanswered questions', async () => {
  const { runJob } = await import('../../src/b/scheduler/jobs.js');
  const { CheckIn } = await import('../../src/b/db/models.js');
  const c = await toProblem('SKIN');
  assert.equal((await farmer()).convState, 'AWAITING_TRIAGE');
  const day1 = await CheckIn.findOne({ case: c._id, kind: 'DAY1' });
  await runJob('checkin-day1', { caseId: String(c._id), checkInId: String(day1._id) });
  assert.equal((await farmer()).convState, 'AWAITING_CHECKIN');
  await text('better');
  assert.equal((await CheckIn.findById(day1._id)).answer, 'BETTER');
});

test('sentences: first aid for every problem, every question and button exists, no medicine names', () => {
  const lines = [];
  for (const lang of ['hi', 'kn']) {
    for (const s of SIGN_CATEGORIES) lines.push(getSentence(`GUIDE_${s}`, lang));
    for (const q of Object.values(QUESTIONS)) lines.push(getSentence(q.key, lang));
    for (const k of allButtonKeys()) assert.ok(getSentence(k, lang).length <= LIMITS.buttonTitleMax, k);
    lines.push(getSentence('SEE_VET_SOON', lang), getSentence('ALERT_NEARBY', lang, { village: 'X' }));
  }
  const salts = JSON.parse(fs.readFileSync(path.join(config.paths.data, 'salts.json'), 'utf8'));
  const names = salts.flatMap((s) => [s.name, ...(s.aliases ?? [])]).filter((x) => x && x.length > 3).map((x) => x.toLowerCase());
  for (const line of lines) {
    for (const name of names) assert.ok(!line.toLowerCase().includes(name), `"${name}" in: ${line}`);
    assert.doesNotMatch(line, /\b\d+\s*(mg|ml|g|tablet|bolus)\b/i, 'no doses');
  }
});

test('keywords: negation always wins over "yes"', () => {
  assert.equal(triageAnswerFromText('LEVEL', 'nahi kha rahi'), 'NO');
  assert.equal(triageAnswerFromText('LEVEL', 'kha rahi hai'), 'YES');
  assert.equal(triageAnswerFromText('ABILITY', 'chal nahi pa rahi'), 'NO');
  assert.equal(triageAnswerFromText('ABILITY', 'mushkil se chalti hai'), 'DIFFICULT');
  assert.equal(triageAnswerFromText('SINCE', 'kal se'), 'FEW_DAYS');
  assert.equal(triageAnswerFromText('SINCE', 'ek hafta'), 'LONG');
  assert.equal(triageAnswerFromText('YESNO', 'haan'), 'YES');
  assert.equal(triageAnswerFromText('YESNO', 'pata nahi'), 'NO');
  assert.equal(triageAnswerFromText('YESNO', 'hmm'), null);
});

// ---- Problem told first (text / voice) ----------------------------------------------------------
test('words that match no problem ("hurting"): the problem list is shown, never a guess', async () => {
  await text('my goat is hurting');
  await tap('ANIMAL_goat', 'list');
  assert.equal(lastIds().length, MAIN_PROBLEMS.length, 'the problem list');
  assert.equal((await farmer()).convState, 'AWAITING_PROBLEM');
  const c = await Case.findOne();
  assert.equal(c.signCategory ?? null, null, 'not saved as OTHER by guess');
  await tap('SIGN_LAMENESS', 'list');
  await answerAge();
  assert.deepEqual(lastIds(), ['TRI_SINCE_TODAY', 'TRI_SINCE_FEW_DAYS', 'TRI_SINCE_LONG']);
});

test('a medicine mentioned with the problem: its photo first, then questions, verdict, first aid', async () => {
  await text('my cow is hurting, I gave her Fakecillin');
  await tap('ANIMAL_cattle', 'list');
  assert.deepEqual(lastIds(), ['NO_MEDICINE'], 'asked for the medicine photo');
  assert.equal(sent().at(-1).text, hi('ASK_MEDICINE_PHOTO'));
  await photo();
  assert.equal(lastIds().length, MAIN_PROBLEMS.length, 'then: what is wrong?');
  assert.ok(!sentTexts().includes(VERDICT), 'no verdict yet');
  await tap('SIGN_SKIN', 'list');
  await answerAge();
  fakes.outbox.length = 0;
  await tap('TRI_SINCE_TODAY');
  await tap('TRI_EATING_YES');
  await tap('TRI_STANDING_YES');
  inOrder(VERDICT, aid('SKIN'));
  assert.equal(lastIds()[0], 'DOSES_1');
  assert.equal(await Case.countDocuments(), 1, 'one case: the photo joined it');
});

test('a medicine mentioned, but the farmer typed its name instead of a photo', async () => {
  await text('bukhar hai, dawai di');
  await tap('ANIMAL_cattle', 'list');
  await text('Fakecillin');
  await answerAge();
  assert.deepEqual(lastIds(), ['TRI_SINCE_TODAY', 'TRI_SINCE_FEW_DAYS', 'TRI_SINCE_LONG'], 'fever known from the words: straight to questions');
  await tap('TRI_SINCE_TODAY');
  await tap('TRI_EATING_YES');
  await tap('TRI_STANDING_YES');
  fakes.outbox.length = 0;
  await tap('TRI_SHIVERING_NO');
  assert.equal(sentTexts()[0], VERDICT);
  assert.ok(sentTexts().includes(hi('EXPIRY_UNKNOWN')), 'a typed name has no expiry: flagged');
});

test('"No medicine": questions and first aid, no photo asked for at the end', async () => {
  await text('gaay ko bukhar hai, injection lagaya');
  await tap('ANIMAL_buffalo', 'list');
  await tap('NO_MEDICINE');
  await answerAge();
  assert.equal(lastIds()[0], 'TRI_SINCE_TODAY');
  await tap('TRI_SINCE_TODAY');
  await tap('TRI_EATING_YES');
  await tap('TRI_STANDING_YES');
  fakes.outbox.length = 0;
  await tap('TRI_SHIVERING_NO');
  assert.equal(sentTexts()[0], aid('FEVER'));
  assert.ok(!sentTexts().includes(hi('ASK_PHOTO')), 'not asked for a photo again');
  assert.deepEqual(lastIds(), ['OTHERS_SICK']);
});

test('"nahi" typed instead of tapping No medicine works too; a danger word still escalates', async () => {
  await text('gaay ko dawai di');
  await tap('ANIMAL_cattle', 'list');
  await text('nahi');
  assert.equal(lastIds().length, MAIN_PROBLEMS.length, 'went on to "what is wrong?"');

  await text('bakri ko injection diya');
  await tap('ANIMAL_goat', 'list');
  fakes.outbox.length = 0;
  await text('khoon aa raha hai');
  assert.deepEqual(sentTexts().slice(0, 2), [aid('BLEEDING'), hi('DANGER_CALL_1962')]);
});

test('keywords: medicine words', async () => {
  const { mentionsMedicine } = await import('../../src/b/receptionist/keywords.js');
  for (const s of ['I gave her medicine', 'injection lagaya', 'दवाई दी', 'goli di', 'ಔಷಧ ಕೊಟ್ಟೆ']) assert.ok(mentionsMedicine(s), s);
  for (const s of ['my cow is hurting', 'bukhar hai', 'not eating']) assert.ok(!mentionsMedicine(s), s);
});

// ---- Start over ---------------------------------------------------------------------------------
const silentFor = (min) => Farmer.updateOne({ phone: PHONE }, { $set: { lastInboundAt: new Date(Date.now() - min * 60 * 1000) } });

test('"naya" starts over from any step; the open case stays open', async () => {
  const c = await toProblem('SKIN');
  assert.equal((await farmer()).convState, 'AWAITING_TRIAGE');
  fakes.outbox.length = 0;
  await text('Naya');
  assert.deepEqual(sentTexts(), [hi('RESTARTED'), hi('START_ASK_ANIMAL')], 'starts again with "which animal is sick?"');
  assert.equal((await farmer()).convState, 'AWAITING_ANIMAL');
  assert.equal((await Case.findById(c._id)).status, 'OPEN', 'check-ins still come');
  await text('नया');
  assert.equal(sentTexts().at(-1), hi('START_ASK_ANIMAL'));
});

test('"naya" inside a sentence is not a restart', async () => {
  const { isRestart } = await import('../../src/b/receptionist/keywords.js');
  for (const s of ['naya', 'NAYA', 'नया', 'restart', 'ಹೊಸದು', 'naya.']) assert.ok(isRestart(s), s);
  for (const s of ['naya problem hai', 'gaay ka naya bachha', '']) assert.ok(!isRestart(s), s);
});

test('a question left unanswered over 15 minutes is dropped: the next message starts fresh', async () => {
  await toProblem('SKIN');
  await silentFor(16);
  fakes.outbox.length = 0;
  await text('meri bakri ko bukhar hai');
  assert.equal(sent().at(-1).ids.length, 6, 'a new problem: which animal?');
  assert.equal((await farmer()).convState, 'AWAITING_ANIMAL');
});

test('within 15 minutes the answer still counts', async () => {
  const c = await toProblem('SKIN');
  await silentFor(10);
  await text('aaj se');
  assert.equal(lastIds()[0], 'TRI_EATING_YES', 'went on to the next question');
  assert.equal((await Case.findById(c._id).lean()).triage[1].answer, 'TODAY'); // [0] is the age
});

test('a check-in is not dropped: it can be answered hours later', async () => {
  const { runJob } = await import('../../src/b/scheduler/jobs.js');
  const { CheckIn } = await import('../../src/b/db/models.js');
  const c = await toProblem('SKIN');
  const day1 = await CheckIn.findOne({ case: c._id, kind: 'DAY1' });
  await runJob('checkin-day1', { caseId: String(c._id), checkInId: String(day1._id) });
  await silentFor(180);
  await text('better');
  assert.equal((await CheckIn.findById(day1._id)).answer, 'BETTER');
});

// ---- Emergency signs ----------------------------------------------------------------------------
test('the problem list has an Emergency row; it opens the emergency list, and each one escalates', async () => {
  const { EMERGENCY_SIGNS } = await import('../../src/shared/constants.js');
  await photo();
  await tap('ANIMAL_cattle', 'list');
  assert.ok(lastIds().includes('SIGN_EMERGENCY'), 'Emergency row on the problem list');
  assert.ok(lastIds().length <= 10, 'WhatsApp lists hold at most 10 rows');
  await tap('SIGN_EMERGENCY', 'list');
  assert.deepEqual(lastIds(), EMERGENCY_SIGNS.map((s) => `SIGN_${s}`));
  assert.equal((await farmer()).convState, 'AWAITING_PROBLEM', 'still waiting for the problem');
  fakes.outbox.length = 0;
  await tap('SIGN_BLOAT', 'list');
  inOrder(aid('BLOAT'), VERDICT, hi('DANGER_CALL_1962'));
  assert.ok(!sent().some((m) => m.ids?.[0]?.startsWith('TRI_')), 'no questions in an emergency');
  const c = await Case.findOne();
  assert.equal(c.signCategory, 'BLOAT');
  assert.equal(c.outcome, 'ESCALATED');
});

for (const [said, sign] of [
  ['meri gaay ka pet phool gaya hai', 'BLOAT'],
  ['bhains ka bachha atka hua hai', 'CALVING'],
  ['bakri ne zeher kha liya', 'POISONING'],
  ['gaay ko daure aa rahe hain', 'FITS'],
  ['ಹಸು ಕುಸಿದು ಬಿದ್ದಿದೆ', 'COLLAPSE'],
]) {
  test(`danger words "${said}": first aid for ${sign}, then call 1962`, async () => {
    fakes.outbox.length = 0;
    await text(said);
    assert.deepEqual(sentTexts(), [hi('EMERGENCY_ASK_ANIMAL')], 'the animal first, nothing else yet');
    fakes.outbox.length = 0;
    await tap('ANIMAL_cattle', 'list');
    assert.deepEqual(sentTexts().slice(0, 2), [aid(sign), hi('DANGER_CALL_1962')]);
    assert.equal((await farmer()).convState, 'IDLE');
  });
}

test('every first aid ends with "first aid only, contact a vet"', async () => {
  await toProblem('FEVER');
  await tap('TRI_SINCE_TODAY');
  await tap('TRI_EATING_YES');
  await tap('TRI_STANDING_YES');
  await tap('TRI_SHIVERING_NO');
  const firstAidMsg = sentTexts().find((t) => t === aid('FEVER'));
  assert.ok(firstAidMsg.endsWith(hi('FIRST_AID_ONLY')));
  assert.equal(sent().filter((m) => m.kind === 'audio').length >= 1, true, 'steps also as a voice note');
});

// ---- Sourced first aid (A's library) ------------------------------------------------------------
test('first aid comes from the library with its source; the entry is saved on the case', async () => {
  const c = await toProblem('FEVER');
  for (const id of ['TRI_SINCE_TODAY', 'TRI_EATING_YES', 'TRI_STANDING_YES', 'TRI_SHIVERING_NO']) await tap(id);
  assert.ok(sentTexts().includes(aid('FEVER')));
  const saved = await Case.findById(c._id);
  assert.deepEqual(saved.toObject().firstAid, { entryId: 'FAKE_FEVER', how: 'TREE', score: 1 });
  assert.equal(saved.flags, undefined, 'no flag when an entry fits');
  assert.deepEqual(fakes.firstAidCalls.at(-1), { sign: 'FEVER', animal: 'cattle', age: 'ADULT', level: 'GREEN', text: undefined, lang: 'hi' });
});

test('nothing in the library fits ("something else"): general first aid, case flagged, see a vet, para-vet told', async () => {
  const c = await toProblem('OTHER');
  for (const id of ['TRI_SINCE_TODAY', 'TRI_EATING_YES', 'TRI_STANDING_YES']) await tap(id);
  const general = sentTexts().find((t) => t.includes('General step 1'));
  assert.ok(general?.endsWith(hi('FIRST_AID_ONLY')));
  inOrder(VERDICT, general, hi('SEE_VET_SOON'));
  const saved = await Case.findById(c._id);
  assert.equal(saved.firstAid.how, 'GENERAL');
  assert.deepEqual([...saved.flags], ['NO_FIRST_AID_MATCH']);
  assert.match(sentTexts(PARAVET).at(-2), /case summary/, 'the para-vet gets the summary');
  assert.ok(sent(PARAVET).at(-1).ids[0].startsWith('VETCALL_YES_'), 'then: can you call?');
});

// ---- Age question ------------------------------------------------------------------------------
test('age is asked first, saved on the case and the animal, and not asked again for that animal', async () => {
  const { Animal } = await import('../../src/b/db/models.js');
  await photo();
  await tap('ANIMAL_cattle', 'list');
  await tap('SIGN_SKIN', 'list');
  assert.deepEqual(lastIds(), ['TRI_AGE_YOUNG', 'TRI_AGE_ADULT', 'TRI_AGE_PREGNANT'], 'age first');
  await text('gaabhin hai'); // pregnant, in words
  assert.equal(lastIds()[0], 'TRI_SINCE_TODAY');
  const c = await Case.findOne();
  assert.equal(c.ageGroup, 'PREGNANT');
  const cow = await Animal.findById(c.animal);
  assert.equal(cow.ageGroup, 'PREGNANT');
  for (const id of ['TRI_SINCE_TODAY', 'TRI_EATING_YES', 'TRI_STANDING_YES']) await tap(id);

  // The same cow again: no age question.
  await photo();
  await tap('ANIMAL_cattle', 'list');
  await tap(`ANIMALPICK_${cow._id}`, 'list');
  await tap('SIGN_FEVER', 'list');
  assert.equal(lastIds()[0], 'TRI_SINCE_TODAY', 'age remembered');
  assert.equal((await Case.findOne().sort({ openedAt: -1 })).ageGroup, 'PREGNANT');
});

test('a young animal with loose dung is AMBER even when every answer is calm; first aid knows it is young', async () => {
  await photo();
  await tap('ANIMAL_cattle', 'list');
  await tap('SIGN_LOOSE_DUNG', 'list');
  await tap('TRI_AGE_YOUNG');
  for (const id of ['TRI_SINCE_TODAY', 'TRI_EATING_YES', 'TRI_STANDING_YES', 'TRI_DUNG_BLOOD_NO']) await tap(id);
  assert.equal((await Case.findOne()).triageLevel, 'AMBER');
  assert.ok(sentTexts().includes(hi('SEE_VET_SOON')));
  assert.equal(fakes.firstAidCalls.at(-1).age, 'YOUNG');
});

test('a young animal not eating at all is RED at once', async () => {
  await photo();
  await tap('ANIMAL_goat', 'list');
  await tap('SIGN_NOT_EATING', 'list');
  await tap('TRI_AGE_YOUNG');
  await tap('TRI_SINCE_TODAY');
  fakes.outbox.length = 0;
  await tap('TRI_EATING_NO');
  inOrder(aid('NOT_EATING'), VERDICT, hi('DANGER_CALL_1962'));
});

test('poultry are never asked the age', async () => {
  await photo();
  await tap('ANIMAL_poultry', 'list');
  await tap('SIGN_FEVER', 'list');
  assert.equal(lastIds()[0], 'TRI_SINCE_TODAY');
});

test('age rules and words', () => {
  assert.equal(triageLevel({ AGE: 'YOUNG', EATING: 'NO', SINCE: 'TODAY' }, 'NOT_EATING'), 'RED');
  assert.equal(triageLevel({ AGE: 'ADULT', EATING: 'NO', SINCE: 'TODAY' }, 'NOT_EATING'), 'AMBER');
  assert.equal(triageLevel({ AGE: 'YOUNG', SINCE: 'TODAY', EATING: 'YES', STANDING: 'YES' }, 'LOOSE_DUNG'), 'AMBER');
  assert.equal(triageLevel({ AGE: 'ADULT', SINCE: 'TODAY', EATING: 'YES', STANDING: 'YES' }, 'LOOSE_DUNG'), 'GREEN');
  assert.equal(triageAnswerFromText('AGE', 'bachhda hai'), 'YOUNG');
  assert.equal(triageAnswerFromText('AGE', 'गाभिन है'), 'PREGNANT');
  assert.equal(triageAnswerFromText('AGE', 'badi gaay'), 'ADULT');
  assert.equal(triageAnswerFromText('AGE', 'ಕರು'), 'YOUNG');
  assert.equal(triageAnswerFromText('AGE', 'pata nahi'), null);
});

// ---- Vet call-back ------------------------------------------------------------------------------
const { runJob } = await import('../../src/b/scheduler/jobs.js');
const PARAVET2 = '919800000097';
const FAR_VET = '919800000096';
const vetTap = (from, buttonId) => handleIncoming({ from, id: `wamid.V${++n}`, timestamp: 1764000000, type: 'button', buttonId, text: buttonId });
async function amberCase() {
  const c = await toProblem('SKIN');
  for (const id of ['TRI_SINCE_LONG', 'TRI_EATING_YES', 'TRI_STANDING_YES']) await tap(id);
  return Case.findById(c._id);
}

test('call-back: AMBER case -> para-vet asked "can you call?"; "I\'ll call" -> farmer told, vet gets the number', async () => {
  const rec = recordingScheduler();
  const c = await amberCase();
  assert.deepEqual(sent(PARAVET).at(-1).ids, [`VETCALL_YES_${c._id}`, `VETCALL_NO_${c._id}`]);
  assert.equal(c.callback.status, 'WAITING');
  const timeout = rec.scheduled.find((j) => j.name === 'vet-callback-timeout');
  assert.ok(timeout, 'a 15-minute timeout is set');
  assert.ok(Math.abs(timeout.when - Date.now() - 15 * 60 * 1000) < 5000);
  fakes.outbox.length = 0;
  await vetTap(PARAVET, `VETCALL_YES_${c._id}`);
  assert.equal(sentTexts(PARAVET).at(-1), getSentence('VETCALL_THANKS', 'hi', { phone: PHONE }));
  assert.ok(sentTexts().includes(hi('VET_WILL_CALL')));
  const saved = await Case.findById(c._id);
  assert.equal(saved.callback.status, 'ACCEPTED');
  assert.equal(String(saved.callback.by), String((await Farmer.findOne({ phone: PARAVET }))._id));
  assert.ok(rec.cancelled.some((q) => q.name === 'vet-callback-timeout'), 'timeout cancelled');
  await vetTap(PARAVET, `VETCALL_YES_${c._id}`);
  assert.equal(sentTexts(PARAVET).at(-1), getSentence('VETCALL_TAKEN', 'hi'), 'a second tap changes nothing');
});

test('call-back: "Can\'t now" -> the next para-vet in the village; no answer in 15 min -> gave up, flagged, farmer told', async () => {
  await Farmer.create({ phone: PARAVET2, role: 'paravet', village: 'Hosahalli', language: 'hi' });
  const c = await amberCase();
  await vetTap(PARAVET, `VETCALL_NO_${c._id}`);
  assert.match(sentTexts(PARAVET2).at(-2), /case summary/, 'the next para-vet gets the summary');
  assert.deepEqual(sent(PARAVET2).at(-1).ids, [`VETCALL_YES_${c._id}`, `VETCALL_NO_${c._id}`]);
  const second = (await Farmer.findOne({ phone: PARAVET2 }))._id;
  await runJob('vet-callback-timeout', { caseId: String(c._id), vetId: String((await Farmer.findOne({ phone: PARAVET }))._id) });
  assert.equal((await Case.findById(c._id)).callback.status, 'WAITING', 'a stale timeout for the first vet does nothing');
  fakes.outbox.length = 0;
  await runJob('vet-callback-timeout', { caseId: String(c._id), vetId: String(second) });
  const saved = await Case.findById(c._id);
  assert.equal(saved.callback.status, 'GAVE_UP');
  assert.ok(saved.flags.includes('NO_VET_RESPONSE'));
  assert.equal(sentTexts()[0], hi('VETCALL_NONE_SOON'));
});

test('call-back: RED and nobody else to ask -> "call 1962 now" again; a far vet (over 5 km) is not asked', async () => {
  await Farmer.create({ phone: FAR_VET, role: 'vet', village: 'Kanakapura', language: 'hi' });
  const c = await toProblem('BLEEDING');
  assert.equal((await Case.findById(c._id)).callback.urgent, true);
  fakes.outbox.length = 0;
  await vetTap(PARAVET, `VETCALL_NO_${c._id}`);
  assert.equal(sent(FAR_VET).length, 0, 'not within 5 km');
  assert.equal(sentTexts()[0], hi('VETCALL_NONE_URGENT'));
  assert.equal((await Case.findById(c._id)).callback.status, 'GAVE_UP');
});

test('call-back: without the farmer\'s consent nobody is asked to call (heads-up only)', async () => {
  await Farmer.updateOne({ phone: PHONE }, { $set: { consentToShare: false } });
  const c = await amberCase();
  assert.ok(!sent(PARAVET).some((m) => m.ids?.[0]?.startsWith('VETCALL_')));
  assert.equal((await Case.findById(c._id)).callback, undefined);
});

test('animal first: a bare "hi" asks "which animal is sick?", then the problem list', async (t) => {
  voiceQuestions.on = true;
  t.after(() => { voiceQuestions.on = false; });
  fakes.outbox.length = 0;
  await text('Hi');
  assert.deepEqual(sentTexts(), [hi('START_ASK_ANIMAL')]);
  assert.deepEqual(sent().map((m) => m.kind), ['list', 'audio'], 'the list at once, then the question read aloud');
  assert.equal((await farmer()).convState, 'AWAITING_ANIMAL');
  await tap('ANIMAL_buffalo', 'list');
  assert.equal((await farmer()).convState, 'AWAITING_PROBLEM');
  const { isGreeting } = await import('../../src/b/receptionist/keywords.js');
  for (const g of ['hi', 'Hello!', 'namaste', 'नमस्ते', 'ನಮಸ್ಕಾರ']) assert.ok(isGreeting(g), g);
  for (const g of ['hi meri gaay bimar hai', 'bukhar']) assert.ok(!isGreeting(g), g);
});

test('emergency: any reply that is not an animal still gets first aid and 1962 at once', async () => {
  fakes.outbox.length = 0;
  await text('gaay ka pet phool gaya');
  assert.deepEqual(sentTexts(), [hi('EMERGENCY_ASK_ANIMAL')]);
  fakes.outbox.length = 0;
  await text('jaldi karo');
  assert.ok(sentTexts().includes(hi('DANGER_CALL_1962')));
  assert.equal((await farmer()).convState, 'IDLE');
});

/** Taps the first button of each symptom question until the questions end. */
async function answerAll() {
  for (let i = 0; i < 8 && (await farmer()).convState === 'AWAITING_TRIAGE'; i++) await tap(lastIds()[0]);
}

test('a photo while "what is wrong?" is open: held, the problem list again, then questions, then the verdict', async () => {
  await text('hi');
  await tap('ANIMAL_cattle', 'list');
  assert.equal((await farmer()).convState, 'AWAITING_PROBLEM');
  fakes.outbox.length = 0;
  await photo();
  assert.ok(!sentTexts().includes(VERDICT), 'no verdict yet');
  assert.ok(lastIds().includes('SIGN_FEVER'), 'the problem list again');
  assert.equal((await farmer()).convState, 'AWAITING_PROBLEM');
  await tap('SIGN_FEVER', 'list');
  assert.equal((await farmer()).convState, 'AWAITING_TRIAGE', 'the tap is understood: the questions start');
  await answerAll();
  assert.ok(sentTexts().includes(VERDICT), 'the held medicine gets its verdict after the questions');
  assert.ok(!sentTexts().includes(hi('ASK_PHOTO')), 'never asked for the photo again');
});

test('a photo during the questions: held, the same question again, verdict at the end', async () => {
  await toProblem('FEVER');
  const asked = lastIds();
  fakes.outbox.length = 0;
  await photo();
  assert.deepEqual(lastIds(), asked, 'the same question again');
  assert.ok(!sentTexts().includes(VERDICT));
  await answerAll();
  assert.equal(sentTexts().filter((x) => x === VERDICT).length, 1, 'one verdict, after the questions');
});

test('"bhasha" from any step: the language buttons again; the tap switches to Kannada and goes on', async () => {
  await toProblem('SKIN');
  fakes.outbox.length = 0;
  await text('Bhasha');
  assert.deepEqual(lastIds(), ['LANG_hi', 'LANG_kn']);
  await tap('LANG_kn');
  const f = await farmer();
  assert.equal(f.language, 'kn');
  assert.equal(f.convState, 'AWAITING_ANIMAL', 'signed up already: straight to "which animal is sick?"');
  assert.equal(sent().at(-1).text, bilingual('START_ASK_ANIMAL', 'kn'));
  const { isLanguageChange } = await import('../../src/b/receptionist/keywords.js');
  for (const w of ['bhasha', 'Language', 'भाषा', 'ಭಾಷೆ', 'change language']) assert.ok(isLanguageChange(w), w);
  for (const w of ['bhasha nahi samjha', 'meri bhasha hindi hai']) assert.ok(!isLanguageChange(w), w);
});

test('a second tap on an earlier question is ignored, not answered by asking again', async () => {
  await text('hi');
  await tap('ANIMAL_cattle', 'list');
  fakes.outbox.length = 0;
  await tap('ANIMAL_cattle', 'list'); // the animal list tapped again
  assert.equal(sent().length, 0, 'nothing sent');
  assert.equal((await farmer()).convState, 'AWAITING_PROBLEM');
  await tap('SIGN_SKIN', 'list');
  const first = lastIds()[0];
  await tap(first);
  const now = lastIds();
  fakes.outbox.length = 0;
  await tap(first); // the first question's button again
  assert.equal(sent().length, 0, 'nothing sent');
  await tap(now[0]);
  assert.notDeepEqual(lastIds(), now, 'the questions go on');
});

test('a snake bite is an emergency: first aid (poisoning group), then 1962', async () => {
  fakes.outbox.length = 0;
  await text('bakri ko saanp ne kaata');
  assert.equal(sentTexts().at(-1), hi('EMERGENCY_ASK_ANIMAL'), 'the animal first');
  fakes.outbox.length = 0;
  await tap('ANIMAL_goat', 'list');
  assert.deepEqual(sentTexts().slice(0, 2), [aid('POISONING'), hi('DANGER_CALL_1962')]);
  assert.equal(fakes.firstAidCalls.at(-1).text, 'bakri ko saanp ne kaata', 'the words go to the library search (snake-bite entry)');
});
