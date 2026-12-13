// Owned by B. The website chat: the same receptionist as WhatsApp (same questions, same vet-reviewed
// sentences, same safety rules), reached from a web page instead of a phone. Public: no sign-in.
//
//   POST /api/web/start     { lang }                        -> { token }   (a new chat; answers the language)
//   POST /api/web/send      { text } | { buttonId, title } | { photo: 'data:image/jpeg;base64,...' }
//   GET  /api/web/messages  ?after=<iso time>               -> { messages: [...] }
// The token goes in the "x-chat-token" header. Only its hash is stored. The chat's "phone" is a made-up
// id starting with "web", so it can never reach a real phone number, and the dashboard marks it as web.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { Farmer, Message, FARMER_LANGS } from '../db/models.js';
import { handleIncoming } from '../receptionist/handleIncoming.js';
import { config } from '../../shared/config.js';
import { rateLimit } from './auth.js';

export const webChatRouter = express.Router();

const LANG_TITLE = { en: 'English', hi: 'हिन्दी', kn: 'ಕನ್ನಡ' };
const MAX_TEXT = 1000;
const MAX_PHOTO_BYTES = 1.5 * 1024 * 1024; // the page shrinks photos first; the app's JSON limit is 2 MB

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const newPhone = () => `web${crypto.randomInt(0, 1e10).toString().padStart(10, '0')}`;
const msgId = () => `webin-${crypto.randomUUID()}`;

// One address: 5 new chats a minute, 40 messages a minute (a chat is a few taps a minute).
const startLimit = rateLimit({ windowMs: 60 * 1000, max: 5, key: (req) => `start:${req.ip}` });
const sendLimit = rateLimit({ windowMs: 60 * 1000, max: 40, key: (req) => `send:${req.ip}` });

/** The chat's farmer from the x-chat-token header, or a 401. */
async function chatFarmer(req, res, next) {
  const token = String(req.get('x-chat-token') ?? '');
  const farmer = token.length >= 32 ? await Farmer.findOne({ webTokenHash: hash(token), channel: 'web' }).lean() : null;
  if (!farmer) return res.status(401).json({ error: 'This chat has ended. Please start a new one.' });
  req.chat = farmer;
  return next();
}

webChatRouter.post('/start', startLimit, async (req, res) => {
  const lang = String(req.body?.lang ?? '');
  if (!FARMER_LANGS.includes(lang)) return res.status(400).json({ error: 'Choose English, Hindi or Kannada.' });
  const token = crypto.randomBytes(24).toString('base64url');
  let farmer;
  for (let i = 0; i < 3 && !farmer; i += 1) {
    try {
      farmer = await Farmer.create({ phone: newPhone(), channel: 'web', language: lang, webTokenHash: hash(token) });
    } catch (err) {
      if (err.code !== 11000) throw err; // a made-up id already taken: try another
    }
  }
  if (!farmer) return res.status(503).json({ error: 'Please try again.' });
  // The language they picked on the page is their first answer: the bot goes on to the village.
  await handleIncoming({ from: farmer.phone, id: msgId(), timestamp: Date.now(), type: 'button', buttonId: `LANG_${lang}`, text: LANG_TITLE[lang] });
  return res.status(201).json({ token });
});

webChatRouter.post('/send', sendLimit, chatFarmer, async (req, res) => {
  const { phone } = req.chat;
  const base = { from: phone, id: msgId(), timestamp: Date.now() };
  const b = req.body ?? {};
  let msg;
  if (typeof b.buttonId === 'string' && b.buttonId) {
    msg = { ...base, type: 'button', buttonId: b.buttonId.slice(0, 100), text: String(b.title ?? b.buttonId).slice(0, 100) };
  } else if (typeof b.photo === 'string') {
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(b.photo);
    const bytes = m ? Buffer.from(m[2], 'base64') : null;
    if (!bytes?.length || bytes.length > MAX_PHOTO_BYTES) return res.status(400).json({ error: 'Please send a smaller photo (JPEG or PNG).' });
    await fs.mkdir(config.paths.uploads, { recursive: true });
    const file = path.join(config.paths.uploads, `web-${crypto.randomUUID()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
    await fs.writeFile(file, bytes);
    msg = { ...base, type: 'image', mediaPath: file, text: typeof b.text === 'string' ? b.text.slice(0, MAX_TEXT) : undefined };
  } else if (typeof b.text === 'string' && b.text.trim()) {
    msg = { ...base, type: 'text', text: b.text.trim().slice(0, MAX_TEXT) };
  } else {
    return res.status(400).json({ error: 'Type a message, tap a button or send a photo.' });
  }
  await handleIncoming(msg); // replies are in the message log when this returns
  return res.json({ ok: true });
});

webChatRouter.get('/messages', chatFarmer, async (req, res) => {
  const after = req.query.after ? new Date(String(req.query.after)) : null;
  const q = { phone: req.chat.phone, ...(after && !Number.isNaN(after.getTime()) ? { createdAt: { $gt: after } } : {}) };
  const rows = await Message.find(q).sort({ createdAt: 1, _id: 1 }).limit(300).lean();
  return res.json({
    language: req.chat.language,
    messages: rows.map((m) => ({
      id: String(m._id),
      from: m.direction === 'in' ? 'you' : 'bot',
      kind: m.kind,
      text: m.kind === 'image' ? (m.text || '') : m.text ?? '',
      options: (m.options ?? []).map((o) => ({ id: o.id, title: o.title })),
      at: m.createdAt,
    })),
  });
});
