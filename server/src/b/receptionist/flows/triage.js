// Owned by B. The symptom questions after the problem is known (a "hybrid vet tree"):
//   - a FIXED tree written with the vet: 3 questions for every problem + 1 extra for some problems;
//   - answers by button, number, typed or spoken words (keywords first, then A's interpretReply);
//   - after every answer the vet's danger rules run: a danger answer stops the questions, then
//     first aid -> the medicine verdict (if a photo is waiting) -> call 1962 (+ para-vet told);
//   - otherwise: the medicine verdict (if a photo is waiting) -> first aid -> for AMBER "see a para-vet /
//     vet within a day" + the para-vet gets the case summary (with consent) -> doses or the photo.
// A medicine photo's verdict waits in the chat context (ctx.pending) until the questions are done.
// Never a disease name, never a medicine or a dose: every word is a vet-reviewed sentence.
import { Case, Treatment, Animal } from '../../db/models.js';
import { interpretReply, findFirstAid } from '../../../integration/personA.js';
import { getSentence } from '../../safety/sentences.js';
import { DANGER_SIGN_CATEGORIES } from '../../safety/dangerWords.js';
import { SIGN_CATEGORIES } from '../../../shared/constants.js';
import { say, sayFirstAid, withVoiceLast, sendButtonQuestion, askOthersSick } from '../messages.js';
import { escalate, sayToOwner } from '../escalate.js';
import { requestCallback } from './callback.js';
import { setState, ctxOf } from '../state.js';
import { triageAnswerFromText } from '../keywords.js';
import { askDoses } from './followup.js';
import { giveVerdict } from './verdict.js';

// The tree. kind = how free text is read (keywords.js). answers: id -> [button sentence key, meaning for the AI].
const YES_NO = { YES: ['BTN_YES', 'yes'], NO: ['BTN_NO', 'no'] };
export const QUESTIONS = Object.freeze({
  SINCE: { key: 'TRIAGE_SINCE', kind: 'SINCE', answers: { TODAY: ['BTN_SINCE_TODAY', 'started today'], FEW_DAYS: ['BTN_SINCE_FEW_DAYS', 'since yesterday or 2-3 days'], LONG: ['BTN_SINCE_LONG', 'more than 3 days, a week or longer'] } },
  EATING: { key: 'TRIAGE_EATING', kind: 'LEVEL', answers: { YES: ['BTN_YES', 'yes, eating normally'], LITTLE: ['BTN_LITTLE', 'eating only a little'], NO: ['BTN_NO', 'not eating at all'] } },
  STANDING: { key: 'TRIAGE_STANDING', kind: 'ABILITY', answers: { YES: ['BTN_YES', 'yes, stands and walks normally'], DIFFICULT: ['BTN_DIFFICULT', 'stands or walks with difficulty'], NO: ['BTN_NO', 'cannot stand or walk'] } },
  SHIVERING: { key: 'TRIAGE_SHIVERING', kind: 'YESNO', answers: YES_NO },
  DUNG_BLOOD: { key: 'TRIAGE_DUNG_BLOOD', kind: 'YESNO', answers: YES_NO },
  MILK_CLOTS: { key: 'TRIAGE_MILK_CLOTS', kind: 'YESNO', answers: YES_NO },
  LEG_WEIGHT: { key: 'TRIAGE_LEG_WEIGHT', kind: 'YESNO', answers: YES_NO },
  AGE: { key: 'TRIAGE_AGE', kind: 'AGE', answers: { YOUNG: ['BTN_AGE_YOUNG', 'a young animal, under 6 months old (calf, kid, lamb, piglet)'], ADULT: ['BTN_AGE_ADULT', 'a grown-up animal that is not pregnant'], PREGNANT: ['BTN_AGE_PREGNANT', 'a pregnant animal'] } },
});

const COMMON = ['SINCE', 'EATING', 'STANDING'];
const EXTRA = Object.freeze({ FEVER: 'SHIVERING', LOOSE_DUNG: 'DUNG_BLOOD', UDDER: 'MILK_CLOTS', LAMENESS: 'LEG_WEIGHT' });

