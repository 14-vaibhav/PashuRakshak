// Owned by B. The receptionist (PRD section 18): one entry point for every WhatsApp message.
// Order: load farmer -> onboarding taps -> danger words (always first) -> global buttons -> state switch.
import { Farmer, Case, Message } from '../db/models.js';
import { findOrCreateFarmer, saveFarmerLocation } from '../db/helpers.js';
import { downloadMedia, transcribe } from '../../integration/personA.js';
import { findDangerWords, DANGER_GROUP_SIGN } from '../safety/dangerWords.js';
import { SIGN_CATEGORIES } from '../../shared/constants.js';
import { say, askAnimal, askProblem, askEmergency, askLanguage, withVoiceLast } from './messages.js';
import { escalate, latestOpenCase } from './escalate.js';
import { setState, ctxOf, isStale, STALE_AFTER_MIN } from './state.js';
import { signFromText, yesNoFromText, isRestart, deniesBlood, isLanguageChange } from './keywords.js';
import { startOnboarding, onLanguage, onVillage, onConsent, needsSignUp, askSignUpAgain } from './flows/onboarding.js';
import { onPhoto, onVoiceStart, onAnimal, onAnimalPick, onAnimalSick, onMedicineName, onNoMedicine, setProblem, onEmergencyNoAnimal } from './flows/treatment.js';
import { onDoses, onDoseGap } from './flows/followup.js';
import { afterProblem, onTriageReply, dangerStop, emergencyFirstAid } from './flows/triage.js';
import { raiseVillageAlert } from './flows/villageAlert.js';
import { onVetCallbackButton } from './flows/callback.js';
import { CHECKIN_BUTTONS, onCheckInButton, onCheckInText } from './flows/checkin.js';
import { isParavet, parseAssistedCommand, onRegisterFarmer, onProxyConsent, onDone, findRelayedFarmer } from './flows/assisted.js';
import { parseVerify, replyVerify } from './flows/verify.js';

// One message at a time per phone: a button tapped twice quickly must not run twice on the old state
// (it would open two cases). Other farmers are never held up.
const busy = new Map(); // phone -> the promise of the last message

/** handleIncoming(msg): sends replies and updates state. Never throws: errors become TRY_AGAIN. */
export function handleIncoming(msg) {
  const phone = String(msg.from);
  const run = (busy.get(phone) ?? Promise.resolve()).then(() => handleOne(msg));
  busy.set(phone, run);
  return run.finally(() => {
    if (busy.get(phone) === run) busy.delete(phone);
  });
}

