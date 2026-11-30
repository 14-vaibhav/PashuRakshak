// Owned by B. Builds the Express app. server.js starts it.
import express from 'express';
import cors from 'cors';
import { config } from './shared/config.js';
import { createWebhookRouter } from './integration/personA.js';
import { handleIncoming } from './b/index.js';
import { apiRouter } from './b/api/routes.js';
import { demoRouter } from './b/api/demo.js';

export function createApp() {
  const app = express();
  app.use(cors({ origin: config.dashboardOrigin }));
  app.use(express.json({ limit: '2mb' }));
  app.use('/uploads', express.static(config.paths.uploads));
  app.use('/', createWebhookRouter({ onMessage: handleIncoming }));
  app.use('/api', apiRouter);
  if (config.demoMode) app.use('/demo', demoRouter);
  app.get('/health', (req, res) => res.json({ ok: true }));
  return app;
}
