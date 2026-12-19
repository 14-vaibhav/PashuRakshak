// Owned by B. The medicine verdict: checkMedicine -> Treatment -> vet-reviewed VERDICT_* line (text + voice).
// Its own file so the symptom questions (triage.js) can give the verdict after the questions
// without triage.js and treatment.js importing each other.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../../shared/config.js';
import { Farmer, Product } from '../../db/models.js';
import { VERDICTS } from '../../../shared/constants.js';
import { checkMedicine, checkBeforeAnimal, saltById } from '../../safety/checkMedicine.js';
import { addTreatment } from '../../db/helpers.js';
import { scheduleWaitingPeriodEnd } from '../../scheduler/jobs.js';
import { say, sayPackInfo, sayMedicineInfo } from '../messages.js';

export const MILK_ANIMALS = ['cattle', 'buffalo', 'goat', 'sheep'];

// The company's own words per product (built by scripts/fetch-product-info.js). Missing file = none.
let productInfo = null;
export function companyInfo(productId) {
  if (!productInfo) {
    const file = path.join(config.paths.data, 'product-info.json');
    productInfo = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).products ?? {} : {};
  }
  return productInfo[productId] ?? null;
}

/** The answer about one medicine: the card (not in our list only), the VERDICT_* line, expiry and the pack's words. */
async function sayVerdict(farmer, v, key, { label, match }) {
  const brand = label?.brand || label?.salt || '';
  // Not in our list: first what the medicine is (catalogue facts), then "ask a vet" (VERDICT_NOT_IN_LIST).
  if (v.verdict === VERDICTS.NOT_IN_LIST) {
    const product = match.productId ? await Product.findOne({ productId: match.productId }).lean() : null;
    const salts = (match.saltIds ?? []).map(saltById);
    await sayMedicineInfo(farmer, {
      brand,
      product,
      salts: salts.filter(Boolean),
      info: match.productId ? companyInfo(match.productId) : null,
      notBanned: salts.length > 0 && salts.every((s) => s && s.banned !== true),
      expiry: match.expiry ?? null, // an expired one never gets here: its verdict is EXPIRED
    });
  }
  await say(farmer, key, { brand, milkDays: v.waitingDays?.milk, eggDays: v.waitingDays?.egg }, { voice: true });
  if (v.reasons.includes('EXPIRY_UNKNOWN')) await say(farmer, 'EXPIRY_UNKNOWN', {}, { voice: true });
  // Not in our list, but a pack was read: add what the pack itself says. The verdict stays NOT_IN_LIST,
  // nothing is stored as waiting days, so no milk record can ever come from it.
  if (v.verdict === VERDICTS.NOT_IN_LIST && label && 'milkWithdrawal' in label) await sayPackInfo(farmer, label);
}

/**
 * Right after the photo (or name): a banned or expired medicine is stopped at once, before any question,
 * and an unchecked one is explained. Returns the verdict told, or null when it depends on the animal.
 * Nothing is stored here: the treatment is saved with its case (giveVerdict).
 */
export async function tellMedicineFirst(farmer, { label, match }) {
  const v = await checkBeforeAnimal(match.saltIds, match.expiry ?? null);
  if (!v) return null;
  await sayVerdict(farmer, v, `VERDICT_${v.verdict}`, { label, match });
  return v.verdict;
}

/** checkMedicine -> Treatment -> vet-reviewed VERDICT_* line as text + voice -> schedule MILK_SAFE. */
export async function giveVerdict(farmer, caseDoc, animalType, { label, match, photoPath, told }) {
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
  // Already told right after the photo (tellMedicineFirst): do not repeat it, unless the answer changed.
  if (told !== v.verdict) await sayVerdict(farmer, v, key, { label, match });
  // A medicine that may be given (allowed, or not in our list): when to stop waiting and see a vet.
  // Matches the follow-ups: day 1 and day 3 check-ins; "same" or "worse" on day 3 means a vet.
  if (v.verdict === VERDICTS.SAFE || v.verdict === VERDICTS.NOT_IN_LIST) await say(farmer, 'MED_NO_CHANGE_VET', {}, { voice: true });

  // Reported by a para-vet: the farmer also gets the verdict on their own phone (SMS / call), in their language.
  if (String(caseDoc.farmer) !== String(farmer._id)) {
    const owner = await Farmer.findById(caseDoc.farmer);
    if (owner) await say(owner, key, { brand, milkDays, eggDays }, { voice: true });
  }

  if (MILK_ANIMALS.includes(animalType)) await scheduleWaitingPeriodEnd(tr);
  return { verdict: v, treatment: tr };
}
