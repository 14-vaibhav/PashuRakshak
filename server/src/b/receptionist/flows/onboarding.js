// Owned by B. First contact: language -> village -> consent to share -> "which animal is sick?".
import { Farmer, Case, FARMER_LANGS } from '../../db/models.js';
import { LANGS } from '../../../shared/constants.js';
import { askLanguage, askVillage, askConsent, askAnimal, loadVillages } from '../messages.js';
import { setState, ctxOf } from '../state.js';

export async function startOnboarding(farmer) {
  await askLanguage(farmer);
  await setState(farmer, 'IDLE', {});
}

/** Asks the next missing onboarding question, or which animal is sick when everything is known. */
async function nextStep(farmer) {
  if (!farmer.village) return askVillage(farmer);
  if (farmer.consentToShare === undefined || farmer.consentToShare === null) return askConsent(farmer);
  // Signed up after a reminder: handleIncoming now answers the message they sent before it.
  if (farmer.convState === 'IDLE' && ctxOf(farmer).held) return undefined;
  // Signed up: straight to "which animal is sick?", then the problem list. A photo still works any time.
  await askAnimal(farmer, 'START_ASK_ANIMAL');
  return setState(farmer, 'AWAITING_ANIMAL', { start: true });
}

/** A farmer using WhatsApp themselves whose village or consent answer is still missing. */
export const needsSignUp = (f) =>
  f.role === 'farmer' && !f.onboardedBy && ['whatsapp', 'web'].includes(f.channel ?? 'whatsapp')
  && (!f.village || f.consentToShare === undefined || f.consentToShare === null);

/** Asks the missing sign-up question again (from the language, when the village is missing too). */
export const askSignUpAgain = (f) => (f.village ? askConsent(f) : askLanguage(f));

export async function onLanguage(farmer, buttonId) {
  const lang = buttonId.slice('LANG_'.length);
  // English only on the website chat (FARMER_LANGS); WhatsApp keeps the shared LANGS (Hindi, Kannada).
  if (!(farmer.channel === 'web' ? FARMER_LANGS : LANGS).includes(lang)) return startOnboarding(farmer);
  await Farmer.updateOne({ _id: farmer._id }, { $set: { language: lang } });
  farmer.language = lang;
  return nextStep(farmer);
}

export async function onVillage(farmer, buttonId) {
  const name = buttonId.slice('VILLAGE_'.length);
  if (!loadVillages().some((v) => v.name === name)) return askVillage(farmer);
  await Farmer.updateOne({ _id: farmer._id }, { $set: { village: name } });
  farmer.village = name;
  return nextStep(farmer);
}

/** Consent is recorded on the farmer, and on any open case (consentRecordedAt). */
export async function onConsent(farmer, buttonId) {
  const yes = buttonId === 'CONSENT_YES';
  const at = new Date();
  await Farmer.updateOne({ _id: farmer._id }, { $set: { consentToShare: yes, consentAt: at } });
  farmer.consentToShare = yes;
  farmer.consentAt = at;
  if (yes) {
    await Case.updateMany({ farmer: farmer._id, status: 'OPEN', consentRecordedAt: null }, { $set: { consentRecordedAt: at } });
  }
  return nextStep(farmer);
}
