// Shared config. Owned jointly by A and B. Reads server/.env (never committed).
import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..', '..');
const repoRoot = path.resolve(serverRoot, '..');

const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
const bool = (v, d) => (v === undefined || v === '' ? d : v === 'true');

export const config = Object.freeze({
  port: num(process.env.PORT, 3000),
  publicBaseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:3000',
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/pashurakshak',
  dashboardOrigin: process.env.DASHBOARD_ORIGIN || 'http://localhost:5173',

  wa: Object.freeze({
    token: process.env.WA_TOKEN || '',
    phoneNumberId: process.env.WA_PHONE_NUMBER_ID || '',
    verifyToken: process.env.WA_VERIFY_TOKEN || '',
    apiVersion: process.env.WA_API_VERSION || 'v21.0',
  }),

  vision: Object.freeze({
    apiKey: process.env.VISION_API_KEY || '',
    model: process.env.VISION_MODEL || '',
  }),

  speech: Object.freeze({
    apiKey: process.env.SPEECH_API_KEY || '',
  }),

  useFakeA: bool(process.env.USE_FAKE_A, false),
  demoMode: bool(process.env.DEMO_MODE, true),

  // Minutes after the case opens. Demo mode uses POST /demo/advance instead of waiting.
  checkinDelaysMin: Object.freeze({
    day1: num(process.env.CHECKIN_DAY1_MIN, 1440),
    day3: num(process.env.CHECKIN_DAY3_MIN, 4320),
    day7: num(process.env.CHECKIN_DAY7_MIN, 10080),
    noReplyRetry: num(process.env.NO_REPLY_RETRY_MIN, 240),
  }),

  paths: Object.freeze({
    serverRoot,
    repoRoot,
    data: path.join(repoRoot, 'data'),
    uploads: process.env.UPLOAD_DIR
      ? path.resolve(serverRoot, process.env.UPLOAD_DIR)
      : path.join(serverRoot, 'uploads'),
  }),
});

// Called once by server.js at start-up. Not called during tests.
export function assertConfig() {
  const missing = [];
  if (!config.useFakeA) {
    if (!config.wa.token) missing.push('WA_TOKEN');
    if (!config.wa.phoneNumberId) missing.push('WA_PHONE_NUMBER_ID');
    if (!config.wa.verifyToken) missing.push('WA_VERIFY_TOKEN');
  }
  if (missing.length) {
    throw new Error(`Missing env vars: ${missing.join(', ')} (see server/.env.example)`);
  }
}
