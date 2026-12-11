// Owned by B. Dashboard API, mounted at /api (PRD section 20).
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import mongoose from 'mongoose';
import { Farmer, Animal, Case, Treatment, CheckIn, Alert, Message } from '../db/models.js';
import { getPassbook, maskPhone, hasPoint } from '../db/helpers.js';
import { loadVillages } from '../receptionist/messages.js';
import { lookupProof } from '../receptionist/flows/verify.js';
import { config } from '../../shared/config.js';
import { loadUser, requireRole, villageScope, rateLimit, authRouter } from './auth.js';
import { computeTrends } from './trends.js';
import { milkStatus } from '../safety/milkRelease.js';
import { LIMITS } from '../../shared/constants.js';

export const apiRouter = express.Router();

// Who can see what (dashboard roles): see auth.js. Public: meta, verify, clean-milk proof, sign-in.
apiRouter.use(loadUser);
apiRouter.use(authRouter); // /auth/login, /auth/logout, /auth/me, /users (admins)
const STAFF = ['admin', 'vet', 'department']; // the dashboard; dairies only use Verify

const DAY_MS = 24 * 60 * 60 * 1000;
const isId = (id) => mongoose.isValidObjectId(id);
const photoUrl = (p) => (p ? `/uploads/${path.basename(p)}` : null);
// Cases a person should look at: no vet answered the call-back, or no first-aid entry fitted.
const ATTENTION_DAYS = 14;
const attentionQuery = () => ({ flags: { $exists: true, $ne: [] }, openedAt: { $gte: new Date(Date.now() - ATTENTION_DAYS * DAY_MS) } });

// data/firstaid.json (Person A's sourced library): shown on the case page word for word, with its source.
let firstAidById = null;
function firstAidEntry(id) {
  if (!firstAidById) {
    const read = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
    const sources = new Map((read(path.join(config.paths.repoRoot, 'rag', 'sources.json')) ?? []).map((s) => [s.id, s.short ?? s.id]));
    firstAidById = new Map((read(path.join(config.paths.data, 'firstaid.json'))?.entries ?? []).map((e) => [e.id, {
      title: e.title?.en ?? null, steps: e.steps?.en ?? [],
      source: e.sources?.[0] ? `${sources.get(e.sources[0].id) ?? e.sources[0].id}, ${e.sources[0].at}` : null,
    }]));
  }
  return firstAidById.get(id) ?? null;
}

// Para-vets receive farmers' numbers in their chat; on the dashboard (and the projector) they are masked.
const maskPhonesIn = (text) => text?.replace(/(?<!\d)(?:91)?[6-9]\d{9}(?!\d)/g, (p) => maskPhone(p));

const publicFarmer = (f) => (f ? {
  _id: f._id, phone: maskPhone(f.phone), name: f.name, language: f.language, village: f.village,
  role: f.role, consentToShare: f.consentToShare ?? null, channel: f.channel ?? 'whatsapp',
} : null);

apiRouter.get('/meta', (req, res) => res.json({ demoMode: config.demoMode, useFakeA: config.useFakeA }));

// Case list with farmer phone (last 4 digits only), animal, latest verdict, status.
apiRouter.get('/cases', requireRole(...STAFF), async (req, res) => {
  const q = {};
  if (req.query.village) q.village = String(req.query.village);
  if (villageScope(req)) q.village = villageScope(req); // a vet sees only their village
  if (req.query.status) q.status = String(req.query.status);
  if (req.query.attention) Object.assign(q, attentionQuery());
  const cases = await Case.find(q).sort({ openedAt: -1 }).limit(200)
    .populate('farmer', 'phone village channel').populate('animal', 'type name tag').lean();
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
    // The department sees numbers and places, never who the farmer is.
    farmerPhone: req.user.role === 'department' ? null : maskPhone(c.farmer?.phone),
    farmerChannel: c.farmer?.channel ?? 'whatsapp',
    reportedByParavet: Boolean(c.reportedBy),
    triageLevel: c.triageLevel ?? null,
    ageGroup: c.ageGroup ?? null,
    flags: c.flags ?? [],
    callback: c.callback?.status ?? null,
    // Where the query came from: only when the farmer shared a location (or sample data). Never guessed.
    location: hasPoint(c.location) ? { lat: c.location.lat, lng: c.location.lng, source: c.location.source } : null,
    animal: c.animal,
    latestVerdict: byCase.get(String(c._id))?.verdict ?? null,
    medicine: byCase.get(String(c._id))?.brand ?? null,
  })));
});

