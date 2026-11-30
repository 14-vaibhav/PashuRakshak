// Owned by B. How B talks to farmers. Every line comes from getSentence (vet-reviewed sentences.json).
// Every voice reply is also sent as text FIRST, so a failed voice note still leaves the answer on screen.
import fs from 'node:fs';
import path from 'node:path';
import { sendText, sendButtons, sendList, sendAudio, speak } from '../../integration/personA.js';
import { getSentence } from '../safety/sentences.js';
import { ANIMALS, SIGN_CATEGORIES, LIMITS } from '../../shared/constants.js';
import { config } from '../../shared/config.js';

const t = (farmer, key, vars) => getSentence(key, farmer.language || 'hi', vars);
const clip = (s, n) => (s.length > n ? s.slice(0, n) : s);

/** Text, then (optionally) the same text as a voice note. Voice failures are logged, never thrown. */
export async function say(farmer, key, vars = {}, { voice = false } = {}) {
  const text = t(farmer, key, vars);
  await sendText(farmer.phone, text);
  if (voice) {
    try {
      const file = await speak(text, farmer.language || 'hi');
      await sendAudio(farmer.phone, file);
    } catch (err) {
      console.error(`[voice] ${key} to ${farmer.phone} failed; text was sent`, err.message);
    }
  }
  return text;
}

/** Sends already-built text (e.g. a case summary) to any phone. */
export const sendRaw = (phone, text) => sendText(phone, text);

export const askLanguage = (farmer) =>
  sendButtons(farmer.phone, getSentence('ASK_LANGUAGE', 'hi'), [
    { id: 'LANG_hi', title: 'हिन्दी' },
    { id: 'LANG_kn', title: 'ಕನ್ನಡ' },
  ]);

let villages = null;
export function loadVillages() {
  if (!villages) {
    const file = path.join(config.paths.data, 'villages.json');
    villages = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  }
  return villages;
}

export const askVillage = (farmer) =>
  sendList(
    farmer.phone,
    t(farmer, 'ASK_VILLAGE'),
    t(farmer, 'BTN_CHOOSE'),
    loadVillages().slice(0, LIMITS.listRowsMax).map((v) => ({
      id: `VILLAGE_${v.name}`,
      title: clip(v.name, LIMITS.listRowTitleMax),
      description: v.district,
    })),
  );

export const askConsent = (farmer) =>
  sendButtons(farmer.phone, t(farmer, 'ASK_CONSENT'), [
    { id: 'CONSENT_YES', title: clip(t(farmer, 'BTN_YES'), LIMITS.buttonTitleMax) },
    { id: 'CONSENT_NO', title: clip(t(farmer, 'BTN_NO'), LIMITS.buttonTitleMax) },
  ]);

export const askAnimal = (farmer) =>
  sendList(
    farmer.phone,
    t(farmer, 'ASK_ANIMAL'),
    t(farmer, 'BTN_CHOOSE'),
    ANIMALS.map((a) => ({ id: `ANIMAL_${a}`, title: clip(t(farmer, `ANIMAL_${a}`), LIMITS.listRowTitleMax) })),
  );

export const askProblem = (farmer) =>
  sendList(
    farmer.phone,
    t(farmer, 'ASK_PROBLEM'),
    t(farmer, 'BTN_CHOOSE'),
    SIGN_CATEGORIES.map((s) => ({ id: `SIGN_${s}`, title: clip(t(farmer, `SIGN_${s}`), LIMITS.listRowTitleMax) })),
  );

export const askOthersSick = (farmer) =>
  sendButtons(farmer.phone, t(farmer, 'ASK_OTHERS_SICK'), [
    { id: 'OTHERS_SICK', title: clip(t(farmer, 'BTN_OTHERS_SICK'), LIMITS.buttonTitleMax) },
  ]);

const betterSameWorse = (farmer) => [
  { id: 'CHECKIN_BETTER', title: clip(t(farmer, 'BTN_BETTER'), LIMITS.buttonTitleMax) },
  { id: 'CHECKIN_SAME', title: clip(t(farmer, 'BTN_SAME'), LIMITS.buttonTitleMax) },
  { id: 'CHECKIN_WORSE', title: clip(t(farmer, 'BTN_WORSE'), LIMITS.buttonTitleMax) },
];

/** Sends the question for a CheckIn kind, as text + voice + buttons. */
export async function sendCheckInQuestion(farmer, kind, vars = {}) {
  const lang = farmer.language || 'hi';
  if (kind === 'DAY1' || kind === 'DAY3') {
    const key = kind === 'DAY1' ? 'CHECKIN_DAY1' : 'CHECKIN_DAY3';
    await voiceOnly(farmer, key, vars);
    return sendButtons(farmer.phone, getSentence(key, lang, vars), betterSameWorse(farmer));
  }
  if (kind === 'DAY7') {
    await voiceOnly(farmer, 'CHECKIN_DAY7', vars);
    return sendButtons(farmer.phone, getSentence('CHECKIN_DAY7', lang, vars), [
      { id: 'DAY7_YES', title: clip(t(farmer, 'BTN_YES'), LIMITS.buttonTitleMax) },
      { id: 'DAY7_NO', title: clip(t(farmer, 'BTN_NO'), LIMITS.buttonTitleMax) },
    ]);
  }
  if (kind === 'DOSE') {
    return sendButtons(farmer.phone, getSentence('DOSE_REMINDER', lang, vars), [
      { id: 'DOSE_GIVEN', title: clip(t(farmer, 'BTN_DOSE_GIVEN'), LIMITS.buttonTitleMax) },
    ]);
  }
  throw new Error(`No question for check-in kind ${kind}`);
}

// The button message carries the text; this adds the spoken version.
async function voiceOnly(farmer, key, vars) {
  try {
    const file = await speak(getSentence(key, farmer.language || 'hi', vars), farmer.language || 'hi');
    await sendAudio(farmer.phone, file);
  } catch (err) {
    console.error(`[voice] ${key} to ${farmer.phone} failed`, err.message);
  }
}
