// Owned by B. The treatment check: photo -> label -> match -> the medicine answer (banned / expired: stop at
// once; else what it is) -> "is an animal sick now?" -> yes: animal -> what is wrong -> symptom questions ->
// first aid (triage.js). Only a verdict that depends on the animal (allowed or not) waits for the questions.
// Also the voice-first start: problem first, then animal, then symptom questions, then photo.
import mongoose from 'mongoose';
import { Case, Treatment, Farmer, Animal } from '../../db/models.js';
import { ANIMALS, LIMITS } from '../../../shared/constants.js';
import { downloadMedia, readLabel, matchProduct } from '../../../integration/personA.js';
import { createCase } from '../../db/helpers.js';
import { scheduleCaseFollowUps } from '../../scheduler/jobs.js';
import { say, askAnimal, askAnimalSick, askProblem, sendListQuestion, sendButtonQuestion, askOthersSick, withVoiceLast } from '../messages.js';
import { getSentence } from '../../safety/sentences.js';
import { setState, ctxOf } from '../state.js';
import { signFromText, mentionsMedicine, isGreeting, yesNoFromText } from '../keywords.js';
import { afterProblem, emergencyFirstAid, holdMedicineDuringQuestions } from './triage.js';
import { raiseVillageAlert } from './villageAlert.js';
import { escalate } from '../escalate.js';
import { askDoses } from './followup.js';
import { giveVerdict, tellMedicineFirst } from './verdict.js';

export { giveVerdict };

const t = (farmer, key, vars) => getSentence(key, farmer.language || 'hi', vars);

/** An open case from a voice-first start that is still waiting for its medicine photo. */
async function pendingVoiceCase(ctx) {
  // A photo case still in its questions (ctx.pending) is not a voice case: a new photo starts afresh.
  if (!ctx.caseId || ctx.pending) return null;
  const c = await Case.findById(ctx.caseId);
  if (!c || c.status !== 'OPEN') return null;
  if (await Treatment.exists({ case: c._id })) return null;
  return c;
}

/** IDLE / AWAITING_PHOTO_RETRY (or any state) + image. */
export async function onPhoto(farmer, msg) {
  const ctx = ctxOf(farmer);
  // The website chat uploads the photo itself (api/webchat.js): no WhatsApp download.
  const photoPath = msg.mediaPath ?? await downloadMedia(msg.mediaId);
  const read = await readLabel(photoPath);

  if (!read.ok) {
    // API_ERROR is "try again"; every other refusal is "I can't read this". Never guess a label.
    await say(farmer, read.reason === 'API_ERROR' ? 'TRY_AGAIN' : 'LABEL_UNREADABLE', {}, { voice: true });
    return setState(farmer, 'AWAITING_PHOTO_RETRY', { ...ctx, lastRefusal: read.reason });
  }

  const match = await matchProduct(read.label);
  if (!match.ok) {
    await say(farmer, 'NO_MATCH', {}, { voice: true });
    return setState(farmer, 'AWAITING_PHOTO_RETRY', { ...ctx, lastRefusal: match.reason });
  }

  // The photo's caption ("fever since yesterday") is kept: it can answer "what is wrong?" later.
  const caption = String(msg.text ?? '').trim() || undefined;
  return continueWithMedicine(farmer, ctx, { label: read.label, match, photoPath, caption });
}

/**
 * AWAITING_PHOTO_RETRY + text / voice: the farmer says the medicine name instead of a clearer photo
 * ("I can't read this ... or say the medicine name"). The name goes through A's matchProduct, so the
 * same match threshold applies; nothing is guessed. Expiry is unknown, so EXPIRY_UNKNOWN is added.
 */
export async function onMedicineName(farmer, said) {
  const ctx = ctxOf(farmer);
  const name = String(said ?? '').trim();
  const label = {
    brand: name, salt: name, strength: null, form: null, expiry: null, forVeterinaryUse: null,
    targetAnimals: [], unreadableFields: ['strength', 'form', 'expiry'], confidence: null, spokenName: true,
  };
  const match = await matchProduct(label);
  if (!match.ok) {
    await say(farmer, 'NO_MATCH', {}, { voice: true });
    return setState(farmer, 'AWAITING_PHOTO_RETRY', { ...ctx, lastRefusal: match.reason });
  }
  return continueWithMedicine(farmer, ctx, { label, match: { ...match, expiry: null }, photoPath: null });
}

