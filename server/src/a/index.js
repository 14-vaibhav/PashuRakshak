// Owned by A. Public barrel: the ONLY file Person B imports A's functions from
// (always through server/src/integration/personA.js).
// Real functions are re-exported from their files; the rest are placeholders
// that throw until they are built. Keep all 12 names.

// A1 Front door (WhatsApp)
export { createWebhookRouter } from './whatsapp/webhook.js';
export { parseIncoming } from './whatsapp/parse.js';
export { downloadMedia } from './whatsapp/media.js';
export { sendText, sendButtons, sendList, sendAudio } from './whatsapp/send.js';

// A4 Matching
export { matchProduct } from './matching/matchProduct.js';

// A7 Speech
export { transcribe } from './speech/transcribe.js';
export { speak } from './speech/speak.js';

// Not built yet
const todo = (name) => async () => { throw new Error(`${name}() not implemented yet (Person A)`); };

export const readLabel = todo('readLabel'); // A3
export const checkVillageAlert = todo('checkVillageAlert'); // A8