// The case timeline: case, farmer, animal, treatments (with photo URL), check-ins.
apiRouter.get('/cases/:id', requireRole('admin', 'vet'), async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'bad id' });
  const c = await Case.findById(req.params.id).lean();
  // Another village's case looks exactly like a missing one to a vet.
  if (!c || (villageScope(req) && c.village !== villageScope(req))) return res.status(404).json({ error: 'case not found' });
  const [farmer, animal, treatments, checkIns, reporter, caller] = await Promise.all([
    Farmer.findById(c.farmer).lean(),
    Animal.findById(c.animal).lean(),
    Treatment.find({ case: c._id }).sort({ givenAt: 1 }).lean(),
    CheckIn.find({ case: c._id }).sort({ dueAt: 1 }).lean(),
    c.reportedBy ? Farmer.findById(c.reportedBy).lean() : null,
    c.callback?.by ? Farmer.findById(c.callback.by).lean() : null,
  ]);
  res.json({
    case: { ...c, callback: undefined, firstAid: undefined },
    firstAid: c.firstAid ? { ...c.firstAid, at: c.firstAidAt ?? null, ...(firstAidEntry(c.firstAid.entryId) ?? {}) } : null,
    callback: c.callback ? {
      status: c.callback.status, urgent: Boolean(c.callback.urgent), askedCount: c.callback.asked?.length ?? 0,
      askedAt: c.callback.askedAt ?? null, at: c.callback.at ?? null,
      by: caller ? { name: caller.name ?? null, role: caller.role, phone: maskPhone(caller.phone) } : null,
    } : null,
    farmer: publicFarmer(farmer),
    reportedBy: reporter ? { phone: maskPhone(reporter.phone), role: reporter.role, name: reporter.name ?? null } : null,
    animal,
    // milk: may this milk be sold yet, and if not, why (the same rule as the job and VERIFY).
    treatments: await Promise.all(treatments.map(async (t) => ({
      ...t, photoPath: undefined, photoUrl: photoUrl(t.photoPath), milk: t.withdrawalEndsAt ? await milkStatus(t) : null,
    }))),
    checkIns,
  });
});

