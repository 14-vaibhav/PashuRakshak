// Dev-only echo bot for testing the WhatsApp front door on a real phone.
// Not used by the real server. Run from server/:  node scripts/echo-bot.js
//
// Replies to every message:
//   text           -> "Echo: <text>"
//   image / audio  -> downloads it, then "Saved: <file name>"
//   button / list  -> "Tapped: <buttonId>"
//   anything else  -> "Unsupported message type"
// Without a WhatsApp token every send fails; the error is logged and the bot keeps running.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { config } from '../src/shared/config.js';
import { LIMITS } from '../src/shared/constants.js';
import { createWebhookRouter, sendText, downloadMedia } from '../src/a/index.js';
import { keepRawBody } from '../src/a/whatsapp/webhook.js';

const clip = (s) => (s.length > LIMITS.bodyTextMax ? s.slice(0, LIMITS.bodyTextMax - 1) + '…' : s);

// Works out the reply for one message. Returns the text it tried to send
// (or null if it could not even build a reply). Never throws.
export async function handleEcho(msg) {
  console.log(`[echo-bot] ${msg.type} from ${msg.from} (${msg.id})`);
  let reply;
  try {
    switch (msg.type) {
      case 'text':
        reply = `Echo: ${msg.text || '(empty)'}`;
        break;
      case 'image':
      case 'audio': {
        const saved = await downloadMedia(msg.mediaId);
        console.log(`[echo-bot] saved ${msg.type} to ${saved}`);
        reply = `Saved: ${path.basename(saved)}`;
        break;
      }
      case 'button':
      case 'list':
        reply = `Tapped: ${msg.buttonId}`;
        break;
      default:
        reply = 'Unsupported message type';
    }
  } catch (err) {
    console.error(`[echo-bot] download failed: ${err.message}`);
    return null;
  }

  try {
    const id = await sendText(msg.from, clip(reply));
    console.log(`[echo-bot] sent ${id}: ${reply}`);
  } catch (err) {
    console.error(`[echo-bot] send failed: ${err.message}`);
  }
  return reply;
}

export function createEchoApp() {
  const app = express();
  app.use(express.json({ verify: keepRawBody })); // raw bytes for the webhook signature check
  app.get('/health', (req, res) => res.json({ ok: true, bot: 'echo' }));
  app.use('/', createWebhookRouter({ onMessage: handleEcho }));
  return app;
}

// Only start listening when run directly, not when a test imports this file.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!config.wa.token) console.warn('[echo-bot] WA_TOKEN is empty: replies will fail and be logged.');
  createEchoApp().listen(config.port, () => {
    console.log(`[echo-bot] listening on http://localhost:${config.port}/webhook`);
  });
}
