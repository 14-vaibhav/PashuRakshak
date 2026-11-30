// Owned by B. Stand-ins for Person A's functions so B can build before A's code exists.
// Same names, arguments and return shapes as the shared contract. No network calls.
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { config } from '../../shared/config.js';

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

export async function sendText(to, text) {
  console.log(`[fake sendText -> ${to}] ${text}`);
  return fakeId();
}

export async function sendButtons(to, bodyText, buttons) {
  console.log(`[fake sendButtons -> ${to}] ${bodyText}`, buttons.map((b) => b.id));
  return fakeId();
}

export async function sendList(to, bodyText, buttonLabel, rows) {
  console.log(`[fake sendList -> ${to}] ${bodyText} [${buttonLabel}]`, rows.map((r) => r.id));
  return fakeId();
}

export async function sendAudio(to, filePath) {
  console.log(`[fake sendAudio -> ${to}] ${filePath}`);
  return fakeId();
}

// Put "blur" in the file name to test the refusal path.
export async function readLabel(photoPath) {
  if (/blur/i.test(photoPath)) return { ok: false, reason: 'UNREADABLE' };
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
      unreadableFields: [],
      confidence: 0.92,
    },
  };
}

export async function matchProduct(label) {
  if (!label?.brand && !label?.salt) return { ok: false, reason: 'NO_MATCH', expiry: null };
  return { ok: true, productId: 'PRD-00001', saltIds: ['SALT-0001'], matchScore: 0.95, matchedBy: 'brand', expiry: '2027-03' };
}

export async function transcribe(audioPath, lang) {
  return lang === 'kn' ? 'ಹಸು ತಿನ್ನುತ್ತಿಲ್ಲ' : 'गाय खाना नहीं खा रही';
}

export async function speak(text, lang) {
  return writeFakeFile(`fake-tts-${lang}-${Date.now()}.ogg`, text);
}

export async function checkVillageAlert({ village, signCategory }) {
  console.log(`[fake checkVillageAlert] ${village} ${signCategory}`);
  return { alert: null, count: 0 };
}