/** After a medicine is identified: a waiting voice-first case gets the verdict now; otherwise ask the animal. */
async function continueWithMedicine(farmer, ctx, found) {
  // A case that already knows its animal and answers gets the full verdict now (below); otherwise the
  // farmer hears about the medicine first, before any question.
  const voiceCase = farmer.convState === 'AWAITING_TRIAGE' || ctx.medicineFirst ? null : await pendingVoiceCase(ctx);
  const pending = voiceCase && farmer.convState !== 'AWAITING_PROBLEM'
    ? found
    : { ...found, told: (await tellMedicineFirst(farmer, found)) ?? undefined };
  // The farmer told the problem first and said a medicine was given: we asked for it before the
  // questions. Now: what is wrong (if not known) -> questions -> verdict -> first aid.
  // A photo in the middle of the questions: told at once (if it can be), then held for the verdict at the end; the same question again.
  if (farmer.convState === 'AWAITING_TRIAGE' && ctx.caseId && ctx.triage?.queue?.length) {
    return holdMedicineDuringQuestions(farmer, pending);
  }
  // Asked first, or sent while "what is wrong?" was open: the problem, then questions, then the verdict.
  if (ctx.caseId && (ctx.medicineFirst || farmer.convState === 'AWAITING_PROBLEM')) {
    const c = await Case.findOne({ _id: ctx.caseId, status: 'OPEN' });
    if (c) return problemThenQuestions(farmer, c, { pending });
  }
  if (voiceCase) {
    // Voice-first case already knows the animal and the problem.
    await voiceCase.populate('animal');
    const { verdict } = await giveVerdict(farmer, voiceCase, voiceCase.animal.type, pending);
    // The symptom questions were already asked; now the dose plan, only for an allowed (SAFE) medicine.
    if (verdict.verdict === 'SAFE') await askDoses(farmer);
    else await askOthersSick(farmer);
    return setState(farmer, 'IDLE', { caseId: String(voiceCase._id) });
  }
  const next = { ...(ctx.caseId ? { caseId: ctx.caseId } : {}), pending };
  // Answered already, and nothing says an animal is sick: ask, so that a simple check can end here.
  if (pending.told && signFromText(pending.caption ?? '') === 'OTHER') {
    await askAnimalSick(farmer);
    return setState(farmer, 'AWAITING_ANIMAL', { ...next, askSick: true });
  }
  await askAnimal(farmer);
  return setState(farmer, 'AWAITING_ANIMAL', next);
}

/** "Is an animal sick now?" answered (button or words). Yes, or a problem in words: the case starts. */
export async function onAnimalSick(farmer, { id, said }) {
  const { askSick, ...ctx } = ctxOf(farmer);
  const words = String(said ?? '').trim();
  // "No" only when it is really just "no": "nahi kha rahi" (not eating) is a problem, not a no.
  const justNo = words && words.split(/\s+/).length <= 2 && signFromText(words) === 'OTHER' && yesNoFromText(words) === 'NO';
  if (id === 'SICK_NO' || justNo) {
    await say(farmer, 'MED_CHECK_DONE');
    return setState(farmer, 'IDLE', ctx.caseId ? { caseId: ctx.caseId } : {});
  }
  if (id !== 'SICK_YES' && !words) return askAnimalSick(farmer);
  if (words && yesNoFromText(words) !== 'YES') ctx.pending = { ...ctx.pending, caption: words }; // their words answer "what is wrong?"
  await askAnimal(farmer);
  return setState(farmer, 'AWAITING_ANIMAL', ctx);
}

/** IDLE + text or audio: open a voice-first case. Ask the animal now. */
export async function onVoiceStart(farmer, text) {
  if (!String(text ?? '').trim()) return say(farmer, 'ASK_PHOTO');
  if (isGreeting(text)) {
    // Just "hi": the same start as after sign-up, "which animal is sick?", then the problem list.
    await askAnimal(farmer, 'START_ASK_ANIMAL');
    return setState(farmer, 'AWAITING_ANIMAL', { start: true });
  }
  await askAnimal(farmer);
  return setState(farmer, 'AWAITING_ANIMAL', { voice: { problemText: text, medicine: mentionsMedicine(text) } });
}