apiRouter.get('/animals/:id/passbook', requireRole('admin', 'vet'), async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'bad id' });
  const pb = await getPassbook(req.params.id);
  if (!pb || (villageScope(req) && pb.farmer?.village !== villageScope(req))) return res.status(404).json({ error: 'animal not found' });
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
apiRouter.get('/villages', requireRole(...STAFF), async (req, res) => {
  const since = new Date(Date.now() - LIMITS.alertWindowDays * DAY_MS);
  const [open, alerts] = await Promise.all([
    Case.aggregate([{ $match: { status: 'OPEN' } }, { $group: { _id: '$village', n: { $sum: 1 } } }]),
    Alert.find({ $or: [{ windowEnd: { $gte: since } }, { createdAt: { $gte: since } }] }).lean(),
  ]);
  const openBy = new Map(open.map((o) => [o._id, o.n]));
  res.json(loadVillages().map((v) => {
    // An alert covers every village within 5 km of where it started (Alert.villages).
    const va = alerts.filter((a) => a.village === v.name || a.villages?.includes(v.name));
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
apiRouter.get('/villages/:name', requireRole(...STAFF), async (req, res) => {
  const v = loadVillages().find((x) => x.name === req.params.name);
  if (!v) return res.status(404).json({ error: 'village not found' });
  const since = new Date(Date.now() - LIMITS.alertWindowDays * DAY_MS);
  const [alerts, open, closed, withLocation] = await Promise.all([
    Alert.find({ $and: [{ $or: [{ village: v.name }, { villages: v.name }] }, { $or: [{ windowEnd: { $gte: since } }, { createdAt: { $gte: since } }] }] })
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
      _id: a._id, village: a.village, villages: a.villages ?? [], signCategory: a.signCategory, caseCount: a.caseCount, caseIds: a.caseIds.map(String),
      windowStart: a.windowStart, windowEnd: a.windowEnd, isSample: a.isSample,
    })),
  });
});

// Impact numbers for the overview page. ?days=30 sets the window for the daily chart.
apiRouter.get('/stats', requireRole('admin', 'department'), async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 90);
  const now = new Date();
  const tz = 'Asia/Kolkata';
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  // The window starts at midnight India time, whatever timezone the server runs in (CI runs in UTC).
  const todayStart = new Date(`${fmt.format(now)}T00:00:00+05:30`);
  const since = new Date(todayStart.getTime() - (days - 1) * DAY_MS);
  const count = (arr) => Object.fromEntries(arr.map((x) => [x._id ?? 'NONE', x.n]));

  const [verdicts, outcomes, open, total, sample, signs, perDay, sent, answered, proofs, waiting, villages, alerts7d, triage, callbacks, firstAids, attention] =
    await Promise.all([
      Treatment.aggregate([{ $group: { _id: '$verdict', n: { $sum: 1 } } }]),
      Case.aggregate([{ $match: { status: 'CLOSED' } }, { $group: { _id: '$outcome', n: { $sum: 1 } } }]),
      Case.countDocuments({ status: 'OPEN' }),
      Case.countDocuments(),
      Case.countDocuments({ isSample: true }),
      Case.aggregate([{ $group: { _id: '$signCategory', n: { $sum: 1 } } }]),
      Case.aggregate([
        { $match: { openedAt: { $gte: since } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$openedAt', timezone: tz } }, n: { $sum: 1 } } },
      ]),
      CheckIn.countDocuments({ kind: { $in: ['DAY1', 'DAY3', 'DAY7'] }, sentAt: { $ne: null } }),
      CheckIn.countDocuments({ kind: { $in: ['DAY1', 'DAY3', 'DAY7'] }, answer: { $ne: null } }),
      Treatment.countDocuments({ cleanMilkIssuedAt: { $ne: null } }),
      Treatment.countDocuments({ withdrawalEndsAt: { $gt: now }, cleanMilkIssuedAt: null }),
      Case.aggregate([{ $group: { _id: '$village', total: { $sum: 1 }, open: { $sum: { $cond: [{ $eq: ['$status', 'OPEN'] }, 1, 0] } } } }]),
      Alert.countDocuments({ $or: [{ windowEnd: { $gte: new Date(now.getTime() - 7 * DAY_MS) } }, { createdAt: { $gte: new Date(now.getTime() - 7 * DAY_MS) } }] }),
      Case.aggregate([{ $match: { triageLevel: { $ne: null } } }, { $group: { _id: '$triageLevel', n: { $sum: 1 } } }]),
      Case.aggregate([{ $match: { 'callback.status': { $exists: true } } }, { $group: { _id: '$callback.status', n: { $sum: 1 } } }]),
      Case.countDocuments({ firstAid: { $exists: true } }),
      Case.countDocuments(attentionQuery()),
    ]);
  const impact = await impactNumbers();

  const v = count(verdicts);
  const o = count(outcomes);
  const byDay = count(perDay);
  const tl = count(triage);
  const cb = count(callbacks);
  const series = [];
  for (let i = 0; i < days; i++) {
    const d = fmt.format(new Date(since.getTime() + i * DAY_MS + 12 * 60 * 60 * 1000));
    series.push({ date: d, cases: byDay[d] ?? 0 });
  }
  res.json({
    days,
    includesSample: sample > 0,
    sampleCases: sample,
    cases: { total, open, closed: total - open },
    medicinesChecked: Object.values(v).reduce((a, b) => a + b, 0),
    verdicts: Object.fromEntries(['SAFE', 'BANNED', 'EXPIRED', 'WRONG_ANIMAL', 'NOT_IN_LIST'].map((k) => [k, v[k] ?? 0])),
    unsafeCaught: (v.BANNED ?? 0) + (v.EXPIRED ?? 0) + (v.WRONG_ANIMAL ?? 0),
    outcomes: Object.fromEntries(['RECOVERED', 'REFERRED', 'ESCALATED', 'NO_RESPONSE', 'DIED'].map((k) => [k, o[k] ?? 0])),
    sentToVet: (o.REFERRED ?? 0) + (o.ESCALATED ?? 0),
    checkIns: { sent, answered, replyRate: sent ? answered / sent : null },
    milk: { proofsIssued: proofs, waitingNow: waiting },
    signs: Object.entries(count(signs)).filter(([k]) => k !== 'NONE' && k !== 'null')
      .map(([sign, n]) => ({ sign, n })).sort((a, b) => b.n - a.n),
    perDay: series,
    villages: villages.filter((x) => x._id).map((x) => ({ name: x._id, total: x.total, open: x.open })).sort((a, b) => b.total - a.total),
    alertsLast7Days: alerts7d,
    triage: { RED: tl.RED ?? 0, AMBER: tl.AMBER ?? 0, GREEN: tl.GREEN ?? 0 },
    callbacks: { accepted: cb.ACCEPTED ?? 0, waiting: cb.WAITING ?? 0, gaveUp: cb.GAVE_UP ?? 0 },
    firstAidSent: firstAids,
    needsAttention: attention,
    impact,
  });
});

/**
 * What PashuRakshak has done, counted from real records only (sample cases are left out, so nothing
 * here is made up): farmers helped, emergencies sent to 1962 and how fast, milk held back while a
 * medicine was in the animal, unsafe medicines caught.
 */
async function impactNumbers() {
  const real = { isSample: { $ne: true } };
  const [farmers, emergencies, realCaseIds] = await Promise.all([
    Case.distinct('farmer', real),
    Case.find({ ...real, 'escalation.reportedAt': { $ne: null }, 'escalation.farmerToldAt': { $ne: null } }, 'escalation').lean(),
    Case.distinct('_id', real),
  ]);
  const [milkHeld, unsafe] = await Promise.all([
    Treatment.countDocuments({ case: { $in: realCaseIds }, withdrawalEndsAt: { $ne: null } }),
    Treatment.countDocuments({ case: { $in: realCaseIds }, verdict: { $in: ['BANNED', 'EXPIRED', 'WRONG_ANIMAL'] } }),
  ]);
  const secs = emergencies.map((c) => (new Date(c.escalation.farmerToldAt) - new Date(c.escalation.reportedAt)) / 1000)
    .filter((s) => s >= 0).sort((a, b) => a - b);
  const median = secs.length ? (secs.length % 2 ? secs[(secs.length - 1) / 2] : (secs[secs.length / 2 - 1] + secs[secs.length / 2]) / 2) : null;
  return {
    farmersHelped: farmers.length,
    emergencies: await Case.countDocuments({ ...real, outcome: 'ESCALATED' }),
    timedEmergencies: secs.length,
    medianSecondsToHelp: median === null ? null : Math.round(median),
    milkHeld,
    unsafeCaught: unsafe,
  };
}

// Live chat view: recent real conversations (sample farmers never message, so none appear here).
// Chats hold what farmers wrote: admins only.
apiRouter.get('/chats', requireRole('admin'), async (req, res) => {
  // Grouped by phone (outgoing messages carry only the phone); only people who wrote to us at least once.
  const recent = await Message.aggregate([
    { $sort: { at: -1 } },
    {
      $group: {
        _id: '$phone', lastAt: { $first: '$at' }, n: { $sum: 1 },
        wroteIn: { $max: { $cond: [{ $eq: ['$direction', 'in'] }, 1, 0] } },
      },
    },
    { $match: { wroteIn: 1 } },
    { $sort: { lastAt: -1 } },
    { $limit: 20 },
  ]);
  const farmers = await Farmer.find({ phone: { $in: recent.map((r) => r._id) } }).lean();
  const byPhone = new Map(farmers.map((f) => [f.phone, f]));
  res.json(recent.filter((r) => byPhone.has(r._id)).map((r) => {
    const f = byPhone.get(r._id);
    return { farmerId: f._id, phone: maskPhone(f.phone), village: f.village ?? null, role: f.role, lastAt: r.lastAt, messages: r.n };
  }));
});

// One conversation (both directions) plus the farmer's latest case, for the split demo view.
apiRouter.get('/chats/:farmerId', requireRole('admin'), async (req, res) => {
  if (!isId(req.params.farmerId)) return res.status(400).json({ error: 'bad id' });
  const f = await Farmer.findById(req.params.farmerId).lean();
  if (!f) return res.status(404).json({ error: 'farmer not found' });
  const [messages, latestCase] = await Promise.all([
    Message.find({ phone: f.phone }).sort({ at: -1 }).limit(150).lean(),
    Case.findOne({ farmer: f._id }).sort({ openedAt: -1 }).lean(),
  ]);
  res.json({
    farmer: publicFarmer(f),
    latestCaseId: latestCase?._id ?? null,
    messages: messages.reverse().map((m) => ({ _id: m._id, direction: m.direction, kind: m.kind, text: maskPhonesIn(m.text), options: m.options, at: m.at })),
  });
});

// Public proof check (the Verify page and the QR code use it). Shows only what a dairy needs: no phone,
// no internal ids. The same lookup answers "VERIFY <code>" on WhatsApp / SMS.
// Public, but rate-limited per address so codes cannot be tried in bulk.
const verifyLimit = rateLimit({ windowMs: 60 * 1000, max: 30, key: (req) => req.ip });
apiRouter.get('/verify/:code', verifyLimit, async (req, res) => {
  const { treatmentId, ...proof } = await lookupProof(req.params.code);
  res.status(proof.status === 'NOT_FOUND' ? 404 : 200).json(proof);
});

// "Cases rising" early warning (see trends.js). A vet sees their own village only.
apiRouter.get('/trends', requireRole(...STAFF), async (req, res) => {
  res.json(await computeTrends({ village: villageScope(req) }));
});

apiRouter.get('/alerts', requireRole(...STAFF), async (req, res) => {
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
    proofCode: t.proofCode ?? null,
    ...(await milkStatus(t)), // status CLEAN / WAITING / UNKNOWN, blockers, endsAt: the same rule as the job
  });
});

// Express 5 forwards async errors here.
apiRouter.use((err, req, res, _next) => {
  console.error('[api]', err);
  res.status(500).json({ error: 'server error' });
});
