// Owned by B. Dashboard API, mounted at /api (PRD section 20).
import path from 'node:path';
import express from 'express';
import mongoose from 'mongoose';
import { Farmer, Animal, Case, Treatment, CheckIn, Alert } from '../db/models.js';
import { getPassbook, maskPhone, hasPoint } from '../db/helpers.js';
import { loadVillages } from '../receptionist/messages.js';
import { config } from '../../shared/config.js';
import { LIMITS } from '../../shared/constants.js';

export const apiRouter = express.Router();

const DAY_MS = 24 * 60 * 60 * 1000;
const isId = (id) => mongoose.isValidObjectId(id);
const photoUrl = (p) => (p ? `/uploads/${path.basename(p)}` : null);
const publicFarmer = (f) => (f ? {
  _id: f._id, phone: maskPhone(f.phone), name: f.name, language: f.language, village: f.village,
  role: f.role, consentToShare: f.consentToShare ?? null,
} : null);

apiRouter.get('/meta', (req, res) => res.json({ demoMode: config.demoMode, useFakeA: config.useFakeA }));

// Case list with farmer phone (last 4 digits only), animal, latest verdict, status.
apiRouter.get('/cases', async (req, res) => {
  const q = {};
  if (req.query.village) q.village = String(req.query.village);
  if (req.query.status) q.status = String(req.query.status);
  const cases = await Case.find(q).sort({ openedAt: -1 }).limit(200)
    .populate('farmer', 'phone village').populate('animal', 'type name tag').lean();
  const latest = await Treatment.aggregate([
    { $match: { case: { $in: cases.map((c) => c._id) } } },
    { $sort: { givenAt: -1 } },
    { $group: { _id: '$case', verdict: { $first: '$verdict' }, brand: { $first: '$label.brand' } } },
  ]);
  const byCase = new Map(latest.map((t) => [String(t._id), t]));
  res.json(cases.map((c) => ({
    _id: c._id,
    village: c.village,
    signCategory: c.signCategory ?? null,
    status: c.status,
    outcome: c.outcome ?? null,
    openedAt: c.openedAt,
    isSample: c.isSample,
    farmerPhone: maskPhone(c.farmer?.phone),
    // Where the query came from: only when the farmer shared a location (or sample data). Never guessed.
    location: hasPoint(c.location) ? { lat: c.location.lat, lng: c.location.lng, source: c.location.source } : null,
    animal: c.animal,
    latestVerdict: byCase.get(String(c._id))?.verdict ?? null,
    medicine: byCase.get(String(c._id))?.brand ?? null,
  })));
});

// The case timeline: case, farmer, animal, treatments (with photo URL), check-ins.
apiRouter.get('/cases/:id', async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'bad id' });
  const c = await Case.findById(req.params.id).lean();
  if (!c) return res.status(404).json({ error: 'case not found' });
  const [farmer, animal, treatments, checkIns] = await Promise.all([
    Farmer.findById(c.farmer).lean(),
    Animal.findById(c.animal).lean(),
    Treatment.find({ case: c._id }).sort({ givenAt: 1 }).lean(),
    CheckIn.find({ case: c._id }).sort({ dueAt: 1 }).lean(),
  ]);
  res.json({
    case: c,
    farmer: publicFarmer(farmer),
    animal,
    treatments: treatments.map((t) => ({ ...t, photoPath: undefined, photoUrl: photoUrl(t.photoPath) })),
    checkIns,
  });
});

apiRouter.get('/animals/:id/passbook', async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'bad id' });
  const pb = await getPassbook(req.params.id);
  if (!pb) return res.status(404).json({ error: 'animal not found' });
  res.json({
    ...pb,
    farmer: publicFarmer(pb.farmer),
    cases: pb.cases.map((x) => ({
      ...x,
      treatments: x.treatments.map((t) => ({ ...t, photoPath: undefined, photoUrl: photoUrl(t.photoPath) })),
    })),
  });
});

