// Owned by B. Builds the Express app. server.js starts it.
import express from 'express';
import cors from 'cors';
import { config } from './shared/config.js';
import { createWebhookRouter, keepRawBody } from './integration/personA.js';
import { handleIncoming } from './b/index.js';
import { apiRouter } from './b/api/routes.js';
import { demoRouter } from './b/api/demo.js';
import { webChatRouter } from './b/api/webchat.js';
import { loadUser, requireRole } from './b/api/auth.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // behind ngrok / a host's proxy: real client address for rate limits
  app.use(cors({ origin: config.dashboardOrigin, credentials: true }));
  // verify keeps the raw bytes: the webhook checks Meta's signature (X-Hub-Signature-256) on them.
  app.use(express.json({ limit: '2mb', ...(keepRawBody ? { verify: keepRawBody } : {}) }));
  // Medicine photos: signed-in admins and vets only.
  app.use('/uploads', loadUser, requireRole('admin', 'vet'), express.static(config.paths.uploads));
  app.use('/', createWebhookRouter({ onMessage: handleIncoming })); // WhatsApp: public by design
  app.use('/api/web', webChatRouter); // the website chat: public, like WhatsApp (see b/api/webchat.js)
  app.use('/api', apiRouter); // each route sets who may see it (see b/api/auth.js)
  // Demo controls: admins only.
  if (config.demoMode) app.use('/demo', loadUser, requireRole('admin'), demoRouter);
  app.get('/health', (req, res) => res.json({ ok: true }));
  // A body over the JSON limit (e.g. a huge photo from the website chat): a plain answer, not an HTML page.
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'That is too large. Please send a smaller photo.' });
    return next(err);
  });
  return app;
}
