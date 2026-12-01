// Owned by B. The receptionist (PRD section 18): one entry point for every WhatsApp message.
// Order: load farmer -> onboarding taps -> danger words (always first) -> global buttons -> state switch.
import { Farmer, Case } from '../db/models.js';
import { findOrCreateFarmer, saveFarmerLocation } from '../db/helpers.js';
import { downloadMedia, transcribe, checkVillageAlert } from '../../integration/personA.js';
import { findDangerWords, DANGER_SIGN_CATEGORIES } from '../safety/dangerWords.js';
import { SIGN_CATEGORIES } from '../../shared/constants.js';
import { say, askAnimal, askProblem, askOthersSick } from './messages.js';
import { escalate, latestOpenCase } from './escalate.js';
import { setState, ctxOf } from './state.js';
import { signFromText } from './keywords.js';
import { startOnboarding, onLanguage, onVillage, onConsent } from './flows/onboarding.js';
import { onPhoto, onVoiceStart, onAnimal, onMedicineName, setProblem } from './flows/treatment.js';
import { CHECKIN_BUTTONS, onCheckInButton, onCheckInText } from './flows/checkin.js';

/** handleIncoming(msg): sends replies and updates state. Never throws: errors become TRY_AGAIN. */
export async function handleIncoming(msg) {
  let farmer = null;
  try {
    const before = await Farmer.findOne({ phone: msg.from }).lean();
    farmer = await findOrCreateFarmer(msg.from);
    await Farmer.updateOne({ _id: farmer._id }, { $set: { lastInboundAt: new Date() } });
    await route(farmer, msg, { isNew: !before?.lastInboundAt });
  } catch (err) {
    console.error('[handleIncoming]', msg?.from, msg?.type, err);
    if (farmer) {
      try {
        await say(farmer, 'TRY_AGAIN');
      } catch (sendErr) {
        console.error('[handleIncoming] could not send TRY_AGAIN', sendErr.message);
      }
    }
  }
}

async function route(farmer, msg, { isNew }) {
  const id = msg.buttonId ?? '';

  // 1. Onboarding taps work in any state.
  if (id.startsWith('LANG_')) return onLanguage(farmer, id);
  if (id.startsWith('VILLAGE_')) return onVillage(farmer, id);
  if (id.startsWith('CONSENT_')) return onConsent(farmer, id);
  if (isNew) return startOnboarding(farmer);

  // 1b. A shared WhatsApp location: saved on the farmer and their open cases (village map). State unchanged.
  // Needs Person A's parseIncoming to pass { location: { lat, lng } } (proposed contract addition).
  if (msg.location) {
    const ok = await saveFarmerLocation(farmer._id, msg.location);
    return say(farmer, ok ? 'LOCATION_SAVED' : 'ASK_PHOTO');
  }

  // 2. What the farmer said: text body, or the voice note transcribed.
  let said = msg.type === 'text' ? msg.text ?? '' : '';
  if (msg.type === 'audio') {
    const audioPath = await downloadMedia(msg.mediaId);
    said = await transcribe(audioPath, farmer.language || 'hi');
  }

  // 3. Danger words run BEFORE the state switch, so danger always escalates.
  if (said && findDangerWords(said).length) {
    const ctx = ctxOf(farmer);
    await escalate(farmer, ctx.caseId);
    return setState(farmer, 'IDLE', {});
  }

  // 4. Buttons that work in any state.
  if (id === 'OTHERS_SICK') return onOthersSick(farmer);
  if (CHECKIN_BUTTONS[id]) return onCheckInButton(farmer, msg);
  if (msg.type === 'unsupported') return say(farmer, 'ASK_PHOTO');

  // 5. A new photo always starts a treatment check, whatever the state.
  if (msg.type === 'image') return onPhoto(farmer, msg);

  // 6. The state switch.
  switch (farmer.convState) {
    case 'AWAITING_ANIMAL':
      if (id.startsWith('ANIMAL_')) return onAnimal(farmer, id);
      return askAnimal(farmer);

    case 'AWAITING_PROBLEM': {
      let sign = null;
      if (id.startsWith('SIGN_')) sign = id.slice('SIGN_'.length);
      else if (said) sign = signFromText(said);
      if (!SIGN_CATEGORIES.includes(sign)) return askProblem(farmer);
      return onProblem(farmer, sign, said || undefined);
    }

    case 'AWAITING_CHECKIN':
      if (said) return onCheckInText(farmer, said);
      return say(farmer, 'ASK_PHOTO');

    case 'AWAITING_PHOTO_RETRY':
      // "Send a clearer photo, or say the medicine name": a reply in words is the name.
      if (said) return onMedicineName(farmer, said);
      return say(farmer, 'ASK_PHOTO');

    case 'IDLE':
    default:
      if (said) return onVoiceStart(farmer, said);
      if (msg.type === 'audio') return say(farmer, 'ASK_PHOTO'); // nothing was heard
      return say(farmer, 'ASK_PHOTO');
  }
}

async function onProblem(farmer, sign, text) {
  const c = await setProblem(farmer, sign, text);
  if (!c) return;
  if (DANGER_SIGN_CATEGORIES.includes(sign)) {
    await escalate(farmer, c._id);
    return setState(farmer, 'IDLE', {});
  }
  await askOthersSick(farmer);
  return setState(farmer, 'IDLE', { caseId: String(c._id) });
}

/** Any state + OTHERS_SICK: flag the village alert at once. State unchanged. */
async function onOthersSick(farmer) {
  const ctx = ctxOf(farmer);
  const c = (ctx.caseId && (await Case.findById(ctx.caseId))) || (await latestOpenCase(farmer._id));
  const village = c?.village ?? farmer.village;
  if (village) {
    await checkVillageAlert({ village, signCategory: c?.signCategory ?? 'OTHER', force: true });
  }
  return say(farmer, 'OTHERS_SICK_NOTED');
}
