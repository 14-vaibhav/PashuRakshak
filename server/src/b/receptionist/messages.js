// Owned by B. How B talks to farmers. Every line comes from getSentence (vet-reviewed sentences.json).
// Every voice reply is also sent as text FIRST, so a failed voice note still leaves the answer on screen.
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import * as A from '../../integration/personA.js';
import { getSentence, bilingual, bilingualTitle } from '../safety/sentences.js';
import { Message, Farmer } from '../db/models.js';
import { ANIMALS, MAIN_PROBLEMS, EMERGENCY_SIGNS, LIMITS } from '../../shared/constants.js';
import { config } from '../../shared/config.js';

const { speak } = A;

// ---------------------------------------------------------------------------------------------------
// Channel layer. Every outgoing message goes through the four wrappers below. They:
//  1. remember the option ids of a question, so a reply "2" works on ANY phone (no buttons needed);
//  2. pick the channel: smartphone -> WhatsApp (buttons, lists, voice notes); basic phone -> SMS with
//     numbered options; voice-call farmer -> a call (spoken question) plus the SMS;
//  3. fall back, while no SMS / call provider is connected, to relaying the message through the farmer's
//     para-vet on WhatsApp ("For farmer ••••3210: ..."), who answers for them with "FOR 3210 2";
//  4. log every message for the dashboard's live chat. A logging failure never stops a message.
// ---------------------------------------------------------------------------------------------------

// Basic-phone transport: Person A's optional sendSms / placeCall (null until a provider is connected).
// Tests can swap it with useBasicPhoneTransport().
let basic = { sendSms: A.sendSms, placeCall: A.placeCall };
export function useBasicPhoneTransport(t) {
  basic = t ?? { sendSms: A.sendSms, placeCall: A.placeCall };
}

async function logOut(to, kind, text, options, waMessageId) {
  try {
    await Message.create({ phone: String(to), direction: 'out', kind, text, options, waMessageId });
  } catch (err) {
    console.error('[message log]', err.message);
  }
}

const recipient = (to) =>
  Farmer.findOne({ phone: String(to) }, 'phone channel language linkedParavet').lean();

async function rememberOptions(to, options) {
  await Farmer.updateOne({ phone: String(to) }, { $set: { lastOptions: options.map((o) => o.id) } }).catch(() => {});
}

