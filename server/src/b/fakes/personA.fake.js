// Owned by B. Stand-ins for Person A's functions so B can build before A's code exists.
// Same names, arguments and return shapes as the shared contract. No network calls.
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { config } from '../../shared/config.js';
import { LIMITS } from '../../shared/constants.js';

let counter = 0;
const fakeId = () => `wamid.FAKE${Date.now()}${++counter}`;

export function createWebhookRouter({ onMessage }) {
  const router = express.Router();
  router.get('/webhook', (req, res) => res.status(200).send(String(req.query['hub.challenge'] ?? '')));
  router.post('/webhook', (req, res) => {
    res.sendStatus(200);
    const msg = parseIncoming(req.body);
    if (msg) Promise.resolve(onMessage(msg)).catch((err) => console.error('[fake webhook]', err));
  });
  return router;
}

export function parseIncoming(body) {
  const value = body?.entry?.[0]?.changes?.[0]?.value;
  const m = value?.messages?.[0];
  if (!m) return null;
  const base = { from: String(m.from), id: String(m.id), timestamp: Number(m.timestamp) || 0 };
  switch (m.type) {
    case 'text':
      return { ...base, type: 'text', text: m.text?.body ?? '' };
    case 'image':
      return { ...base, type: 'image', mediaId: m.image?.id, text: m.image?.caption };
    case 'audio':
      return { ...base, type: 'audio', mediaId: m.audio?.id };
    case 'interactive': {
      const i = m.interactive ?? {};
      if (i.type === 'button_reply') {
        return { ...base, type: 'button', buttonId: i.button_reply?.id, text: i.button_reply?.title };
      }
      if (i.type === 'list_reply') {
        return { ...base, type: 'list', buttonId: i.list_reply?.id, text: i.list_reply?.title };
      }
      return { ...base, type: 'unsupported' };
    }
    case 'button':
      return { ...base, type: 'button', buttonId: m.button?.payload, text: m.button?.text };
    case 'location': {
      // Contract addition (agreed): stays 'unsupported', plus { lat, lng } when valid. Must match A's parser.
      const lat = Number(m.location?.latitude);
      const lng = Number(m.location?.longitude);
      const ok = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
      return ok ? { ...base, type: 'unsupported', location: { lat, lng } } : { ...base, type: 'unsupported' };
    }
    default:
      return { ...base, type: 'unsupported' };
  }
}

async function writeFakeFile(name, contents) {
  await fs.mkdir(config.paths.uploads, { recursive: true });
  const p = path.join(config.paths.uploads, name);
  await fs.writeFile(p, contents);
  return p;
}

export async function downloadMedia(mediaId) {
  return writeFakeFile(`fake-${mediaId}.jpg`, 'fake image');
}

// Every message the fakes "send", newest last. Tests read and clear it.
export const outbox = [];
let logging = true;
export const setFakeLogging = (on) => { logging = on; };
const log = (...args) => { if (logging) console.log(...args); };

// Tests: sends to these phones fail, like WhatsApp refusing a message outside its 24-hour window.
export const unreachable = new Set();
const mustReach = (to) => { if (unreachable.has(String(to))) throw new Error(`cannot reach ${to}`); };

export async function sendText(to, text) {
  mustReach(to);
  if (String(text).length > 4096) throw new RangeError('text over 4096 chars');
  outbox.push({ to, kind: 'text', text });
  log(`[fake sendText -> ${to}] ${text}`);
  return fakeId();
}

// Same limits as the real send functions (contract 5.4): programming mistakes throw.
export async function sendButtons(to, bodyText, buttons) {
  mustReach(to);
  if (buttons.length < 1 || buttons.length > LIMITS.buttonsMax) throw new RangeError('1-3 buttons');
  if (buttons.some((b) => b.title.length > LIMITS.buttonTitleMax)) throw new RangeError('button title over 20 chars');
  if (bodyText.length > LIMITS.bodyTextMax) throw new RangeError('body over 1024 chars');
  outbox.push({ to, kind: 'buttons', text: bodyText, ids: buttons.map((b) => b.id) });
  log(`[fake sendButtons -> ${to}] ${bodyText}`, buttons.map((b) => b.id));
  return fakeId();
}

export async function sendList(to, bodyText, buttonLabel, rows) {
  if (rows.length < 1 || rows.length > LIMITS.listRowsMax) throw new RangeError('1-10 rows');
  if (rows.some((r) => r.title.length > LIMITS.listRowTitleMax)) throw new RangeError('row title over 24 chars');
  if (bodyText.length > LIMITS.bodyTextMax) throw new RangeError('body over 1024 chars');
  outbox.push({ to, kind: 'list', text: bodyText, ids: rows.map((r) => r.id) });
  log(`[fake sendList -> ${to}] ${bodyText} [${buttonLabel}]`, rows.map((r) => r.id));
  return fakeId();
}

// Optional channels (proposed): basic-phone SMS and a voice call with keypad answers.
export async function sendSms(to, text, meta = {}) {
  outbox.push({ to, kind: 'sms', text, key: meta.key, vars: meta.vars });
  log(`[fake sendSms -> ${to}] ${text}`);
  return fakeId();
}