/** The questions for a problem, in order. askAge: the animal's age group is not known yet (asked first). */
export const questionsFor = (sign, { askAge = false } = {}) => [...(askAge ? ['AGE'] : []), ...COMMON, ...(EXTRA[sign] ? [EXTRA[sign]] : [])];

const AGE_KEEP_DAYS = 30; // an age group answer is reused this long, then asked again

/** The animal's known age group (answered in the last 30 days), or null. Poultry are never asked: 'ADULT'. */
function knownAge(animal) {
  if (!animal) return null;
  if (animal.type === 'poultry') return 'ADULT';
  const fresh = animal.ageGroupAt && Date.now() - new Date(animal.ageGroupAt).getTime() < AGE_KEEP_DAYS * 864e5;
  return fresh ? animal.ageGroup : null;
}

/**
 * The vet's rules (DRAFT: the vet must confirm before the demo). a = answers so far, { SINCE: 'LONG', ... }.
 * RED = danger now (stop and escalate). AMBER = see a vet within a day. GREEN = first aid at home.
 */
export function triageLevel(a, sign) {
  const young = a.AGE === 'YOUNG';
  const red = a.STANDING === 'NO' // cannot stand
    || (young && a.EATING === 'NO') // a young animal not eating / drinking at all
    || (a.EATING === 'NO' && (a.SINCE === 'FEW_DAYS' || a.SINCE === 'LONG')) // not eating for more than a day
    || a.DUNG_BLOOD === 'YES' // blood in dung
    || a.LEG_WEIGHT === 'NO'; // no weight on the leg
  if (red) return 'RED';
  const amber = a.SINCE === 'LONG'
    || a.EATING === 'NO' || a.EATING === 'LITTLE'
    || a.STANDING === 'DIFFICULT'
    || a.SHIVERING === 'YES'
    || a.MILK_CLOTS === 'YES'
    || (young && sign === 'LOOSE_DUNG'); // loose dung kills many young animals
  return amber ? 'AMBER' : 'GREEN';
}

const buttonId = (q, answer) => `TRI_${q}_${answer}`;
const MAX_UNCLEAR = 2; // after 2 unclear replies the question is skipped (recorded UNKNOWN), never guessed

function askQuestion(farmer, q) {
  const { key, answers } = QUESTIONS[q];
  return sendButtonQuestion(farmer, key, Object.entries(answers).map(([a, [btnKey]]) => ({ id: buttonId(q, a), key: btnKey })));
}

/**
 * Starts the questions for an open case whose problem (sign) is known. Danger signs never get here:
 * they escalate first (see afterProblem).
 */
export async function startTriage(farmer, caseId, sign, { pending, noMedicine } = {}) {
  const c = await Case.findById(caseId, 'animal').lean();
  const animal = c?.animal ? await Animal.findById(c.animal).lean() : null;
  const age = knownAge(animal);
  if (age && c) await Case.updateOne({ _id: caseId }, { $set: { ageGroup: age } });
  const queue = questionsFor(SIGN_CATEGORIES.includes(sign) ? sign : 'OTHER', { askAge: !age });
  await askQuestion(farmer, queue[0]);
  const answers = age ? { AGE: age } : {};
  return setState(farmer, 'AWAITING_TRIAGE', { caseId: String(caseId), pending, noMedicine, triage: { sign, queue, answers, unclear: 0 } });
}

/**
 * After the problem is known (tapped, said, or in the photo caption): a danger sign stops at once
 * (dangerStop); anything else starts the questions. pending = a medicine photo waiting for its verdict.
 */
export async function afterProblem(farmer, caseDoc, sign, { pending, noMedicine } = {}) {
  if (DANGER_SIGN_CATEGORIES.includes(sign)) return dangerStop(farmer, caseDoc, sign, pending);
  return startTriage(farmer, caseDoc._id, sign, { pending, noMedicine });
}

/** The verdict for a waiting medicine photo, for this case's animal. No photo waiting: nothing. */
async function verdictIfWaiting(farmer, caseDoc, pending) {
  if (!pending?.match) return null;
  const animal = await Animal.findById(caseDoc.animal).lean();
  if (!animal) return null;
  return giveVerdict(farmer, caseDoc, animal.type, pending);
}

