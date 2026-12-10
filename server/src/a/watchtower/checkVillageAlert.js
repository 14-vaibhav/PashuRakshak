// Watchtower (PRD section 20): counts similar cases near a village per week and
// raises a "possible outbreak" alert once per window.
//
// "Near" = within LIMITS.alertRadiusKm (5 km) of the reporting village. A case is placed at the
// location the farmer shared, else at its village's lat/lng from data/villages.json. A village with
// no coordinates only counts its own cases (the old same-village rule).
// One alert per cluster: if any village within the radius already raised an alert for this sign
// in this window, no second alert is raised.
//
// Safety: the alert is always "possible" and never names a disease. The words
// are B's vet-reviewed sentences (getSentence), never generated here.
//
// Import rule: B's models and getSentence are loaded INSIDE the function, so
// this file never imports B at the top level (no import cycles).
import fs from 'node:fs';
import path from 'node:path';
import { LIMITS, SIGN_CATEGORIES } from '../../shared/constants.js';
import { config } from '../../shared/config.js';
import { sendText } from '../whatsapp/send.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const EARTH_RADIUS_KM = 6371;

let villageCache = null;
function loadVillages() {
  if (!villageCache) {
    const file = path.join(config.paths.data, 'villages.json');
    villageCache = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  }
  return villageCache;
}

// Tests may replace sendText and the village list.
export const _deps = { sendText, loadVillages };

/** Great-circle distance in km between two { lat, lng } points. */
export function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

const isPoint = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);

/** name -> { lat, lng } for every village in data/villages.json that has coordinates. */
function villageCoords() {
  const map = new Map();
  for (const v of _deps.loadVillages() ?? []) {
    if (v?.name && isPoint(v)) map.set(v.name, { lat: v.lat, lng: v.lng });
  }
  return map;
}

/**
 * The cluster around a village: a test "is this point / village near?" and the names of nearby villages.
 * Without coordinates for the village, only the village itself is near.
 */
function clusterAround(village) {
  const coords = villageCoords();
  const center = coords.get(village);
  const radius = LIMITS.alertRadiusKm;
  if (!center) {
    return { center: null, villages: [village], near: (name) => name === village };
  }
  const villages = [...coords].filter(([, p]) => distanceKm(center, p) <= radius).map(([name]) => name);
  if (!villages.includes(village)) villages.unshift(village);
  const near = (name, point) => {
    if (isPoint(point)) return distanceKm(center, point) <= radius;
    if (name === village) return true;
    const p = coords.get(name);
    return Boolean(p) && distanceKm(center, p) <= radius;
  };
  return { center, villages, near };
}

export async function checkVillageAlert({ village, signCategory, at = new Date(), force = false } = {}) {
  if (typeof village !== 'string' || !village.trim()) throw new RangeError('checkVillageAlert needs a village');
  if (!SIGN_CATEGORIES.includes(signCategory)) throw new RangeError(`checkVillageAlert: unknown signCategory "${signCategory}"`);
  const windowEnd = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(windowEnd.getTime())) throw new RangeError('checkVillageAlert: "at" is not a valid date');

  const { Case, Farmer, Alert } = await import('../../b/db/models.js');
  const { getSentence } = await import('../../b/index.js');

  const cluster = clusterAround(village);
  const windowStart = new Date(windowEnd.getTime() - LIMITS.alertWindowDays * DAY_MS);
  const recent = await Case.find({ signCategory, openedAt: { $gt: windowStart, $lte: windowEnd } })
    .select('_id village location')
    .lean();
  const cases = recent.filter((c) => cluster.near(c.village, c.location));
  const count = cases.length;

  if (count < LIMITS.alertCaseThreshold && !force) return { alert: null, count };

  // Only one alert per cluster + sign per window: a nearby village's alert covers this one.
  const existing = await Alert.findOne({
    signCategory,
    windowEnd: { $gt: windowStart, $lte: windowEnd },
    $or: [{ village: { $in: cluster.villages } }, { villages: village }],
  }).lean();
  if (existing) return { alert: null, count };

  const alert = await Alert.create({
    village,
    villages: cluster.villages,
    signCategory,
    caseCount: count,
    caseIds: cases.map((c) => c._id),
    windowStart,
    windowEnd,
    sentAt: new Date(),
    notifiedPhones: [],
  });

  // Tell everyone near. WhatsApp users only: SMS / IVR farmers are reached by B's channels.
  // A person who shared a location is placed there; otherwise at their village.
  const candidates = await Farmer.find({
    channel: { $in: ['whatsapp', null] },
    $or: [{ village: { $in: cluster.villages } }, { location: { $exists: true } }],
  }).lean();
  const people = candidates.filter((p) => cluster.near(p.village, p.location));

  const notified = [];
  for (const person of people) {
    const lang = person.language || 'hi';
    let text;
    if (person.role === 'paravet' || person.role === 'vet') text = getSentence('ALERT_VET', lang, { village, count });
    else if (person.village === village) text = getSentence('ALERT_NEIGHBOUR', lang, { village });
    else text = getSentence('ALERT_NEARBY', lang, { village });
    try {
      await _deps.sendText(person.phone, text);
      notified.push(person.phone);
    } catch (err) {
      console.error(`[watchtower] could not notify ${person.phone}: ${err.message}`);
    }
  }

  alert.notifiedPhones = notified;
  await alert.save();
  console.log(`[watchtower] possible outbreak near ${village} (${signCategory}): ${count} cases within ${LIMITS.alertRadiusKm} km, ${cluster.villages.length} village(s), ${notified.length}/${people.length} notified`);
  return { alert: alert.toObject(), count };
}
