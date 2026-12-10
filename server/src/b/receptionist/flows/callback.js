// Owned by B. Vet call-back: after a RED or AMBER case the bot makes sure a person calls the farmer.
//   1. The para-vet gets the case summary (only with the farmer's consent) and two buttons:
//      "📞 I'll call" / "Can't now".
//   2. "I'll call": the farmer is told a para-vet will call; the vet gets the farmer's number.
//   3. "Can't now", or no tap in 15 minutes: the next para-vet / vet is asked (same village first,
//      then a village within 5 km).
//   4. After 2 vets without a "yes": the case is flagged NO_VET_RESPONSE and the farmer is told to
//      call 1962 (RED) or take the animal to a vet within a day (AMBER).
// Without consent the para-vet only gets the no-details heads-up (tellParavet) and nobody is asked.
import { Farmer, Case } from '../../db/models.js';
import { getSentence } from '../../safety/sentences.js';
import { LIMITS } from '../../../shared/constants.js';
import { say, sendRaw, sendButtonQuestion, loadVillages } from '../messages.js';
import { tellParavet, caseSummaryText } from '../escalate.js';
import { scheduler } from '../../scheduler/agenda.js';
import { SAMPLE_PHONE_PREFIX } from '../../db/sampleData.js';

export const CALLBACK_WAIT_MIN = 15;
export const MAX_VETS = 2;
export const TIMEOUT_JOB = 'vet-callback-timeout';

const VET_ROLES = ['paravet', 'vet'];

function distanceKm(a, b) {
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** Villages within LIMITS.alertRadiusKm of this one (by villages.json coordinates), nearest first. */
function nearbyVillages(name) {
  const all = loadVillages();
  const home = all.find((v) => v.name === name);
  if (!home || home.lat == null) return [];
  return all
    .filter((v) => v.name !== name && v.lat != null)
    .map((v) => ({ name: v.name, km: distanceKm(home, v) }))
    .filter((v) => v.km <= LIMITS.alertRadiusKm)
    .sort((a, b) => a.km - b.km)
    .map((v) => v.name);
}

/** The next para-vet / vet to ask: same village first, then nearby villages. Real phones before sample ones. */
export async function findNextVet(farmer, excludeIds = []) {
  const exclude = excludeIds.map(String);
  for (const village of [farmer.village, ...nearbyVillages(farmer.village)].filter(Boolean)) {
    const vets = await Farmer.find({ village, role: { $in: VET_ROLES } }).lean();
    const free = vets.filter((v) => !exclude.includes(String(v._id)) && String(v._id) !== String(farmer._id));
    const pick = free.find((v) => !v.phone.startsWith(SAMPLE_PHONE_PREFIX)) ?? free[0];
    if (pick) return pick;
  }
  return null;
}

async function ask(vet, caseId) {
  await sendButtonQuestion(vet, 'VETCALL_ASK', [
    { id: `VETCALL_YES_${caseId}`, key: 'BTN_VETCALL_YES' },
    { id: `VETCALL_NO_${caseId}`, key: 'BTN_VETCALL_NO' },
  ]);
  await scheduler.schedule(new Date(Date.now() + CALLBACK_WAIT_MIN * 60 * 1000), TIMEOUT_JOB, { caseId: String(caseId), vetId: String(vet._id) });
}

/**
 * RED or AMBER: tell the para-vet (summary with consent, heads-up without), and with consent ask for a
 * call-back. Returns the para-vet told, or null. Replaces a plain tellParavet for these cases.
 */
export async function requestCallback(farmer, caseId, { urgent }) {
  const paravet = await tellParavet(farmer, caseId, { urgent });
  if (!paravet || !caseId || !farmer.consentToShare) return paravet;
  const c = await Case.findById(caseId, 'callback').lean();
  if (c?.callback?.status === 'WAITING' || c?.callback?.status === 'ACCEPTED') return paravet; // already asked
  await Case.updateOne({ _id: caseId }, { $set: { callback: { status: 'WAITING', urgent, asked: [paravet._id], askedAt: new Date() } } });
  await ask(paravet, caseId);
  return paravet;
}

/** Nobody (more) to ask, or 2 vets did not say yes: flag the case and tell the farmer what to do. */
async function giveUp(c) {
  await Case.updateOne({ _id: c._id }, { $set: { 'callback.status': 'GAVE_UP' }, $addToSet: { flags: 'NO_VET_RESPONSE' } });
  const farmer = await Farmer.findById(c.farmer);
  if (farmer) await say(farmer, c.callback.urgent ? 'VETCALL_NONE_URGENT' : 'VETCALL_NONE_SOON', {}, { voice: true });
}

/** The vet who was asked last said no or did not answer: ask the next one, or give up. */
async function askNext(c) {
  const farmer = await Farmer.findById(c.farmer).lean();
  const asked = c.callback.asked ?? [];
  const next = asked.length < MAX_VETS && farmer ? await findNextVet(farmer, asked) : null;
  if (!next) return giveUp(c);
  await sendRaw(next.phone, await caseSummaryText(c._id, next.language || 'hi'));
  await Case.updateOne({ _id: c._id }, { $push: { 'callback.asked': next._id }, $set: { 'callback.askedAt': new Date() } });
  await ask(next, c._id);
}

const isLastAsked = (c, vetId) => String((c.callback?.asked ?? []).at(-1)) === String(vetId);

/** Any state: a vet tapped VETCALL_YES_<caseId> or VETCALL_NO_<caseId>. */
export async function onVetCallbackButton(vet, id) {
  const m = /^VETCALL_(YES|NO)_([a-f0-9]{24})$/.exec(id);
  const c = m ? await Case.findById(m[2]).lean() : null;
  const lang = vet.language || 'hi';
  if (!c || c.callback?.status !== 'WAITING' || !isLastAsked(c, vet._id)) {
    return sendRaw(vet.phone, getSentence('VETCALL_TAKEN', lang));
  }
  await scheduler.cancel({ name: TIMEOUT_JOB, data: { caseId: String(c._id), vetId: String(vet._id) } });
  if (m[1] === 'NO') return askNext(c);
  await Case.updateOne({ _id: c._id }, { $set: { 'callback.status': 'ACCEPTED', 'callback.by': vet._id, 'callback.at': new Date() } });
  const farmer = await Farmer.findById(c.farmer);
  await sendRaw(vet.phone, getSentence('VETCALL_THANKS', lang, { phone: farmer?.phone ?? '-' }));
  if (farmer) await say(farmer, 'VET_WILL_CALL', {}, { voice: true });
}

/** Job vet-callback-timeout { caseId, vetId }: still no answer from that vet after 15 minutes. */
export async function callbackTimeout({ caseId, vetId }) {
  const c = await Case.findById(caseId).lean();
  if (!c || c.callback?.status !== 'WAITING' || !isLastAsked(c, vetId)) return;
  return askNext(c);
}
