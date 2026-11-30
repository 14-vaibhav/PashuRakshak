// Owned by B. Demo controls (placeholder until B7/B8).
import express from 'express';

export const demoRouter = express.Router();
demoRouter.post('/reset', (req, res) => res.json({ ok: true }));
