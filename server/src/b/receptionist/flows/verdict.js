// Owned by B. The medicine verdict: checkMedicine -> Treatment -> vet-reviewed VERDICT_* line (text + voice).
// Its own file so the symptom questions (triage.js) can give the verdict after the questions
// without triage.js and treatment.js importing each other.
import { Farmer, Product } from '../../db/models.js';
import { VERDICTS } from '../../../shared/constants.js';
import { checkMedicine, saltById } from '../../safety/checkMedicine.js';
import { addTreatment } from '../../db/helpers.js';
import { scheduleWaitingPeriodEnd } from '../../scheduler/jobs.js';
import { say, sayPackInfo, sayMedicineInfo } from '../messages.js';

export const MILK_ANIMALS = ['cattle', 'buffalo', 'goat', 'sheep'];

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
  // Not in our list: first what the medicine is (catalogue facts), then "ask a vet" (VERDICT_NOT_IN_LIST).
  if (v.verdict === VERDICTS.NOT_IN_LIST) {
    const product = match.productId ? await Product.findOne({ productId: match.productId }).lean() : null;
    const salts = (match.saltIds ?? []).map(saltById).filter(Boolean);
    await sayMedicineInfo(farmer, { brand, product, salts });
  }
  await say(farmer, key, { brand, milkDays, eggDays }, { voice: true });
  if (v.reasons.includes('EXPIRY_UNKNOWN')) await say(farmer, 'EXPIRY_UNKNOWN', {}, { voice: true });
  // Not in our list, but a pack was read: add what the pack itself says. The verdict stays NOT_IN_LIST,
  // nothing is stored as waiting days, so no milk record can ever come from it.
  if (v.verdict === VERDICTS.NOT_IN_LIST && label && 'milkWithdrawal' in label) await sayPackInfo(farmer, label);

  // Reported by a para-vet: the farmer also gets the verdict on their own phone (SMS / call), in their language.
  if (String(caseDoc.farmer) !== String(farmer._id)) {
    const owner = await Farmer.findById(caseDoc.farmer);
    if (owner) await say(owner, key, { brand, milkDays, eggDays }, { voice: true });
  }

  if (MILK_ANIMALS.includes(animalType)) await scheduleWaitingPeriodEnd(tr);
  return { verdict: v, treatment: tr };
}