/**
 * Danger: first aid -> the medicine verdict (so a banned or expired medicine is not given while
 * waiting for help) -> call 1962, para-vet told, case ESCALATED. Used by the questions, a danger
 * problem, and a danger word said while a medicine photo was waiting.
 */
export function dangerStop(farmer, caseDoc, sign, pending) {
  return withVoiceLast(async () => {
    await emergencyFirstAid(farmer, sign, { caseId: caseDoc._id });
    try {
      await verdictIfWaiting(farmer, caseDoc, pending);
    } catch (err) {
      console.error('[danger] the medicine verdict failed; still escalating', err.message);
    }
    await Case.updateOne({ _id: caseDoc._id }, { $set: { triageLevel: 'RED' } });
    await setState(farmer, 'IDLE', {});
    await escalate(farmer, caseDoc._id);
  });
}

/** First aid in an emergency: if it cannot be sent, "call 1962" must still go out, so it never throws. */
export async function emergencyFirstAid(farmer, sign, opts = {}) {
  try {
    await firstAid(farmer, sign, { ...opts, level: 'RED' });
  } catch (err) {
    console.error('[danger] first aid failed; still escalating', err.message);
  }
}

/** Reads one reply in AWAITING_TRIAGE: button id, number (already turned into a button id), or words. */
async function readAnswer(farmer, q, { id, said }) {
  const prefix = `TRI_${q}_`;
  if (id?.startsWith(prefix) && QUESTIONS[q].answers[id.slice(prefix.length)]) return id.slice(prefix.length);
  if (!said) return null;
  const byWords = triageAnswerFromText(QUESTIONS[q].kind, said);
  if (byWords) return byWords;
  if (!interpretReply) return null;
  // Keywords failed: ask A's AI to choose among OUR options (costs credits, so only here).
  const options = Object.entries(QUESTIONS[q].answers).map(([a, [, meaning]]) => ({ id: a, meaning }));
  const r = await interpretReply({ text: said, lang: farmer.language || 'hi', options });
  return r?.optionId && QUESTIONS[q].answers[r.optionId] ? r.optionId : null;
}

/**
 * A medicine photo (or name) arrived in the middle of the questions: keep it for the verdict at the end
 * (as when it comes first) and ask the same question again, so no answer is lost.
 */
export async function holdMedicineDuringQuestions(farmer, pending) {
  const ctx = ctxOf(farmer);
  await askQuestion(farmer, ctx.triage.queue[0]);
  return setState(farmer, 'AWAITING_TRIAGE', { ...ctx, pending });
}

/** AWAITING_TRIAGE + any reply. */
export async function onTriageReply(farmer, { id, said }) {
  const ctx = ctxOf(farmer);
  const tri = ctx.triage;
  const c = ctx.caseId ? await Case.findById(ctx.caseId) : null;
  if (!tri?.queue?.length || !c || c.status !== 'OPEN') {
    await say(farmer, 'ASK_PHOTO');
    return setState(farmer, 'IDLE', {});
  }

  const q = tri.queue[0];
  let answer = await readAnswer(farmer, q, { id, said });
  // A second tap on an earlier question's button (slow phone, or tapped twice): already answered, ignore it.
  if (!answer && id?.startsWith('TRI_') && !id.startsWith(`TRI_${q}_`)) return undefined;
  if (!answer) {
    // Words we could not read: ask again (then skip, never guess).
    if (id || tri.unclear + 1 < MAX_UNCLEAR) {
      await askQuestion(farmer, q);
      return setState(farmer, 'AWAITING_TRIAGE', { ...ctx, triage: { ...tri, unclear: id ? tri.unclear : tri.unclear + 1 } });
    }
    answer = 'UNKNOWN';
  }

  await Case.updateOne({ _id: c._id }, { $push: { triage: { question: q, answer, answeredAt: new Date() } } });
  if (q === 'AGE' && answer !== 'UNKNOWN') {
    // Remembered on the animal for 30 days, so the next problem does not ask again.
    await Case.updateOne({ _id: c._id }, { $set: { ageGroup: answer } });
    await Animal.updateOne({ _id: c.animal }, { $set: { ageGroup: answer, ageGroupAt: new Date() } });
  }
  const answers = { ...tri.answers, [q]: answer };
  const level = triageLevel(answers, tri.sign);

  if (level === 'RED') return dangerStop(farmer, c, tri.sign, ctx.pending);

  const queue = tri.queue.slice(1);
  if (queue.length) {
    await askQuestion(farmer, queue[0]);
    return setState(farmer, 'AWAITING_TRIAGE', { ...ctx, triage: { ...tri, queue, answers, unclear: 0 } });
  }
  return finishTriage(farmer, c, tri.sign, level, ctx);
}

