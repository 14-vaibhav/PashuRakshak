// Owned by A. Public barrel: the ONLY file Person B imports A's functions from
// (always through server/src/integration/personA.js).
// Every function is re-exported from its own file. Keep all 12 names.

// A1 Front door (WhatsApp)
export { createWebhookRouter, keepRawBody } from './whatsapp/webhook.js';
export { parseIncoming } from './whatsapp/parse.js';
export { downloadMedia } from './whatsapp/media.js';
export { sendText, sendButtons, sendList, sendAudio } from './whatsapp/send.js';

// A4 Matching
export { matchProduct } from './matching/matchProduct.js';

// A3 Label reader
export { readLabel } from './vision/readLabel.js';

// A7 Speech
export { transcribe } from './speech/transcribe.js';
export { speak } from './speech/speak.js';

// Free-text answer -> one of B's options (AI; B calls it only after its keywords fail).
export { interpretReply } from './nlu/interpretReply.js';

// Sourced first aid (RAG): picks one entry of data/firstaid.json; AI only chooses, never writes.
export { findFirstAid } from './firstaid/findFirstAid.js';

// A8 Watchtower
export { checkVillageAlert } from './watchtower/checkVillageAlert.js';

// Optional channel (contract addition, agreed): SMS for basic phones. Throws when SMS cannot be used,
// and B then relays through the para-vet. placeCall (voice calls) is not provided yet: no provider chosen.
export { sendSms } from './sms/sendSms.js';