// villages.json + open-case count + alert flag (an Alert in the last 7 days).
apiRouter.get('/villages', async (req, res) => {
  const since = new Date(Date.now() - LIMITS.alertWindowDays * DAY_MS);
  const [open, alerts] = await Promise.all([
    Case.aggregate([{ $match: { status: 'OPEN' } }, { $group: { _id: '$village', n: { $sum: 1 } } }]),
    Alert.find({ $or: [{ windowEnd: { $gte: since } }, { createdAt: { $gte: since } }] }).lean(),
  ]);
  const openBy = new Map(open.map((o) => [o._id, o.n]));
  res.json(loadVillages().map((v) => {
    const va = alerts.filter((a) => a.village === v.name);
    return {
      ...v,
      openCases: openBy.get(v.name) ?? 0,
      alert: va.length > 0,
      alertSigns: [...new Set(va.map((a) => a.signCategory))],
      alertIsSample: va.length > 0 && va.every((a) => a.isSample),
    };
  }));
});

// One village, zoomed in: its centre, recent alerts (with the case ids in each), and case counts.
// The dashboard pairs this with GET /api/cases?village=<name> to place each case on the map.
apiRouter.get('/villages/:name', async (req, res) => {
  const v = loadVillages().find((x) => x.name === req.params.name);
  if (!v) return res.status(404).json({ error: 'village not found' });
  const since = new Date(Date.now() - LIMITS.alertWindowDays * DAY_MS);
  const [alerts, open, closed, withLocation] = await Promise.all([
    Alert.find({ village: v.name, $or: [{ windowEnd: { $gte: since } }, { createdAt: { $gte: since } }] })
      .sort({ createdAt: -1 }).lean(),
    Case.countDocuments({ village: v.name, status: 'OPEN' }),
    Case.countDocuments({ village: v.name, status: 'CLOSED' }),
    Case.countDocuments({ village: v.name, 'location.lat': { $exists: true } }),
  ]);
  res.json({
    ...v,
    openCases: open,
    closedCases: closed,
    casesWithLocation: withLocation,
    alerts: alerts.map((a) => ({
      _id: a._id, signCategory: a.signCategory, caseCount: a.caseCount, caseIds: a.caseIds.map(String),
      windowStart: a.windowStart, windowEnd: a.windowEnd, isSample: a.isSample,
    })),
  });
});

apiRouter.get('/alerts', async (req, res) => {
  res.json(await Alert.find().sort({ createdAt: -1 }).limit(100).lean());
});

// Clean-milk proof: animal, medicine, waiting period, withdrawalEndsAt, cleanMilkIssuedAt.
apiRouter.get('/clean-milk/:treatmentId', async (req, res) => {
  if (!isId(req.params.treatmentId)) return res.status(400).json({ error: 'bad id' });
  const t = await Treatment.findById(req.params.treatmentId).lean();
  if (!t) return res.status(404).json({ error: 'treatment not found' });
  const c = await Case.findById(t.case).lean();
  const [animal, farmer] = await Promise.all([Animal.findById(c?.animal).lean(), Farmer.findById(c?.farmer).lean()]);
  res.json({
    treatmentId: t._id,
    caseId: c?._id,
    isSample: c?.isSample ?? false,
    village: c?.village,
    farmer: publicFarmer(farmer),
    animal: animal ? { _id: animal._id, type: animal.type, name: animal.name, tag: animal.tag } : null,
    medicine: { brand: t.label?.brand ?? null, productId: t.productId, saltIds: t.saltIds, verdict: t.verdict },
    givenAt: t.givenAt,
    waitingDays: t.waitingDays,
    withdrawalEndsAt: t.withdrawalEndsAt ?? null,
    cleanMilkIssuedAt: t.cleanMilkIssuedAt ?? null,
    status: t.cleanMilkIssuedAt ? 'CLEAN' : t.withdrawalEndsAt ? 'WAITING' : 'UNKNOWN',
  });
});

// Express 5 forwards async errors here.
apiRouter.use((err, req, res, _next) => {
  console.error('[api]', err);
  res.status(500).json({ error: 'server error' });
});
