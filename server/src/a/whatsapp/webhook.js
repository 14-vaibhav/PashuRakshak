// The two routes Meta calls. B mounts this with:
//   app.use('/', createWebhookRouter({ onMessage: handleIncoming }))
// B already applies express.json(), so no body parser here.
import express from 'express';
import { config } from '../../shared/config.js';
import { parseIncoming } from './parse.js';
import { isDuplicate } from './dedupe.js';

export function createWebhookRouter({ onMessage }) {
  if (typeof onMessage !== 'function') {
    throw new TypeError('createWebhookRouter needs { onMessage } to be a function');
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
    // Answer first: Meta retries (and we get duplicates) if we are slow.
    res.sendStatus(200);

    let msg;
    try {
      msg = parseIncoming(req.body);
    } catch (err) {
      console.error('[webhook] could not parse body', err);
      return;
    }
    if (!msg) return; // status update or empty body
    if (isDuplicate(msg.id)) return;

    // Not awaited: B's work runs after we have already replied to Meta.
    // Errors are caught so one bad message never crashes the server.
    Promise.resolve()
      .then(() => onMessage(msg))
      .catch((err) => console.error(`[webhook] onMessage failed for ${msg.id}`, err));
  });

  return router;
}