export async function placeCall(to, audioPath) {
  outbox.push({ to, kind: 'call', filePath: audioPath });
  log(`[fake placeCall -> ${to}] ${audioPath}`);
  return fakeId();
}

export async function sendAudio(to, filePath) {
  outbox.push({ to, kind: 'audio', filePath });
  log(`[fake sendAudio -> ${to}] ${filePath}`);
  return fakeId();
}

// Put "blur" in the file name to test the refusal path. "PACK" adds a printed milk waiting period
// ("Milk: 72 hours" -> 3 days); "PACKNODAYS" a printed one without a clear number.
export async function readLabel(photoPath) {
  if (/blur/i.test(photoPath)) return { ok: false, reason: 'UNREADABLE' };
  const pack = /PACKNODAYS/.test(photoPath) ? { milkWithdrawal: 'see leaflet', milkWithdrawalDays: null }
    : /PACK/.test(photoPath) ? { milkWithdrawal: 'Milk: 72 hours', milkWithdrawalDays: 3 } : {};
  return {
    ok: true,
    label: {
      brand: 'Fakecillin',
      salt: 'Amoxicillin',
      strength: '500 mg',
      form: 'bolus',
      expiry: '03/2027',
      forVeterinaryUse: true,
      targetAnimals: ['cattle', 'buffalo'],
      ...pack,
      unreadableFields: [],
      confidence: 0.92,
    },
  };
}

export async function matchProduct(label) {
  if (!label?.brand && !label?.salt) return { ok: false, reason: 'NO_MATCH', expiry: null };
  return { ok: true, productId: 'PRD-00001', saltIds: ['SALT-0001'], matchScore: 0.95, matchedBy: 'brand', expiry: '2027-03' };
}

// Every transcribe call (tests check a voice note is transcribed only once).
export const transcribeCalls = [];
export async function transcribe(audioPath, lang) {
  transcribeCalls.push({ audioPath, lang });
  if (/FAIL/.test(audioPath)) throw new Error('fake transcription failure');
  if (/DANGER/.test(audioPath)) return 'गाय का पेट फूल गया है'; // a danger phrase (bloat)
  return lang === 'kn' ? 'ಹಸು ತಿನ್ನುತ್ತಿಲ್ಲ' : 'गाय खाना नहीं खा रही';
}

export async function speak(text, lang) {
  return writeFakeFile(`fake-tts-${lang}-${Date.now()}.ogg`, text);
}

export const alertCalls = [];
let fakeAlert = null; // tests: the alert the next calls raise
export const setFakeAlert = (a) => { fakeAlert = a; };
export async function checkVillageAlert({ village, signCategory, force = false }) {
  alertCalls.push({ village, signCategory, force });
  log(`[fake checkVillageAlert] ${village} ${signCategory}${force ? ' (force)' : ''}`);
  return { alert: fakeAlert, count: fakeAlert?.caseCount ?? 0 };
}

// Free-text answer -> option id. Fake: understands only the word "fakeword" as the FIRST option;
// everything else is "unsure" (null), like the real one below its confidence threshold.
export const interpretCalls = [];
export async function interpretReply({ text, lang, options }) {
  interpretCalls.push({ text, lang, ids: options.map((o) => o.id) });
  if (/fakeword/i.test(String(text))) return { optionId: options[0].id, confidence: 0.9 };
  return { optionId: null, confidence: 0 };
}

// Sourced first aid. A's REAL library is used even in fake mode: it is free and offline (data/firstaid.json,
// FAO-sourced steps; its paid AI search is skipped without a key and the problem/animal tree is used), so a
// test-mode demo shows real first-aid steps, never placeholders. Tests switch to the stand-in below with
// useStandInFirstAid() (test/b/_setup.js): a fixed entry per sign; sign OTHER / none -> the GENERAL entry,
// unless the text contains "fakeword" (then a search hit).
let standInFirstAid = false;
export function useStandInFirstAid(on = true) {
  standInFirstAid = on;
}
export const firstAidCalls = [];
export async function findFirstAid({ sign, animal, age, level, text, lang }) {
  firstAidCalls.push({ sign, animal, age, level, text, lang });
  if (!standInFirstAid) {
    const real = await import('../../a/firstaid/findFirstAid.js');
    return real.findFirstAid({ sign, animal, age, level, text, lang });
  }
  if (/fakeword/i.test(String(text ?? ''))) {
    return { id: 'FAKE_SEARCH', how: 'SEARCH', score: 0.8, title: 'Fake search hit', steps: ['Search step 1', 'Search step 2', 'Search step 3'], source: 'Fake Source, p. 2' };
  }
  if (!sign || sign === 'OTHER') {
    return { id: 'GENERAL', how: 'GENERAL', score: 0, title: 'Basic care', steps: ['General step 1', 'General step 2', 'General step 3'], source: 'Fake Source, p. 9' };
  }
  return { id: `FAKE_${sign}`, how: 'TREE', score: 1, title: `Fake ${sign}`, steps: [`${sign} step 1`, `${sign} step 2`, `${sign} step 3`], source: 'Fake Source, p. 1' };
}

