// Owned by B. Danger escalation, vet referral and case summaries.
// Data goes to a para-vet / vet only with the farmer's recorded consent (safety rule).
import { Farmer, Animal, Case, Treatment, CheckIn } from '../db/models.js';
import { closeCase, maskPhone } from '../db/helpers.js';
import { SAMPLE_PHONE_PREFIX } from '../db/sampleData.js';
import { getSentence } from '../safety/sentences.js';
import { say, sendRaw } from './messages.js';
import { cancelCaseCheckIns } from '../scheduler/jobs.js';
import { requestCallback } from './flows/callback.js';

const fmtDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '-');

/** The farmer's linked para-vet, else any para-vet or vet in the same village. */
export async function findParavet(farmer) {
  if (farmer.linkedParavet) {
    const p = await Farmer.findById(farmer.linkedParavet);
    if (p) return p;
  }
  if (!farmer.village) return null;
  const q = { village: farmer.village, role: { $in: ['paravet', 'vet'] } };
  // Prefer a real para-vet over a sample one (sample phones start with SAMPLE_PHONE_PREFIX).
  return (await Farmer.findOne({ ...q, phone: { $not: new RegExp(`^${SAMPLE_PHONE_PREFIX}`) } }))
    ?? Farmer.findOne(q);
}

/** CASE_SUMMARY in the reader's language. Codes (animal, verdict) stay as codes: no generated wording. */
export async function caseSummaryText(caseId, lang, opts) {
  return (await caseSummary(caseId, lang, opts)).text;
}

/** The summary's text and its variables (the variables fill the SMS template for basic phones). */
export async function caseSummary(caseId, lang, { maskFarmerPhone = false } = {}) {
  const c = await Case.findById(caseId).lean();
  if (!c) return { text: '', vars: {} };
  const [farmer, animal, treatments, checkIns] = await Promise.all([
    Farmer.findById(c.farmer).lean(),
    Animal.findById(c.animal).lean(),
    Treatment.find({ case: c._id }).sort({ givenAt: 1 }).lean(),
    CheckIn.find({ case: c._id, answer: { $ne: null } }).sort({ dueAt: 1 }).lean(),
  ]);
  const last = treatments.at(-1);
  const vars = {
    phone: maskFarmerPhone ? maskPhone(farmer?.phone) : farmer?.phone ?? '-',
    village: c.village ?? '-',
    animal: [animal?.type, animal?.name].filter(Boolean).join(' ') || '-',
    problem: [c.signCategory, c.problemText].filter(Boolean).join(' / ') || '-',
    medicine: treatments.map((tr) => tr.label?.brand || tr.productId || tr.saltIds.join('+')).join(', ') || '-',
    verdict: last?.verdict ?? '-',
    openedOn: fmtDate(c.openedAt),
    checkins: checkIns.map((ci) => `${ci.kind}:${ci.answer}`).join(', ') || '-',
  };
  return { text: getSentence('CASE_SUMMARY', lang, vars), vars };
}

/** Sends the summary to the para-vet if the farmer consented; otherwise a no-details heads-up. */
export async function tellParavet(farmer, caseId, { urgent }) {
  const paravet = await findParavet(farmer);
  if (!paravet) return null;
  const lang = paravet.language || 'hi';
  const village = farmer.village ?? '-';
  try {
    await sendToParavet(paravet, farmer, caseId, { urgent, lang, village });
  } catch (err) {
    // A para-vet who cannot be reached must never stop the farmer's flow (the case still closes, etc.).
    console.error(`[paravet] could not tell ${paravet.phone}`, err.message);
  }
  return paravet;
}

async function sendToParavet(paravet, farmer, caseId, { urgent, lang, village }) {
  if (farmer.consentToShare && caseId) {
    await sendRaw(paravet.phone, await caseSummaryText(caseId, lang));
  } else if (urgent && farmer.consentToShare) {
    // Consent given but no open case to summarise (danger reported before any medicine photo).
    await sendRaw(paravet.phone, getSentence('PARAVET_URGENT', lang, { village, phone: farmer.phone }));
  } else if (urgent) {
    await sendRaw(paravet.phone, getSentence('PARAVET_URGENT_NO_CONSENT', lang, { village }));
  }
}

/** Reported by a para-vet (assisted mode): the farmer who owns the case hears this line too, on their own phone. */
export async function sayToOwner(chatting, caseId, key) {
  const c = caseId ? await Case.findById(caseId, 'farmer').lean() : null;
  if (!c || String(c.farmer) === String(chatting._id)) return;
  const owner = await Farmer.findById(c.farmer);
  if (!owner) return;
  try {
    await say(owner, key, {}, { voice: true });
  } catch (err) {
    console.error(`[owner] could not send ${key} to ${owner.phone}`, err.message);
  }
}

/** The farmer's most recent OPEN case, if any. */
export const latestOpenCase = (farmerId) => Case.findOne({ farmer: farmerId, status: 'OPEN' }).sort({ openedAt: -1 });

/**
 * Danger sign or WORSE: DANGER_CALL_1962 (text + voice), summary to the para-vet,
 * case outcome ESCALATED. Runs whatever else was said.
 */
export async function escalate(farmer, caseId) {
  await say(farmer, 'DANGER_CALL_1962', {}, { voice: true });
  // Use the given case only while it is still open; a closed case keeps its recorded outcome.
  const given = caseId ? await Case.findOne({ _id: caseId, status: 'OPEN' }) : null;
  const c = (given ?? (await latestOpenCase(farmer._id)))?._id;
  await sayToOwner(farmer, c, 'DANGER_CALL_1962');
  await requestCallback(farmer, c, { urgent: true }); // summary + "can you call?" (with consent)
  if (c) {
    await closeCase(c, 'ESCALATED');
    await cancelCaseCheckIns(c);
  }
  return c;
}

/** SAME on day 3 or NO on day 7: SEE_VET + summary to the farmer (to show) and to the vet with consent. */
export async function refer(farmer, caseId) {
  await say(farmer, 'SEE_VET', {}, { voice: true });
  const summary = await caseSummary(caseId, farmer.language || 'hi');
  await sendRaw(farmer.phone, summary.text, { key: 'CASE_SUMMARY', vars: summary.vars });
  await tellParavet(farmer, caseId, { urgent: false });
  await closeCase(caseId, 'REFERRED');
  await cancelCaseCheckIns(caseId);
}

/** No reply after the retry: NO_RESPONSE, tell the para-vet, send nothing more. */
export async function markNoResponse(farmer, caseId) {
  const paravet = await findParavet(farmer);
  if (paravet) {
    try {
      await sendRaw(paravet.phone, getSentence('PARAVET_NO_RESPONSE', paravet.language || 'hi', {
        phone: farmer.consentToShare ? farmer.phone : maskPhone(farmer.phone),
        village: farmer.village ?? '-',
      }));
    } catch (err) {
      console.error(`[paravet] could not tell ${paravet.phone}`, err.message); // the case still closes
    }
  }
  await closeCase(caseId, 'NO_RESPONSE');
  await cancelCaseCheckIns(caseId);
}
