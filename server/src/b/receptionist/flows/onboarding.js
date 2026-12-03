// Owned by B. First contact: language -> village -> consent to share -> ask for a photo.
import { Farmer, Case } from '../../db/models.js';
import { LANGS } from '../../../shared/constants.js';
import { askLanguage, askVillage, askConsent, say, loadVillages } from '../messages.js';
import { setState } from '../state.js';

export async function startOnboarding(farmer) {
  await askLanguage(farmer);
  await setState(farmer, 'IDLE', {});
}

/** Asks the next missing onboarding question, or for a photo when everything is known. */
async function nextStep(farmer) {
  if (!farmer.village) return askVillage(farmer);
  if (farmer.consentToShare === undefined || farmer.consentToShare === null) return askConsent(farmer);
  return say(farmer, 'ASK_PHOTO');
}

export async function onLanguage(farmer, buttonId) {
  const lang = buttonId.slice('LANG_'.length);
  if (!LANGS.includes(lang)) return startOnboarding(farmer);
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
