// Owned by B. Record-room helpers (PRD section 15). Re-exported from src/b/index.js.
import crypto from 'node:crypto';
import { Farmer, Animal, Case, Treatment, CheckIn } from './models.js';
import { ANIMALS } from '../../shared/constants.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Upsert by phone. Never overwrites a stored language or village with undefined. */
export async function findOrCreateFarmer(phone, { language, village } = {}) {
  if (!phone) throw new TypeError('findOrCreateFarmer: phone is required');
  const set = {};
  if (language !== undefined) set.language = language;
  if (village !== undefined) set.village = village;
  return Farmer.findOneAndUpdate(
    { phone: String(phone) },
    { $set: set, $setOnInsert: { phone: String(phone) } },
    { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
  );
}

/** Finds the farmer's animal of that type and name (or creates it), then opens a Case. */
export async function createCase({ farmer, animalType, animalName, problemText, signCategory, isSample = false, openedAt, reportedBy }) {
  if (!ANIMALS.includes(animalType)) throw new TypeError(`Unknown animal: ${animalType}`);
  const farmerDoc = farmer?._id ? farmer : await Farmer.findById(farmer);
  if (!farmerDoc) throw new Error('createCase: farmer not found');

  const query = { farmer: farmerDoc._id, type: animalType, name: animalName ?? null };
  let animal = await Animal.findOne(query);
  if (!animal) animal = await Animal.create({ farmer: farmerDoc._id, type: animalType, name: animalName });

  const doc = await Case.create({
    farmer: farmerDoc._id,
    animal: animal._id,
    village: farmerDoc.village,
    ...(hasPoint(farmerDoc.location) ? { location: farmerDoc.location } : {}),
    problemText,
    signCategory,
    status: 'OPEN',
    isSample,
    ...(reportedBy ? { reportedBy } : {}),
    ...(openedAt ? { openedAt } : {}),
    ...(farmerDoc.consentToShare ? { consentRecordedAt: farmerDoc.consentAt ?? new Date() } : {}),
  });
  return { case: doc, animal };
}

/** Creates the Treatment. The photo's dose is the last dose so far: withdrawalEndsAt = givenAt + milk days. */
export async function addTreatment(caseId, {
  productId, saltIds, label, photoPath, verdict, reasons, waitingDays, givenBy, dosesTotal, givenAt = new Date(),
} = {}) {
  const milk = waitingDays?.milk;
  const withdrawalEndsAt = typeof milk === 'number' ? new Date(givenAt.getTime() + milk * DAY_MS) : undefined;
  return Treatment.create({
    case: caseId,
    productId: productId ?? null,
    saltIds: saltIds ?? [],
    label,
    photoPath,
    verdict,
    reasons: reasons ?? [],
    waitingDays: waitingDays ?? { milk: null, meat: null, egg: null },
    givenBy,
    dosesTotal,
    givenAt,
    lastDoseAt: givenAt,
    withdrawalEndsAt,
  });
}

/** Animal, farmer, and every case with its treatments and check-ins, newest first. */
export async function getPassbook(animalId) {
  const animal = await Animal.findById(animalId).lean();
  if (!animal) return null;
  const farmer = await Farmer.findById(animal.farmer).lean();
  const cases = await Case.find({ animal: animal._id }).sort({ openedAt: -1 }).lean();
  const ids = cases.map((c) => c._id);
  const [treatments, checkIns] = await Promise.all([
    Treatment.find({ case: { $in: ids } }).sort({ givenAt: -1 }).lean(),
    CheckIn.find({ case: { $in: ids } }).sort({ dueAt: -1 }).lean(),
  ]);
  const byCase = (list) => (id) => list.filter((x) => String(x.case) === String(id));
  return {
    animal,
    farmer,
    cases: cases.map((c) => ({ case: c, treatments: byCase(treatments)(c._id), checkIns: byCase(checkIns)(c._id) })),
  };
}

/**
 * Closes an OPEN case with an outcome (RECOVERED, REFERRED, ESCALATED, DIED, NO_RESPONSE).
 * An already-closed case is left alone, so a recorded outcome is never overwritten. Returns null then.
 */
export async function closeCase(caseId, outcome) {
  return Case.findOneAndUpdate(
    { _id: caseId, status: 'OPEN' },
    { $set: { status: 'CLOSED', outcome, closedAt: new Date() } },
    { returnDocument: 'after' },
  );
}

// Proof codes: 8 random characters from an alphabet without look-alikes (no 0/O, 1/I/L), e.g. PR-7K3M-Q9TX.
// 31^8 ≈ 850 billion combinations, so a code cannot be guessed; it is easy to read out over a phone call.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export function makeProofCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return `PR-${s.slice(0, 4)}-${s.slice(4)}`;
}

/** "pr 7k3m q9tx", "PR7K3MQ9TX", "7K3M-Q9TX" -> "PR-7K3M-Q9TX"; anything else -> null. */
export function normalizeProofCode(input) {
  const raw = String(input ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^PR/, '');
  if (raw.length !== 8 || [...raw].some((ch) => !CODE_ALPHABET.includes(ch))) return null;
  return `PR-${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** "98765 43210", "+91 98765-43210", "919876543210" -> "919876543210" (WhatsApp format); else null. */
export function normalizePhone(input) {
  const d = String(input ?? '').replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return `91${d}`;
  if (/^91[6-9]\d{9}$/.test(d)) return d;
  return null;
}

export const hasPoint =(p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng);

/**
 * Saves a location the farmer shared on WhatsApp, and adds it to their open cases that have none.
 * Returns false (and saves nothing) when the point is not a valid lat/lng.
 */
export async function saveFarmerLocation(farmerId, { lat, lng }) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180) return false;
  const point = { lat: la, lng: ln, source: 'whatsapp', at: new Date() };
  await Farmer.updateOne({ _id: farmerId }, { $set: { location: point } });
  await Case.updateMany({ farmer: farmerId, status: 'OPEN', 'location.lat': { $exists: false } }, { $set: { location: point } });
  return true;
}

export const maskPhone =(phone) => (phone ? `••••${String(phone).slice(-4)}` : '');