async function handleOne(msg) {
  let farmer = null;
  try {
    // 0. "VERIFY <code>": a dairy checking a clean-milk proof from any phone. No farmer record, no sign-up.
    const verifyArg = msg.type === 'text' ? parseVerify(msg.text) : null;
    if (verifyArg !== null) {
      await Message.create({ phone: String(msg.from), direction: 'in', kind: 'text', text: msg.text, waMessageId: msg.id }).catch(() => {});
      await replyVerify(msg.from, verifyArg);
      return;
    }

    const before = await Farmer.findOne({ phone: msg.from }).lean();
    farmer = await findOrCreateFarmer(msg.from);
    const receivedAt = new Date();
    await Farmer.updateOne({ _id: farmer._id }, { $set: { lastInboundAt: receivedAt } });
    farmer.lastInboundAt = receivedAt; // an emergency records how fast help went out (escalate.js)
    const logged = await logIn(farmer, msg);
    // Sign-up questions only for a genuinely new farmer. Already set up: a farmer a para-vet registered
    // (assisted mode), and a para-vet / vet registered in advance (they may never have messaged before).
    const preRegistered = before?.onboardedBy || (before && before.role !== 'farmer' && before.village);
    const isNew = !before?.lastInboundAt && !preRegistered;
    // Silent for over 15 minutes mid-question: drop the old question, so this message starts fresh.
    if (isStale(farmer, before?.lastInboundAt)) {
      console.log(`[chat] ${farmer.phone}: ${farmer.convState} dropped after more than 15 min of silence`);
      await setState(farmer, 'IDLE', {});
    }
    await route(farmer, msg, { isNew, logged });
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

/** Logs the incoming message for the dashboard's live chat. Never throws. */
async function logIn(farmer, msg) {
  try {
    return await Message.create({
      phone: String(msg.from),
      farmer: farmer._id,
      direction: 'in',
      kind: msg.location ? 'location' : msg.type,
      text: msg.location ? `Shared location ${msg.location.lat}, ${msg.location.lng}`
        : msg.relayedBy ? `${msg.text} (answered through para-vet ••••${String(msg.relayedBy).slice(-4)})` : msg.text,
      options: msg.buttonId ? [{ id: msg.buttonId, title: msg.text ?? msg.buttonId }] : [],
      waMessageId: msg.id, // server time (the default) keeps in and out messages in one consistent order
    });
  } catch (err) {
    console.error('[message log]', err.message);
    return null;
  }
}

/** A voice note -> text (one download, one transcription). The message log keeps what was heard. */
async function hear(farmer, msg, logged) {
  const audioPath = await downloadMedia(msg.mediaId);
  const said = await transcribe(audioPath, farmer.language || 'hi');
  if (logged) await Message.updateOne({ _id: logged._id }, { $set: { text: said || '(nothing was heard)' } }).catch(() => {});
  return said;
}

async function route(farmer, msg, { isNew, logged }) {
  let id = msg.buttonId ?? '';
  if (id && farmer.lastOptions?.length) {
    // A real tap answers the question too: forget its options so a later "2" cannot mean an old question.
    await Farmer.updateOne({ _id: farmer._id }, { $unset: { lastOptions: 1 } });
    farmer.lastOptions = undefined;
  }

  // 0. A number reply ("2") means option 2 of the last question we sent. This is what makes every
  // question work without buttons: basic phones (SMS), keypad answers on a call, or a typed WhatsApp reply.
  if (!id && msg.type === 'text') {
    const n = /^\s*(\d{1,2})\s*$/.exec(msg.text ?? '');
    const opt = n && farmer.lastOptions?.[Number(n[1]) - 1];
    if (opt) {
      id = opt;
      msg = { ...msg, type: 'button', buttonId: opt };
      await Farmer.updateOne({ _id: farmer._id }, { $unset: { lastOptions: 1 } });
      farmer.lastOptions = undefined;
    }
  }

  // 1. Onboarding taps work in any state.
  const signUp = id.startsWith('LANG_') ? onLanguage : id.startsWith('VILLAGE_') ? onVillage : id.startsWith('CONSENT_') ? onConsent : null;
  if (signUp) {
    await signUp(farmer, id);
    const { held, ...ctx } = ctxOf(farmer);
    if (!held || needsSignUp(farmer) || farmer.convState !== 'IDLE') return undefined;
    // Sign-up is done: now answer the message they sent before it.
    await setState(farmer, 'IDLE', ctx);
    return route(farmer, { ...msg, ...held, buttonId: undefined }, { isNew: false });
  }
  if (isNew) {
    // An emergency in the very first message is never held up by sign-up: help first, then the language.
    // A first voice note is transcribed (once) and checked too; if that fails, sign-up simply goes on.
    let firstSaid = msg.type === 'text' || msg.type === 'image' ? msg.text ?? '' : '';
    if (msg.type === 'audio') {
      try {
        firstSaid = await hear(farmer, msg, logged);
      } catch (err) {
        console.error('[first voice note]', err.message);
      }
    }
    const first = firstSaid ? findDangerWords(firstSaid) : [];
    if (first.length) {
      const sign = first.map((g) => DANGER_GROUP_SIGN[g]).find(Boolean) ?? 'OTHER';
      await withVoiceLast(async () => {
        await emergencyFirstAid(farmer, sign, { text: firstSaid });
        await escalate(farmer);
      });
    }
    return startOnboarding(farmer);
  }

  // 1a. A para-vet / vet answering "can you call this farmer?" (flows/callback.js), in any state.
  if (id.startsWith('VETCALL_')) return onVetCallbackButton(farmer, id);

  // 1b. Assisted mode: a para-vet reporting for a farmer without a smartphone.
  if (id.startsWith('PROXY_CONSENT_')) return onProxyConsent(farmer, id);
  if (isParavet(farmer) && msg.type === 'text') {
    const cmd = parseAssistedCommand(msg.text);
    if (cmd?.cmd === 'FARMER') return onRegisterFarmer(farmer, cmd.phone, cmd.mode);
    if (cmd?.cmd === 'DONE') return onDone(farmer);
    if (cmd?.cmd === 'FOR') {
      const target = await findRelayedFarmer(farmer, cmd.digits);
      if (!target) return say(farmer, 'PROXY_NOT_FOUND', { digits: cmd.digits });
      // Processed exactly as if the farmer had sent it: danger words, check-in answers, everything.
      // handleOne, not handleIncoming: never wait on another phone's queue from inside this one.
      return handleOne({ from: target.phone, id: `${msg.id}:for`, timestamp: msg.timestamp, type: 'text', text: cmd.reply, relayedBy: farmer.phone });
    }
  }

  // 1a1. "bhasha" / "language": the language buttons again, from any step. The tap saves the new
  // language (flows/onboarding.js) and goes on to "which animal is sick?". Open cases stay open.
  if (msg.type === 'text' && isLanguageChange(msg.text)) {
    await askLanguage(farmer);
    return setState(farmer, 'IDLE', {});
  }

  // 1a2. "naya" / "restart": start over from any step. Open cases stay open (their check-ins still come).
  if (msg.type === 'text' && isRestart(msg.text)) {
    await say(farmer, 'RESTARTED');
    await askAnimal(farmer, 'START_ASK_ANIMAL');
    return setState(farmer, 'AWAITING_ANIMAL', { start: true });
  }

  // 1b. A shared WhatsApp location: saved on the farmer and their open cases (village map). State unchanged.
  // Needs Person A's parseIncoming to pass { location: { lat, lng } } (proposed contract addition).
  if (msg.location) {
    const ok = await saveFarmerLocation(farmer._id, msg.location);
    return say(farmer, ok ? 'LOCATION_SAVED' : 'ASK_PHOTO');
  }

  // 2. What the farmer said: text body, a photo's caption, or the voice note transcribed.
  let said = msg.type === 'text' || msg.type === 'image' ? msg.text ?? '' : '';
  if (msg.type === 'audio') said = await hear(farmer, msg, logged);

  // 3. Danger words run BEFORE the state switch, so danger always escalates.
  // Only exception: "no blood" as the answer to our own question about blood.
  let danger = said ? findDangerWords(said) : [];
  const asked = farmer.convState === 'AWAITING_TRIAGE' ? ctxOf(farmer).triage?.queue?.[0] : null;
  if (['DUNG_BLOOD', 'MILK_CLOTS'].includes(asked) && deniesBlood(said)) danger = danger.filter((g) => g !== 'BLEEDING');
  if (danger.length) {
    const ctx = ctxOf(farmer);
    // A medicine photo still waiting for its verdict (mid-questions): first aid, the verdict, then 1962.
    const dangerSign = danger.map((g) => DANGER_GROUP_SIGN[g]).find(Boolean);
    const open = ctx.pending && ctx.caseId ? await Case.findOne({ _id: ctx.caseId, status: 'OPEN' }) : null;
    if (open) return dangerStop(farmer, open, dangerSign ?? open.signCategory ?? 'OTHER', ctx.pending);
    // A case open in this chat (animal known): first aid for it, then 1962 + para-vet. Recorded on the case
    // (escalate closes it), so the dashboard shows what was sent.
    const inChat = ctx.caseId ? await Case.findOne({ _id: ctx.caseId, status: 'OPEN' }, '_id').lean() : null;
    if (inChat) {
      await Case.updateOne({ _id: inChat._id }, { $set: { triageLevel: 'RED' } });
      return withVoiceLast(async () => {
        await emergencyFirstAid(farmer, dangerSign ?? 'OTHER', { caseId: inChat._id, text: said });
        await setState(farmer, 'IDLE', {});
        await escalate(farmer, inChat._id);
      });
    }
    // Animal not known: one tap for it, then first aid for that animal, then 1962 (flows/treatment.js).
    // Any reply that is not an animal gets the same help at once (onEmergencyNoAnimal).
    await askAnimal(farmer, 'EMERGENCY_ASK_ANIMAL');
    return setState(farmer, 'AWAITING_ANIMAL', { emergency: { sign: dangerSign ?? 'OTHER', text: said } });
  }

  // 4. Buttons that work in any state.
  if (id === 'OTHERS_SICK') return onOthersSick(farmer);
  if (id.startsWith('DOSES_')) return onDoses(farmer, id);
  if (id.startsWith('DOSEGAP_')) return onDoseGap(farmer, id);
  if (CHECKIN_BUTTONS[id]) return onCheckInButton(farmer, msg);
  if (msg.type === 'unsupported') return say(farmer, 'ASK_PHOTO');

  // 4b. Sign-up was skipped (no village / consent answer): ask again and keep this message for after it.
  // Asked once, never a wall: if they write again instead of answering, they are helped anyway,
  // with both messages together (a photo and "fever" sent one after the other are one problem).
  if (!id && farmer.convState === 'IDLE' && needsSignUp(farmer) && (said || msg.type === 'image')) {
    const { held, ...ctx } = ctxOf(farmer);
    if (!held) {
      await setState(farmer, 'IDLE', { ...ctx, held: { ...(msg.type === 'image' ? { type: 'image', mediaId: msg.mediaId, text: msg.text } : { type: 'text', text: said }), at: Date.now() } });
      return askSignUpAgain(farmer);
    }
    await setState(farmer, 'IDLE', ctx);
    // Only a recent one: an old photo must never be mixed into a new problem.
    if (Date.now() - held.at <= STALE_AFTER_MIN * 60 * 1000) {
      said = [held.text, said].filter(Boolean).join('. ');
      const photo = [msg, held].find((m) => m.type === 'image'); // two photos: the newer one
      msg = photo ? { ...msg, type: 'image', mediaId: photo.mediaId, text: said } : { ...msg, type: 'text', text: said };
    }
  }

  // 5. A new photo always starts a treatment check, whatever the state.
  if (msg.type === 'image') return onPhoto(farmer, msg);

  // 6. The state switch.
  switch (farmer.convState) {
    case 'AWAITING_TRIAGE':
      return onTriageReply(farmer, { id, said });

    case 'AWAITING_ANIMAL':
      if (ctxOf(farmer).askSick && !id.startsWith('ANIMAL')) return onAnimalSick(farmer, { id, said });
      if (id.startsWith('ANIMAL_')) return onAnimal(farmer, id);
      if (id.startsWith('ANIMALPICK_')) return onAnimalPick(farmer, id);
      if (ctxOf(farmer).emergency) return onEmergencyNoAnimal(farmer); // never hold up emergency help
      if (said && !ctxOf(farmer).voice && !ctxOf(farmer).pending) return onVoiceStart(farmer, said); // keep their words
      return askAnimal(farmer, ctxOf(farmer).start ? 'START_ASK_ANIMAL' : 'ASK_ANIMAL');

    case 'AWAITING_PROBLEM': {
      if (id.startsWith('ANIMAL_') || id.startsWith('ANIMALPICK_')) return undefined; // the animal was already chosen
      let sign = null;
      if (id === 'SIGN_EMERGENCY') return askEmergency(farmer); // state unchanged: the next tap is the sign
      if (id.startsWith('SIGN_')) sign = id.slice('SIGN_'.length);
      else if (said) sign = signFromText(said);
      if (!SIGN_CATEGORIES.includes(sign)) return askProblem(farmer);
      return onProblem(farmer, sign, said || undefined);
    }

    case 'AWAITING_CHECKIN':
      if (said) return onCheckInText(farmer, said);
      return say(farmer, 'ASK_PHOTO');

    case 'AWAITING_PHOTO_RETRY':
      // Asked for the medicine given (problem told first): "No medicine" / "no" goes on without one.
      if (ctxOf(farmer).medicineFirst && (id === 'NO_MEDICINE' || (said && yesNoFromText(said) === 'NO'))) return onNoMedicine(farmer);
      // "Send a clearer photo, or say the medicine name": a reply in words is the name.
      if (said) return onMedicineName(farmer, said);
      return say(farmer, 'ASK_PHOTO');

    case 'IDLE':
    default:
      // "Is an animal sick now?" tapped late (the question was dropped): still understood.
      if (id === 'SICK_YES') return onVoiceStart(farmer, 'hi');
      if (id === 'SICK_NO') return say(farmer, 'MED_CHECK_DONE');
      if (said) return onVoiceStart(farmer, said);
      if (msg.type === 'audio') return say(farmer, 'ASK_PHOTO'); // nothing was heard
      return say(farmer, 'ASK_PHOTO');
  }
}

async function onProblem(farmer, sign, text) {
  const { pending, noMedicine } = ctxOf(farmer); // a medicine waiting for its verdict / none was given
  const c = await setProblem(farmer, sign, text);
  if (!c) return;
  // Danger sign: escalate now. Otherwise the symptom questions (flows/triage.js), then first aid,
  // then how many doses the treater said (dose reminders), then "are others sick?".
  return afterProblem(farmer, c, sign, { pending, noMedicine });
}

/** Any state + OTHERS_SICK: flag the village alert at once. State unchanged. */
async function onOthersSick(farmer) {
  const ctx = ctxOf(farmer);
  const c = (ctx.caseId && (await Case.findById(ctx.caseId))) || (await latestOpenCase(farmer._id));
  const village = c?.village ?? farmer.village;
  if (village) {
    await raiseVillageAlert({ village, signCategory: c?.signCategory ?? 'OTHER', force: true });
  }
  return say(farmer, 'OTHERS_SICK_NOTED');
}