/**
 * The problem is known from the words or the case: the questions start. Not known (words like
 * "hurting" that match no problem): the problem list is shown, never a guess.
 * pending = a medicine waiting for its verdict; noMedicine = the farmer said none was given.
 */
async function problemThenQuestions(farmer, c, { pending, noMedicine } = {}) {
  if (c.signCategory) return afterProblem(farmer, c, c.signCategory, { pending, noMedicine });
  await askProblem(farmer);
  return setState(farmer, 'AWAITING_PROBLEM', { caseId: String(c._id), pending, noMedicine });
}

/** AWAITING_PHOTO_RETRY after "which medicine did you give?" + NO_MEDICINE (or "no"): go on without one. */
export async function onNoMedicine(farmer) {
  const ctx = ctxOf(farmer);
  const c = ctx.caseId ? await Case.findOne({ _id: ctx.caseId, status: 'OPEN' }) : null;
  if (!c) {
    await say(farmer, 'ASK_PHOTO');
    return setState(farmer, 'IDLE', {});
  }
  return problemThenQuestions(farmer, c, { noMedicine: true });
}

// Assisted mode: a para-vet reporting for a farmer without a smartphone. The case belongs to the farmer
// (their passbook, their follow-ups by SMS / call); the para-vet keeps the conversation.
const ownerOf = async (farmer, ctx) => (ctx.actingFor && (await Farmer.findById(ctx.actingFor))) || farmer;

/**
 * AWAITING_ANIMAL + ANIMAL_x. If the farmer already has an animal of that type, ask which one
 * (so two cows do not share one passbook); otherwise go straight on.
 */
export async function onAnimal(farmer, buttonId) {
  const animalType = buttonId.slice('ANIMAL_'.length);
  if (!ANIMALS.includes(animalType)) return askAnimal(farmer);
  const ctx = ctxOf(farmer);
  const owner = await ownerOf(farmer, ctx);
  const existing = await Animal.find({ farmer: owner._id, type: animalType }).sort({ createdAt: 1 }).limit(LIMITS.listRowsMax - 1).lean();
  // An emergency never waits for "which of your animals?": the type is enough for first aid and 1962.
  if (existing.length && !ctx.emergency) {
    await sendListQuestion(farmer, 'ASK_WHICH_ANIMAL', [
      ...existing.map((a, i) => ({ id: `ANIMALPICK_${a._id}`, title: a.name || `${t(farmer, `ANIMAL_${animalType}`)} ${i + 1}` })),
      { id: 'ANIMALPICK_NEW', key: 'PICK_NEW_ANIMAL' },
    ]);
    return setState(farmer, 'AWAITING_ANIMAL', { ...ctx, animalType });
  }
  return proceedWithAnimal(farmer, animalType, undefined);
}

/** AWAITING_ANIMAL + ANIMALPICK_<id> / ANIMALPICK_NEW: the animal is known; carry on. */
export async function onAnimalPick(farmer, buttonId) {
  const ctx = ctxOf(farmer);
  if (!ANIMALS.includes(ctx.animalType)) return askAnimal(farmer);
  const owner = await ownerOf(farmer, ctx);
  const pick = buttonId.slice('ANIMALPICK_'.length);
  let name;
  if (pick === 'NEW') {
    const count = await Animal.countDocuments({ farmer: owner._id, type: ctx.animalType });
    name = `${t(farmer, `ANIMAL_${ctx.animalType}`)} ${count + 1}`; // e.g. "Cow 2", shown in the passbook
  } else {
    const a = mongoose.isValidObjectId(pick) ? await Animal.findOne({ _id: pick, farmer: owner._id }).lean() : null;
    if (!a) return askAnimal(farmer);
    name = a.name ?? null;
  }
  return proceedWithAnimal(farmer, ctx.animalType, name);
}

