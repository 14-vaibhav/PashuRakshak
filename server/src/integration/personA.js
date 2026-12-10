// Owned by B. The ONLY place B's code imports Person A's functions from.
// USE_FAKE_A=true -> B's fakes; otherwise A's real barrel (server/src/a/index.js).
import { config } from '../shared/config.js';

const mod = config.useFakeA
  ? await import('../b/fakes/personA.fake.js')
  : await import('../a/index.js');

export const {
  createWebhookRouter,
  parseIncoming,
  downloadMedia,
  sendText,
  sendButtons,
  sendList,
  sendAudio,
  readLabel,
  matchProduct,
  transcribe,
  speak,
  checkVillageAlert,
} = mod;

// OPTIONAL channels for farmers without a smartphone (proposed contract addition, not in PRD 5.1 yet).
// A provides them once a telephony provider is chosen; until then they are null and B falls back to
// relaying the message through the farmer's para-vet on WhatsApp.
//   sendSms(to, text)          -> message id          (basic phones; needs DLT-registered templates in India)
//   placeCall(to, audioPath)   -> call id             (voice call; keypad answers come back as text '1'/'2'/'3')
export const sendSms = typeof mod.sendSms === 'function' ? mod.sendSms : null;
export const placeCall = typeof mod.placeCall === 'function' ? mod.placeCall : null;

// OPTIONAL (contract addition, agreed in notes-from-A-for-B.md): free-text answer -> one of B's options.
//   interpretReply({ text, lang, options: [{ id, meaning }] }) -> { optionId | null, confidence }
// Costs AI credits: call it only after keywords fail. null when unavailable.
export const interpretReply = typeof mod.interpretReply === 'function' ? mod.interpretReply : null;

// OPTIONAL (contract addition): sourced first aid from the library built in rag/.
//   findFirstAid({ sign, animal, age, level, text, lang })
//     -> { id, how: 'TREE' | 'SEARCH' | 'GENERAL', score, title, steps: [..], source }
// Never throws for AI trouble. null when unavailable: B then uses its GUIDE_ sentences.
export const findFirstAid = typeof mod.findFirstAid === 'function' ? mod.findFirstAid : null;

// OPTIONAL (contract addition): express.json({ verify: keepRawBody }) keeps the raw request bytes, so A's
// webhook can check Meta's X-Hub-Signature-256. null when unavailable (the fake A does not check).
export const keepRawBody = typeof mod.keepRawBody === 'function' ? mod.keepRawBody : null;
