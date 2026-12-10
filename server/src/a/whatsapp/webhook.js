// The two routes Meta calls. B mounts this with:
//   app.use('/', createWebhookRouter({ onMessage: handleIncoming }))
// B applies express.json() with a `verify` hook that keeps the raw bytes as req.rawBody (needed for
// the signature check below), so there is no body parser here.
//
// Security: every POST must carry X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(raw body, WA_APP_SECRET).
// Wrong or missing signature: 401. Without WA_APP_SECRET the server warns at start-up and accepts
// webhooks only in demo mode (DEMO_MODE=true).
import crypto from 'node:crypto';
import express from 'express';
import { config } from '../../shared/config.js';
import { parseAllIncoming, parseStatuses } from './parse.js';
import { isDuplicate } from './dedupe.js';

/** express.json({ verify: keepRawBody }): keeps the exact bytes Meta signed. */
export function keepRawBody(req, res, buf) {
  req.rawBody = Buffer.from(buf);
}

/** True when the header is the HMAC-SHA256 of the raw body with this secret (constant-time compare). */
export function validSignature(rawBody, header, secret) {
  if (!secret || !rawBody || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('hex'), 'utf8');
  const given = Buffer.from(header.slice('sha256='.length), 'utf8');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

const last4 = (phone) => `••••${String(phone ?? '').slice(-4)}`;

/** Failed deliveries are logged with Meta's error code; only the last 4 digits of the number. */
function logFailedStatuses(body) {
  for (const s of parseStatuses(body)) {
    if (s?.status !== 'failed') continue;
    const errors = Array.isArray(s.errors) && s.errors.length ? s.errors : [{}];
    for (const e of errors) {
      console.warn(`[whatsapp] delivery FAILED to ${last4(s.recipient_id)}: code ${e.code ?? '?'} ${e.title ?? e.message ?? ''}`.trim());
    }
  }
}

export function createWebhookRouter({ onMessage, appSecret = config.wa.appSecret, demoMode = config.demoMode } = {}) {
  if (typeof onMessage !== 'function') {
    throw new TypeError('createWebhookRouter needs { onMessage } to be a function');
  }
  if (!appSecret) {
    console.warn(demoMode
      ? '[whatsapp] WARNING: WA_APP_SECRET is empty. Webhook signatures are NOT checked (accepted only because DEMO_MODE=true).'
      : '[whatsapp] WARNING: WA_APP_SECRET is empty and DEMO_MODE is off: every webhook POST will be refused (401).');
  }

  const router = express.Router();

  // One-time handshake when the webhook URL is saved in the Meta dashboard.
  router.get('/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && config.wa.verifyToken && token === config.wa.verifyToken) {
      return res.status(200).type('text/plain').send(String(challenge ?? ''));
    }
    return res.sendStatus(403);
  });

  // Every incoming message and status update.
  router.post('/webhook', (req, res) => {
    if (appSecret) {
      if (!validSignature(req.rawBody, req.get('x-hub-signature-256'), appSecret)) return res.sendStatus(401);
    } else if (!demoMode) {
      return res.sendStatus(401);
    }
    // Answer first: Meta retries (and we get duplicates) if we are slow.
    res.sendStatus(200);

    let messages;
    try {
      logFailedStatuses(req.body);
      messages = parseAllIncoming(req.body);
    } catch (err) {
      console.error('[webhook] could not parse body', err);
      return;
    }

    // Every message, in order. Not awaited by Meta: B's work runs after we have replied.
    // Errors are caught so one bad message never stops the others or crashes the server.
    let chain = Promise.resolve();
    for (const msg of messages) {
      if (isDuplicate(msg.id)) continue;
      chain = chain
        .then(() => onMessage(msg))
        .catch((err) => console.error(`[webhook] onMessage failed for ${msg.id}`, err));
    }
  });

  return router;
}
