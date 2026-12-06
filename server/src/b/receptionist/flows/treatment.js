// Owned by B. The treatment check: photo -> label -> match -> animal -> verdict (PRD section 18).
// Also the voice-first start: problem first, then animal, then photo.
import mongoose from 'mongoose';
import { Case, Treatment, Farmer, Animal } from '../../db/models.js';
import { ANIMALS, VERDICTS, LIMITS } from '../../../shared/constants.js';
import { downloadMedia, readLabel, matchProduct, checkVillageAlert } from '../../../integration/personA.js';
import { checkMedicine } from '../../safety/checkMedicine.js';
import { createCase, addTreatment } from '../../db/helpers.js';
import { scheduleCaseFollowUps, scheduleWaitingPeriodEnd } from '../../scheduler/jobs.js';
import { say, askAnimal, askProblem, sendListQuestion } from '../messages.js';
import { getSentence } from '../../safety/sentences.js';
import { setState, ctxOf } from '../state.js';
import { signFromText } from '../keywords.js';

const MILK_ANIMALS = ['cattle', 'buffalo', 'goat', 'sheep'];
const t = (farmer, key, vars) => getSentence(key, farmer.language || 'hi', vars);

/** An open case from a voice-first start that is still waiting for its medicine photo. */
async function pendingVoiceCase(ctx) {
  if (!ctx.caseId) return null;
  const c = await Case.findById(ctx.caseId);
  if (!c || c.status !== 'OPEN') return null;
  if (await Treatment.exists({ case: c._id })) return null;
  return c;
}

/** IDLE / AWAITING_PHOTO_RETRY (or any state) + image. */
export async function onPhoto(farmer, msg) {
  const ctx = ctxOf(farmer);
  const photoPath = await downloadMedia(msg.mediaId);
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

  return continueWithMedicine(farmer, ctx, { label: read.label, match, photoPath });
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
async function continueWithMedicine(farmer, ctx, pending) {
  const voiceCase = await pendingVoiceCase(ctx);
  if (voiceCase) {
    // Voice-first case already knows the animal and the problem.
    await voiceCase.populate('animal');
    await giveVerdict(farmer, voiceCase, voiceCase.animal.type, pending);
    return setState(farmer, 'IDLE', { caseId: String(voiceCase._id) });
  }
  await askAnimal(farmer);
  return setState(farmer, 'AWAITING_ANIMAL', { ...(ctx.caseId ? { caseId: ctx.caseId } : {}), pending });
}

/** IDLE + text or audio: open a voice-first case. Ask the animal now, the photo after. */
export async function onVoiceStart(farmer, text) {
  if (!String(text ?? '').trim()) return say(farmer, 'ASK_PHOTO');
  await askAnimal(farmer);
  return setState(farmer, 'AWAITING_ANIMAL', { voice: { problemText: text } });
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
  if (existing.length) {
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
    await giveVerdict(farmer, c, animalType, ctx.pending);
    await askProblem(farmer);
    return setState(farmer, 'AWAITING_PROBLEM', { caseId: String(c._id) });
  }

  if (ctx.voice) {
    const signCategory = signFromText(ctx.voice.problemText);
    const { case: c } = await createCase({ farmer: owner, animalType, animalName, problemText: ctx.voice.problemText, signCategory, reportedBy });
    await scheduleCaseFollowUps(c);
    if (owner.village) await checkVillageAlert({ village: owner.village, signCategory });
    await say(farmer, 'ASK_PHOTO');
    return setState(farmer, 'IDLE', { caseId: String(c._id) });
  }

  await say(farmer, 'ASK_PHOTO');
  return setState(farmer, 'IDLE', {});
}

/** checkMedicine -> Treatment -> vet-reviewed VERDICT_* line as text + voice -> schedule MILK_SAFE. */
export async function giveVerdict(farmer, caseDoc, animalType, { label, match, photoPath }) {
  const v = await checkMedicine(match.saltIds, animalType, match.expiry ?? null);
  const tr = await addTreatment(caseDoc._id, {
    productId: match.productId,
    saltIds: match.saltIds,
    label,
    photoPath,
    verdict: v.verdict,
    reasons: v.reasons,
    waitingDays: v.waitingDays,
  });

  const brand = label?.brand || label?.salt || '';
  const milkDays = v.waitingDays?.milk;
  const eggDays = v.waitingDays?.egg;
  let key = `VERDICT_${v.verdict}`;
  if (v.verdict === VERDICTS.SAFE) {
    // Poultry: tell the egg waiting days when the vet-checked list knows them.
    if (animalType === 'poultry' && typeof eggDays === 'number') key = 'VERDICT_SAFE_EGG';
    else if (!MILK_ANIMALS.includes(animalType)) key = 'VERDICT_SAFE_PLAIN';
    else if (typeof milkDays !== 'number') key = 'VERDICT_SAFE_NO_MILK_DAYS';
  }
  await say(farmer, key, { brand, milkDays, eggDays }, { voice: true });
  if (v.reasons.includes('EXPIRY_UNKNOWN')) await say(farmer, 'EXPIRY_UNKNOWN', {}, { voice: true });

  // Reported by a para-vet: the farmer also gets the verdict on their own phone (SMS / call), in their language.
  if (String(caseDoc.farmer) !== String(farmer._id)) {
    const owner = await Farmer.findById(caseDoc.farmer);
    if (owner) await say(owner, key, { brand, milkDays, eggDays }, { voice: true });
  }

  if (MILK_ANIMALS.includes(animalType)) await scheduleWaitingPeriodEnd(tr);
  return { verdict: v, treatment: tr };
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
  if (c.village) await checkVillageAlert({ village: c.village, signCategory });
  return c;
}