/** GREEN / AMBER: the medicine verdict (if a photo is waiting), first aid, AMBER advice, then the next step. */
async function finishTriage(farmer, c, sign, level, { pending, noMedicine } = {}) {
  await Case.updateOne({ _id: c._id }, { $set: { triageLevel: level } });
  await verdictIfWaiting(farmer, c, pending);
  const aid = await firstAid(farmer, sign, { caseId: c._id, level });
  // AMBER, or no first-aid entry fits this problem: "see a vet within a day" + the para-vet is told.
  if (level === 'AMBER' || aid?.how === 'GENERAL') {
    await say(farmer, 'SEE_VET_SOON', {}, { voice: true });
    await sayToOwner(farmer, c._id, 'SEE_VET_SOON');
    await requestCallback(farmer, c._id, { urgent: false }); // summary + "can you call?" (with consent)
  }
  const caseId = String(c._id);
  const tr = await Treatment.findOne({ case: c._id }).sort({ givenAt: -1 }).lean();
  if (tr) {
    // A medicine was already checked. Only an allowed (SAFE) one gets the dose plan and reminders:
    // never remind a farmer to give a banned, expired, wrong-animal or unchecked medicine.
    if (tr.verdict === 'SAFE') await askDoses(farmer);
    else await askOthersSick(farmer);
  } else if (noMedicine) {
    // The farmer said no medicine was given: do not ask for its photo; the usual closing question.
    await askOthersSick(farmer);
  } else {
    // Problem told first (voice / text): now ask for the medicine photo; it joins this case.
    await say(farmer, 'ASK_PHOTO');
  }
  return setState(farmer, 'IDLE', { caseId });
}

/**
 * First aid for the problem, as text + voice, from A's sourced library (findFirstAid): chosen by the
 * problem, animal, triage level and the farmer's own words. The entry and how it was found are saved on
 * the case; no fitting entry (GENERAL) flags the case NO_FIRST_AID_MATCH. Returns the entry (null when
 * the library is unavailable: then the GUIDE_ sentence for the problem is sent).
 */
export async function firstAid(farmer, sign, { caseId, level, text } = {}) {
  const lang = farmer.language || 'hi';
  const c = caseId ? await Case.findById(caseId).lean() : null;
  if (findFirstAid) {
    const animal = c ? (await Animal.findById(c.animal, 'type').lean())?.type : undefined;
    let aid = null;
    try {
      aid = await findFirstAid({ sign, animal, age: c?.ageGroup ?? undefined, level: level ?? c?.triageLevel, text: text ?? c?.problemText, lang });
    } catch (err) {
      console.error('[firstaid] lookup failed; using the GUIDE_ line', err.message);
    }
    if (aid?.steps?.length) {
      await sayFirstAid(farmer, aid);
      if (c) {
        await Case.updateOne({ _id: c._id }, {
          $set: { firstAid: { entryId: aid.id, how: aid.how, score: aid.score }, firstAidAt: new Date() },
          ...(aid.how === 'GENERAL' ? { $addToSet: { flags: 'NO_FIRST_AID_MATCH' } } : {}),
        });
      }
      return aid;
    }
  }
  const key = `GUIDE_${SIGN_CATEGORIES.includes(sign) ? sign : 'OTHER'}`;
  getSentence(key, lang); // a missing line throws here, in tests, not on stage
  await sayFirstAid(farmer, key);
  return null;
}

// Exported for tests: button titles must fit WhatsApp's limit.
export const allButtonKeys = () => [...new Set(Object.values(QUESTIONS).flatMap((q) => Object.values(q.answers).map(([k]) => k)))];