const isBasic = (r) => r && (r.channel === 'sms' || r.channel === 'ivr');
// Website chat: nothing goes to WhatsApp. The message log IS the delivery: the website reads it
// (api/webchat.js) and the browser reads replies aloud, so no voice notes are made.
const isWeb = (r) => r?.channel === 'web';
const webId = () => `web-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** A question as plain text: "Which animal?\n1 - Cow\n2 - Buffalo\n...\nReply with the number." */
function numbered(text, options, lang) {
  // Titles like "1 Better" already carry a number: drop it, so the line reads "1 - Better", not "1 - 1 Better".
  const title = (o) => String(o.title).replace(/^\d+[\s.)-]*/, '');
  return [text, ...options.map((o, i) => `${i + 1} - ${title(o)}`), getSentence('REPLY_WITH_NUMBER', lang)].join('\n');
}

/**
 * Sends text to a basic-phone farmer: SMS when it can be sent, otherwise relayed through their para-vet.
 * meta = { key, vars }: which sentence this is, so the SMS sender can use its DLT-registered template.
 * SMS is skipped (and the relay used) when no provider is set up, the sentence has no template yet,
 * or the provider fails. The farmer still gets the message either way.
 */
const smsSkipNoted = new Set();
async function deliverBasic(r, text, meta = {}) {
  if (basic.sendSms) {
    try {
      const id = await basic.sendSms(r.phone, text, meta);
      await logOut(r.phone, 'sms', text, [], id);
      return id;
    } catch (err) {
      const reason = err.name === 'SmsNotSentError' ? err.message : `SMS failed: ${err.message}`;
      if (!smsSkipNoted.has(reason)) {
        smsSkipNoted.add(reason);
        console.warn(`[channel] ${reason}; using the para-vet relay instead`);
      }
    }
  }
  const pv = r.linkedParavet ? await Farmer.findById(r.linkedParavet).lean() : null;
  if (!pv) {
    console.warn(`[channel] no SMS provider and no para-vet to relay to for ${r.phone}; message not delivered`);
    await logOut(r.phone, 'undelivered', text, []);
    return null;
  }
  const relay = getSentence('RELAY_FOR_FARMER', pv.language || 'hi', { phone: r.phone.slice(-4), text });
  const id = await A.sendText(pv.phone, relay);
  await logOut(pv.phone, 'text', relay, [], id);
  await logOut(r.phone, 'relayed', text, []);
  return id;
}

async function sendText(to, text, meta) {
  const r = await recipient(to);
  if (isBasic(r)) return deliverBasic(r, text, meta);
  const id = isWeb(r) ? webId() : await A.sendText(to, text);
  await logOut(to, 'text', text, [], id);
  return id;
}
// Questions by SMS use the key + ':Q' (e.g. CHECKIN_DAY3:Q): their registered template includes the numbered options.
const asQuestion = (meta) => (meta?.key ? { ...meta, key: `${meta.key}:Q` } : meta);

async function sendButtons(to, bodyText, buttons, meta) {
  await rememberOptions(to, buttons);
  const r = await recipient(to);
  if (isBasic(r)) return deliverBasic(r, numbered(bodyText, buttons, r.language || 'hi'), asQuestion(meta));
  const id = isWeb(r) ? webId() : await A.sendButtons(to, bodyText, buttons);
  await logOut(to, 'buttons', bodyText, buttons.map((b) => ({ id: b.id, title: b.title })), id);
  return id;
}
async function sendList(to, bodyText, buttonLabel, rows, meta) {
  await rememberOptions(to, rows);
  const r = await recipient(to);
  if (isBasic(r)) return deliverBasic(r, numbered(bodyText, rows, r.language || 'hi'), asQuestion(meta));
  const id = isWeb(r) ? webId() : await A.sendList(to, bodyText, buttonLabel, rows);
  await logOut(to, 'list', bodyText, rows.map((x) => ({ id: x.id, title: x.title })), id);
  return id;
}
async function sendAudio(to, filePath, spokenText) {
  const r = await recipient(to);
  if (isBasic(r)) {
    // Voice-call farmers hear it on a call; SMS-only farmers already got the same words as text.
    if (r.channel === 'ivr' && basic.placeCall) {
      const id = await basic.placeCall(r.phone, filePath);
      await logOut(r.phone, 'call', spokenText, [], id);
      return id;
    }
    return null;
  }
  if (isWeb(r)) return null; // a website chat has no phone: the browser reads the text aloud
  const id = await A.sendAudio(to, filePath);
  await logOut(to, 'audio', spokenText, [], id);
  return id;
}

const t = (farmer, key, vars) => getSentence(key, farmer.language || 'hi', vars);
// What the farmer reads: their language + the English meaning (sentences.js). Voice speaks t() only.
const tb = (farmer, key, vars) => bilingual(key, farmer.language || 'hi', vars);
const clip = (s, n) => (s.length > n ? s.slice(0, n) : s);
const title = (farmer, key, max) => clip(bilingualTitle(key, farmer.language || 'hi', max), max);

// Emergencies: a voice note can take a minute to make, so it must never hold up "call 1962". Inside
// withVoiceLast(fn) every text goes out at once, and the voice notes follow in order when fn is done.
const voiceQueue = new AsyncLocalStorage();

export async function withVoiceLast(fn) {
  if (voiceQueue.getStore()) return fn(); // already inside one
  const jobs = [];
  try {
    return await voiceQueue.run(jobs, fn);
  } finally {
    for (const job of jobs) await job();
  }
}

/** Speaks a line as a voice note. Failures are logged, never thrown. */
async function sendVoice(farmer, spoken, label) {
  const job = async () => {
    try {
      if (isWeb(await recipient(farmer.phone))) return; // the website reads the text aloud itself
      await sendAudio(farmer.phone, await speak(spoken, farmer.language || 'hi'), spoken);
    } catch (err) {
      console.error(`[voice] ${label} to ${farmer.phone} failed; text was sent`, err.message);
    }
  };
  const queue = voiceQueue.getStore();
  if (queue) queue.push(job);
  else await job();
}

/** Text, then (optionally) the same text as a voice note. Voice failures are logged, never thrown. */
export async function say(farmer, key, vars = {}, { voice = false } = {}) {
  const text = tb(farmer, key, vars);
  await sendText(farmer.phone, text, { key, vars });
  if (voice) await sendVoice(farmer, t(farmer, key, vars), key); // in the farmer's language only
  return text;
}

/**
 * First aid in one message, then the same steps as a voice note. `aid` is either an entry from A's
 * sourced library ({ title, steps, source }: shown word for word, numbered, with its source) or a
 * GUIDE_ sentence key (when the library is unavailable). Always ends "This is first aid only. Contact a vet."
 */
export async function sayFirstAid(farmer, aid) {
  const isKey = typeof aid === 'string';
  const body = isKey
    ? tb(farmer, aid)
    : [tb(farmer, 'FIRST_AID_TITLE', { title: aid.title }), ...aid.steps.map((s, i) => `${i + 1}. ${s}`), '', tb(farmer, 'FIRST_AID_SOURCE', { source: aid.source })].join('\n');
  const text = `${body}\n${isKey ? '\n' : ''}${tb(farmer, 'FIRST_AID_ONLY')}`;
  const guideKey = isKey ? aid : `FIRSTAID_${aid.id}`;
  await sendText(farmer.phone, text, { key: guideKey });
  await sendVoice(farmer, isKey ? t(farmer, aid) : [aid.title, ...aid.steps].join('. '), guideKey);
  return text;
}

/** Sends already-built text (e.g. a case summary) to any phone. meta = { key, vars } when it is a sentence. */
export const sendRaw = (phone, text, meta) => sendText(phone, text, meta);

/**
 * NOT_IN_LIST only: what the medicine's own pack says (animals, milk wait after the last dose), read by
 * A's label reader exactly as printed. Never a verdict, never "safe", never a milk record: it ends
 * "Confirm with a vet". Unreadable milk days are said plainly.
 */
/**
 * What the medicine is, from the company catalogue (data/products.json) and our salt list: what is in it,
 * what type of medicine, who makes it, its form. Facts only: never "safe", never a dose or waiting days.
 * product may be null (label read but no catalogue match): then only what the label and salts give.
 */
export async function sayMedicineInfo(farmer, { brand, product, salts, info = null, notBanned = false, expiry = null }) {
  const lang = farmer.language || 'hi';
  const names = salts.map((s) => s.name).filter(Boolean).join(' + ');
  const types = [...new Set(salts.map((s) => s.class).filter((c) => c && c !== 'other'))]
    .map((c) => getSentence(`CLASS_${c}`, lang)).filter(Boolean).join(', ');
  const form = [product?.form, product?.strength].filter(Boolean).join(', ');
  const lines = [tb(farmer, 'MED_TITLE', { brand: product?.brand || brand })];
  if (names) lines.push(tb(farmer, 'MED_CONTAINS', { salts: names }));
  if (types) lines.push(tb(farmer, 'MED_TYPE', { type: types }));
  if (product?.manufacturer) lines.push(tb(farmer, 'MED_MADE_BY', { maker: product.manufacturer }));
  if (form) lines.push(tb(farmer, 'MED_FORM', { form }));
  // How it is given: only where the form makes it clear. Powders, liquids and others vary, so nothing is said.
  if (['bolus', 'injection'].includes(product?.form)) lines.push(tb(farmer, `MED_HOW_${product.form}`));
  // The ban and expiry check. "Not on our banned list" is a fact about our list, never an approval.
  if (notBanned) lines.push(tb(farmer, 'MED_NOT_BANNED'));
  if (expiry) lines.push(tb(farmer, 'MED_EXPIRY', { expiry }));
  // The company's own words from its product page (data/product-info.json): only the animals it names.
  // Its "uses" lines are NOT shown: they name diseases (e.g. "Treatment of Pyometra"), and the bot never
  // names a disease (safety rule). Never doses either (the script drops those lines).
  if (info?.species) lines.push(tb(farmer, 'MED_COMPANY_ANIMALS', { animals: info.species }));
  if (lines.length === 1) return null; // nothing known beyond the name
  const text = lines.join('\n');
  await sendText(farmer.phone, text, { key: 'MED_TITLE' });
  return text;
}

/** After the medicine answer: does it belong to a sick animal (a case), or was it only a check? */
export const askAnimalSick = (farmer) =>
  sendButtonQuestion(farmer, 'ASK_ANIMAL_SICK', [{ id: 'SICK_YES', key: 'BTN_YES' }, { id: 'SICK_NO', key: 'BTN_NO' }]);

export async function sayPackInfo(farmer, label) {
  const animals = (label.targetAnimals ?? []).map((a) => t(farmer, `ANIMAL_${a}`)).join(', ');
  const printed = label.milkWithdrawal ?? '';
  const milkLine = typeof label.milkWithdrawalDays === 'number'
    ? tb(farmer, 'PACK_MILK_DAYS', { milkDays: label.milkWithdrawalDays, printed })
    : printed ? tb(farmer, 'PACK_MILK_UNCLEAR', { printed }) : tb(farmer, 'PACK_MILK_UNREADABLE');
  const text = [
    tb(farmer, 'PACK_SAYS_TITLE'),
    animals ? tb(farmer, 'PACK_ANIMALS', { animals }) : tb(farmer, 'PACK_ANIMALS_NONE'),
    milkLine,
    tb(farmer, 'PACK_CONFIRM_VET'),
  ].join('\n');
  await sendText(farmer.phone, text, { key: 'PACK_SAYS_TITLE' });
  return text;
}

// Questions read aloud: on for farmers. Tests that do not check voice notes switch it off (_setup.js).
export const voiceQuestions = { on: true };

/**
 * A question read aloud after its buttons / list: the question, then the choices, in the farmer's
 * language only (sentences.json, never made up). Voice failures are logged, never thrown.
 * Not for the language question (no language yet) or para-vets.
 */
async function askAloud(farmer, key, choices = []) {
  if (!voiceQuestions.on) return;
  if (farmer.role && farmer.role !== 'farmer') return; // para-vets and vets read; farmers also hear
  const lang = farmer.language || 'hi';
  const words = choices.map((c) => (c.key ? getSentence(c.key, lang) : c.title)).filter(Boolean);
  const spoken = words.length ? `${getSentence(key, lang)}\n${words.join(', ')}.` : getSentence(key, lang);
  await sendVoice(farmer, spoken, key);
}

export const askLanguage = (farmer) =>
  sendButtons(farmer.phone, getSentence('ASK_LANGUAGE', 'hi'), [
    { id: 'LANG_hi', title: 'हिन्दी' },
    { id: 'LANG_kn', title: 'ಕನ್ನಡ' },
    // English on the website chat only (WhatsApp voice notes are Hindi / Kannada).
    ...(farmer.channel === 'web' ? [{ id: 'LANG_en', title: 'English' }] : []),
  ]);

let villages = null;
export function loadVillages() {
  if (!villages) {
    const file = path.join(config.paths.data, 'villages.json');
    villages = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  }
  return villages;
}

export const askVillage = async (farmer) => {
  const id = await sendList(
    farmer.phone,
    tb(farmer, 'ASK_VILLAGE'),
    t(farmer, 'BTN_CHOOSE'),
    loadVillages().slice(0, LIMITS.listRowsMax).map((v) => ({
      id: `VILLAGE_${v.name}`,
      title: clip(v.name, LIMITS.listRowTitleMax),
      description: v.district,
    })),
  );
  await askAloud(farmer, 'ASK_VILLAGE'); // after the buttons, so they show at once
  return id;
};

export const askConsent = async (farmer) => {
  const id = await sendButtons(farmer.phone, tb(farmer, 'ASK_CONSENT'), [
    { id: 'CONSENT_YES', title: title(farmer, 'BTN_YES', LIMITS.buttonTitleMax) },
    { id: 'CONSENT_NO', title: title(farmer, 'BTN_NO', LIMITS.buttonTitleMax) },
  ]);
  await askAloud(farmer, 'ASK_CONSENT', [{ key: 'BTN_YES' }, { key: 'BTN_NO' }]); // after the buttons, so they show at once
  return id;
};

// key: ASK_ANIMAL, or START_ASK_ANIMAL (after sign-up / "naya") / EMERGENCY_ASK_ANIMAL (danger words).
export const askAnimal = async (farmer, key = 'ASK_ANIMAL') => {
  const id = await sendList(
    farmer.phone,
    tb(farmer, key),
    t(farmer, 'BTN_CHOOSE'),
    ANIMALS.map((a) => ({ id: `ANIMAL_${a}`, title: title(farmer, `ANIMAL_${a}`, LIMITS.listRowTitleMax) })),
    { key },
  );
  await askAloud(farmer, key, ANIMALS.map((a) => ({ key: `ANIMAL_${a}` }))); // after the buttons, so they show at once
  return id;
};

export const askProblem = async (farmer) => {
  const id = await sendList(
    farmer.phone,
    tb(farmer, 'ASK_PROBLEM'),
    t(farmer, 'BTN_CHOOSE'),
    MAIN_PROBLEMS.map((x) => ({ id: `SIGN_${x}`, title: title(farmer, `SIGN_${x}`, LIMITS.listRowTitleMax) })),
    { key: 'ASK_PROBLEM' },
  );
  await askAloud(farmer, 'ASK_PROBLEM', MAIN_PROBLEMS.map((x) => ({ key: `SIGN_${x}` }))); // after the buttons, so they show at once
  return id;
};

/** "Emergency" was tapped: the emergency signs. Every one of them escalates. */
export const askEmergency = async (farmer) => {
  const id = await sendList(
    farmer.phone,
    tb(farmer, 'ASK_EMERGENCY'),
    t(farmer, 'BTN_CHOOSE'),
    EMERGENCY_SIGNS.map((x) => ({ id: `SIGN_${x}`, title: title(farmer, `SIGN_${x}`, LIMITS.listRowTitleMax) })),
    { key: 'ASK_EMERGENCY' },
  );
  await askAloud(farmer, 'ASK_EMERGENCY', EMERGENCY_SIGNS.map((x) => ({ key: `SIGN_${x}` }))); // after the buttons, so they show at once
  return id;
};

/**
 * A list question whose rows are sentence keys: sendListQuestion(farmer, 'ASK_DOSES', [{ id, key }, ...]).
 * Row titles come from sentences.json in the farmer's language (never made up).
 */
export const sendListQuestion = async (farmer, questionKey, rows) => {
  const id = await sendList(
    farmer.phone,
    tb(farmer, questionKey),
    t(farmer, 'BTN_CHOOSE'),
    rows.map((r) => ({ id: r.id, title: r.title ? clip(r.title, LIMITS.listRowTitleMax) : title(farmer, r.key, LIMITS.listRowTitleMax) })),
    { key: questionKey },
  );
  await askAloud(farmer, questionKey, rows); // after the buttons, so they show at once
  return id;
};

/**
 * A question with up to 3 buttons whose titles are sentence keys:
 * sendButtonQuestion(farmer, 'TRIAGE_EATING', [{ id, key }, ...]). Titles come from sentences.json.
 */
export const sendButtonQuestion = async (farmer, questionKey, rows) => {
  const id = await sendButtons(
    farmer.phone,
    tb(farmer, questionKey),
    rows.map((r) => ({ id: r.id, title: r.title ? clip(r.title, LIMITS.buttonTitleMax) : title(farmer, r.key, LIMITS.buttonTitleMax) })),
    { key: questionKey },
  );
  await askAloud(farmer, questionKey, rows); // after the buttons, so they show at once
  return id;
};

/** Assisted mode: the para-vet confirms the farmer agreed to share (recorded on the farmer, not the para-vet). */
export const askProxyConsent = (paravet, farmerPhone) =>
  sendButtons(paravet.phone, t(paravet, 'PROXY_ASK_CONSENT', { phone: String(farmerPhone).slice(-4) }), [
    { id: 'PROXY_CONSENT_YES', title: title(paravet, 'BTN_YES', LIMITS.buttonTitleMax) },
    { id: 'PROXY_CONSENT_NO', title: title(paravet, 'BTN_NO', LIMITS.buttonTitleMax) },
  ]);

export const askOthersSick = async (farmer) => {
  const id = await sendButtons(farmer.phone, tb(farmer, 'ASK_OTHERS_SICK'), [
    { id: 'OTHERS_SICK', title: title(farmer, 'BTN_OTHERS_SICK', LIMITS.buttonTitleMax) },
  ], { key: 'ASK_OTHERS_SICK' });
  await askAloud(farmer, 'ASK_OTHERS_SICK'); // after the buttons, so they show at once
  return id;
};

const betterSameWorse = (farmer) => [
  { id: 'CHECKIN_BETTER', title: title(farmer, 'BTN_BETTER', LIMITS.buttonTitleMax) },
  { id: 'CHECKIN_SAME', title: title(farmer, 'BTN_SAME', LIMITS.buttonTitleMax) },
  { id: 'CHECKIN_WORSE', title: title(farmer, 'BTN_WORSE', LIMITS.buttonTitleMax) },
];

/** Sends the question for a CheckIn kind, as text + voice + buttons. */
export async function sendCheckInQuestion(farmer, kind, vars = {}) {
  const lang = farmer.language || 'hi';
  if (kind === 'DAY1' || kind === 'DAY3') {
    const key = kind === 'DAY1' ? 'CHECKIN_DAY1' : 'CHECKIN_DAY3';
    await voiceOnly(farmer, key, vars);
    return sendButtons(farmer.phone, bilingual(key, lang, vars), betterSameWorse(farmer), { key, vars });
  }
  if (kind === 'DAY7') {
    await voiceOnly(farmer, 'CHECKIN_DAY7', vars);
    return sendButtons(farmer.phone, bilingual('CHECKIN_DAY7', lang, vars), [
      { id: 'DAY7_YES', title: title(farmer, 'BTN_YES', LIMITS.buttonTitleMax) },
      { id: 'DAY7_NO', title: title(farmer, 'BTN_NO', LIMITS.buttonTitleMax) },
    ], { key: 'CHECKIN_DAY7', vars });
  }
  if (kind === 'DOSE') {
    return sendButtons(farmer.phone, bilingual('DOSE_REMINDER', lang, vars), [
      { id: 'DOSE_GIVEN', title: title(farmer, 'BTN_DOSE_GIVEN', LIMITS.buttonTitleMax) },
    ], { key: 'DOSE_REMINDER', vars });
  }
  throw new Error(`No question for check-in kind ${kind}`);
}

// The button message carries the text; this adds the spoken version.
async function voiceOnly(farmer, key, vars) {
  try {
    if (isWeb(await recipient(farmer.phone))) return; // the website reads the text aloud itself: no voice note
    const spoken = getSentence(key, farmer.language || 'hi', vars);
    const file = await speak(spoken, farmer.language || 'hi');
    await sendAudio(farmer.phone, file, spoken);
  } catch (err) {
    console.error(`[voice] ${key} to ${farmer.phone} failed`, err.message);
  }
}
