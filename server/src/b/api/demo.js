// Owned by B. Demo controls, mounted at /demo only when DEMO_MODE=true (PRD section 19).
import express from 'express';
import mongoose from 'mongoose';
import { advanceCase, JOB_NAMES } from '../scheduler/jobs.js';
import { scheduler } from '../scheduler/agenda.js';
import { resetDemoData } from '../db/sampleData.js';

export const demoRouter = express.Router();

// POST /demo/advance/:caseId?day=1|3|7|milk
demoRouter.post('/advance/:caseId', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.caseId)) return res.status(400).json({ error: 'bad id' });
  const day = req.query.day === 'milk' ? 'milk' : Number(req.query.day ?? 3);
  const r = await advanceCase(req.params.caseId, day);
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  res.json(r);
});

// POST /demo/reset: delete all non-sample data and agenda jobs, then re-seed.
demoRouter.post('/reset', async (req, res) => {
  await scheduler.cancel({ names: [...JOB_NAMES] });
  const seeded = await resetDemoData();
  res.json({ ok: true, ...seeded });
});

demoRouter.use((err, req, res, _next) => {
  console.error('[demo]', err);
  res.status(500).json({ error: 'server error' });
});