async function proceedWithAnimal(farmer, animalType, animalName) {
  const ctx = ctxOf(farmer);
  const owner = await ownerOf(farmer, ctx);
  const reportedBy = owner === farmer ? undefined : farmer._id;

  if (ctx.pending) {
    const { case: c } = await createCase({ farmer: owner, animalType, animalName, reportedBy });
    await scheduleCaseFollowUps(c);
    // The medicine verdict waits: first what is wrong and the symptom questions (triage.js gives the
    // verdict at the end). A caption that names the problem answers "what is wrong?"; otherwise ask.
    const captionSign = ctx.pending.caption ? signFromText(ctx.pending.caption) : 'OTHER';
    if (captionSign !== 'OTHER') {
      c.signCategory = captionSign;
      c.problemText = ctx.pending.caption;
      await c.save();
      if (c.village) await raiseVillageAlert({ village: c.village, signCategory: captionSign });
      return afterProblem(farmer, c, captionSign, { pending: ctx.pending });
    }
    await askProblem(farmer);
    return setState(farmer, 'AWAITING_PROBLEM', { caseId: String(c._id), pending: ctx.pending });
  }

  if (ctx.voice) {
    // Words that match no problem leave it unknown (the list is shown), never "Other" by guess.
    const said = signFromText(ctx.voice.problemText);
    const signCategory = said === 'OTHER' ? undefined : said;
    const { case: c } = await createCase({ farmer: owner, animalType, animalName, problemText: ctx.voice.problemText, signCategory, reportedBy });
    await scheduleCaseFollowUps(c);
    if (signCategory && owner.village) await raiseVillageAlert({ village: owner.village, signCategory });
    if (ctx.voice.medicine) {
      // A medicine was mentioned: its photo (or name) first, so the verdict comes before first aid.
      await sendButtonQuestion(farmer, 'ASK_MEDICINE_PHOTO', [{ id: 'NO_MEDICINE', key: 'BTN_NO_MEDICINE' }]);
      return setState(farmer, 'AWAITING_PHOTO_RETRY', { caseId: String(c._id), medicineFirst: true });
    }
    // No medicine mentioned: questions + first aid now; the photo is asked for at the end (it joins this case).
    return problemThenQuestions(farmer, c);
  }

  if (ctx.emergency) {
    // Danger words, animal now known: open the case, first aid for this animal, then 1962 + para-vet.
    const { sign, text } = ctx.emergency;
    const signCategory = sign === 'OTHER' ? undefined : sign;
    const { case: c } = await createCase({ farmer: owner, animalType, animalName, problemText: text, signCategory, reportedBy });
    await Case.updateOne({ _id: c._id }, { $set: { triageLevel: 'RED' } });
    if (signCategory && c.village) await raiseVillageAlert({ village: c.village, signCategory });
    return withVoiceLast(async () => {
      await emergencyFirstAid(farmer, sign, { caseId: c._id, text });
      await setState(farmer, 'IDLE', {});
      await escalate(farmer, c._id);
    });
  }

  // Started from "which animal is sick?" (after sign-up or "naya"): the problem list, then the questions.
  const { case: c } = await createCase({ farmer: owner, animalType, animalName, reportedBy });
  await scheduleCaseFollowUps(c);
  return problemThenQuestions(farmer, c);
}

/** AWAITING_ANIMAL after danger words + a reply that is not an animal: never hold up help, go on without it. */
export async function onEmergencyNoAnimal(farmer) {
  const { sign, text } = ctxOf(farmer).emergency;
  return withVoiceLast(async () => {
    await emergencyFirstAid(farmer, sign, { text });
    await setState(farmer, 'IDLE', {});
    await escalate(farmer);
  });
}

/** AWAITING_PROBLEM + SIGN_x (or voice / text mapped to a sign). Returns the sign set. */
export async function setProblem(farmer, signCategory, problemText) {
  const ctx = ctxOf(farmer);
  const c = ctx.caseId ? await Case.findById(ctx.caseId) : null;
  if (!c) {
    await say(farmer, 'ASK_PHOTO');
    await setState(farmer, 'IDLE', {});
    return null;
  }
  c.signCategory = signCategory;
  if (problemText) c.problemText = problemText;
  await c.save();
  if (c.village) await raiseVillageAlert({ village: c.village, signCategory });
  return c;
}
