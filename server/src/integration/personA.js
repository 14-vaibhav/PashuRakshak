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
