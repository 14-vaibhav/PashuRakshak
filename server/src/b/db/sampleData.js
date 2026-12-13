// Owned by B. Sample data for the dashboard and the demo (isSample: true). Used by `npm run seed` and POST /demo/reset.
// Sample farmers use fake phone numbers starting with SAMPLE_PHONE_PREFIX. No real people.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../shared/config.js';
import { Farmer, Animal, Case, Treatment, CheckIn, Alert, Message } from './models.js';
import { SIGN_CATEGORIES } from '../../shared/constants.js';
import { makeProofCode } from './helpers.js';

export const SAMPLE_PHONE_PREFIX = '9100000';
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A made-up map point for a sample case, about 0.5-1.5 km from the village centre.
 * Cases with the same sign in the same village sit in one "hamlet", so a cluster looks like a cluster.
 * Marked source: 'sample'. Real points only ever come from a farmer sharing their WhatsApp location.
 */
function samplePoint(village, sign, i) {
  const s = Math.max(0, SIGN_CATEGORIES.indexOf(sign));
  const angle = s * 0.9;
  const r = 0.006 + (s % 3) * 0.004;
  const jitter = i * 2.4;
  return {
    lat: +(village.lat + r * Math.sin(angle) + 0.0012 * Math.sin(jitter)).toFixed(5),
    lng: +(village.lng + r * Math.cos(angle) + 0.0012 * Math.cos(jitter)).toFixed(5),
    source: 'sample',
  };
}

const loadVillages = () => JSON.parse(fs.readFileSync(path.join(config.paths.data, 'villages.json'), 'utf8'));

// Fixed, made-up sample cases: [village index, animal, sign, days ago, outcome, verdict].
// Village 0 (the demo village) gets 2 LOOSE_DUNG cases this week, so one live case raises the alert.
const SAMPLES = [
  [0, 'cattle', 'LOOSE_DUNG', 2, null, 'SAFE'],
  [0, 'buffalo', 'LOOSE_DUNG', 4, null, 'NOT_IN_LIST'],
  [0, 'goat', 'SKIN', 12, 'RECOVERED', 'SAFE'],
  [0, 'cattle', 'UDDER', 20, 'RECOVERED', 'SAFE'],
  [0, 'cattle', 'FEVER', 30, 'REFERRED', 'EXPIRED'],
  [1, 'cattle', 'FEVER', 1, null, 'SAFE'],
  [1, 'cattle', 'FEVER', 2, null, 'NOT_IN_LIST'],
  [1, 'buffalo', 'FEVER', 3, null, 'SAFE'],
  [1, 'sheep', 'LAMENESS', 9, 'RECOVERED', 'SAFE'],
  [1, 'goat', 'NOT_EATING', 15, 'NO_RESPONSE', 'NOT_IN_LIST'],
  [2, 'poultry', 'BREATHING', 3, 'ESCALATED', 'WRONG_ANIMAL'],
  [2, 'cattle', 'SWELLING', 6, 'ESCALATED', 'SAFE'],
  [2, 'pig', 'SKIN', 11, 'RECOVERED', 'SAFE'],
  [2, 'cattle', 'UDDER', 18, 'RECOVERED', 'SAFE'],
  [2, 'buffalo', 'NOT_EATING', 25, 'REFERRED', 'BANNED'],
  [3, 'goat', 'LOOSE_DUNG', 5, null, 'SAFE'],
  [3, 'cattle', 'OTHER', 8, 'RECOVERED', 'NOT_IN_LIST'],
  [3, 'sheep', 'SKIN', 14, 'RECOVERED', 'SAFE'],
  [3, 'cattle', 'FEVER', 21, 'REFERRED', 'SAFE'],
  [3, 'buffalo', 'UDDER', 28, 'RECOVERED', 'SAFE'],
];

// The medicine each sample case shows, by productId in data/products.json (real brands from company
// catalogues), so the demo shows real medicine names. Only a record of what a sample farmer gave: never
// advice. The verdicts above stay made up (no salt is vet-checked yet). The BANNED sample is a label with
// only the salt name: no product in the list has a banned salt.
const SAMPLE_MEDICINES = [
  'PRD-00113', 'PRD-00004', 'PRD-00053', 'PRD-00109', 'PRD-00093',
  'PRD-00006', 'PRD-00057', 'PRD-00005', 'PRD-00017', 'PRD-00088',
  'PRD-00001', 'PRD-00045', 'PRD-00103', 'PRD-00003', { salt: 'SALT-0044' },
  'PRD-00027', 'PRD-00087', 'PRD-00050', 'PRD-00016', 'PRD-00014',
];

/** { productId, saltIds, label } for sample case i. Falls back to a placeholder if the lists change. */
export function sampleMedicine(i) {
  const read = (f) => {
    try { return JSON.parse(fs.readFileSync(path.join(config.paths.data, f), 'utf8')); } catch { return []; }
  };
  const salts = new Map(read('salts.json').map((s) => [s.saltId, s]));
  const pick = SAMPLE_MEDICINES[i];
  const saltNames = (ids) => ids.map((id) => salts.get(id)?.name).filter(Boolean).join(' + ') || undefined;
  if (pick?.salt && salts.has(pick.salt)) {
    const name = salts.get(pick.salt).name;
    return { productId: null, saltIds: [pick.salt], label: { brand: name, salt: name } };
  }
  const p = read('products.json').find((x) => x.productId === pick);
  if (p) return { productId: p.productId, saltIds: p.saltIds, label: { brand: p.brand, salt: saltNames(p.saltIds), strength: p.strength } };
  return { productId: null, saltIds: [], label: { brand: `Sample medicine ${String.fromCharCode(65 + (i % 6))}` } };
}

// Made-up symptom answers for a sample case. The level comes from the real rules (flows/triage.js).
const CALM = { AGE: 'ADULT', SINCE: 'TODAY', EATING: 'YES', STANDING: 'YES', SHIVERING: 'NO', DUNG_BLOOD: 'NO', MILK_CLOTS: 'NO', LEG_WEIGHT: 'YES' };
const WORRYING = { ...CALM, SINCE: 'FEW_DAYS', EATING: 'LITTLE', SHIVERING: 'YES' };
// Sample problem -> its entry in data/firstaid.json.
const FIRST_AID = {
  FEVER: 'FEVER', LOOSE_DUNG: 'LOOSE_DUNG', SKIN: 'WOUND_SMALL', UDDER: 'UDDER', LAMENESS: 'LAMENESS',
  NOT_EATING: 'NOT_EATING', BREATHING: 'BREATHING', SWELLING: 'SWELLING_SUDDEN', OTHER: 'GENERAL',
};
async function sampleTriage({ sign, type, outcome, openedAt, paravet }) {
  // Loaded here, not at the top: the conversation flows import this file.
  const { questionsFor, triageLevel } = await import('../receptionist/flows/triage.js');
  const { DANGER_SIGN_CATEGORIES } = await import('../safety/dangerWords.js');
  const danger = DANGER_SIGN_CATEGORIES.includes(sign);
  const said = outcome === 'RECOVERED' ? CALM : WORRYING;
  const answers = danger ? {} : Object.fromEntries(questionsFor(sign, { askAge: type !== 'poultry' }).map((q) => [q, said[q]]));
  const level = danger ? 'RED' : triageLevel(answers, sign);
  const entryId = FIRST_AID[sign] ?? 'GENERAL';
  // Who called back: an open case is waiting, one nobody answered, the rest were accepted.
  const status = outcome === 'NO_RESPONSE' ? 'GAVE_UP' : outcome ? 'ACCEPTED' : 'WAITING';
  const called = level !== 'GREEN' || entryId === 'GENERAL';
  const flags = [...(entryId === 'GENERAL' ? ['NO_FIRST_AID_MATCH'] : []), ...(called && status === 'GAVE_UP' ? ['NO_VET_RESPONSE'] : [])];
  return {
    triage: Object.entries(answers).map(([question, answer]) => ({ question, answer, answeredAt: openedAt })),
    triageLevel: level,
    ...(answers.AGE ? { ageGroup: answers.AGE } : {}),
    firstAid: { entryId, how: entryId === 'GENERAL' ? 'GENERAL' : 'TREE', score: entryId === 'GENERAL' ? 0 : 1 },
    firstAidAt: openedAt,
    ...(flags.length ? { flags } : {}),
    ...(called ? {
      callback: { status, urgent: level === 'RED', asked: [paravet._id], askedAt: openedAt, ...(status === 'ACCEPTED' ? { by: paravet._id, at: new Date(openedAt.getTime() + 4 * 60 * 1000) } : {}) },
    } : {}),
  };
}

/** Inserts the sample farmers, para-vets, cases, treatments, check-ins and one sample alert. */
export async function seedSampleData({ now = new Date(), paravetPhone } = {}) {
  const villages = loadVillages();
  const n = (i) => String(i).padStart(5, '0');
  const ago = (days) => new Date(now.getTime() - days * DAY_MS);

  const paravets = [];
  for (const [vi, v] of villages.entries()) {
    paravets[vi] = await Farmer.findOneAndUpdate(
      { phone: `${SAMPLE_PHONE_PREFIX}${n(900 + vi)}` },
      { $set: { name: `Sample para-vet ${v.name}`, role: 'paravet', village: v.name, language: 'kn' } },
      { upsert: true, returnDocument: 'after' },
    );
  }
  // Optional: a real phone as the demo village's para-vet, so escalations arrive on a real WhatsApp.
  if (paravetPhone) {
    paravets[0] = await Farmer.findOneAndUpdate(
      { phone: String(paravetPhone) },
      { $set: { role: 'paravet', village: villages[0].name } },
      { upsert: true, returnDocument: 'after' },
    );
  }

  const cases = [];
  for (const [i, [vi, type, sign, daysAgo, outcome, verdict]] of SAMPLES.entries()) {
    const village = villages[vi].name;
    const location = samplePoint(villages[vi], sign, i);
    const basicPhone = i % 5 === 4;
    const farmer = await Farmer.findOneAndUpdate(
      { phone: `${SAMPLE_PHONE_PREFIX}${n(i + 1)}` },
      {
        $set: {
          name: `Sample farmer ${i + 1}`, village, language: i % 2 ? 'kn' : 'hi', role: 'farmer',
          consentToShare: true, consentAt: ago(daysAgo), linkedParavet: paravets[vi]._id, location,
          // Every 5th sample farmer has a basic phone: reported by the para-vet, follow-ups by SMS.
          channel: basicPhone ? 'sms' : 'whatsapp', ...(basicPhone ? { onboardedBy: paravets[vi]._id } : {}),
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
    const animal = await Animal.create({ farmer: farmer._id, type, name: `${type} ${i + 1}`, tag: `S-${n(i + 1)}` });
    const openedAt = ago(daysAgo);
    const closed = Boolean(outcome);
    // A case closes on the day its deciding answer came in (day 1 worse, day 3 same, day 7 yes...).
    const closeDay = { ESCALATED: 1, NO_RESPONSE: 2, REFERRED: 3, RECOVERED: 7 }[outcome] ?? 3;
    const closedAt = closed ? new Date(Math.min(openedAt.getTime() + closeDay * DAY_MS, now.getTime())) : undefined;
    const c = await Case.create({
      farmer: farmer._id, animal: animal._id, village, location, signCategory: sign, problemText: `Sample: ${sign}`,
      openedAt, status: closed ? 'CLOSED' : 'OPEN', outcome, closedAt,
      consentRecordedAt: openedAt, isSample: true,
      ...(await sampleTriage({ sign, type, outcome, openedAt, paravet: paravets[vi] })),
      ...(basicPhone ? { reportedBy: paravets[vi]._id } : {}),
    });
    const milk = verdict === 'SAFE' && ['cattle', 'buffalo', 'goat', 'sheep'].includes(type) ? 3 : null;
    await Treatment.create({
      case: c._id, ...sampleMedicine(i), verdict,
      reasons: verdict === 'SAFE' ? [] : [`${verdict}:SAMPLE`],
      waitingDays: { milk, meat: null, egg: null },
      givenAt: openedAt,
      lastDoseAt: openedAt,
      ...(milk ? { dosesTotal: 1, dosesGiven: 1 } : {}), // one dose, confirmed: the release rule holds
      withdrawalEndsAt: milk ? new Date(openedAt.getTime() + milk * DAY_MS) : undefined,
      cleanMilkIssuedAt: milk && daysAgo >= milk ? new Date(openedAt.getTime() + milk * DAY_MS) : undefined,
      proofCode: milk && daysAgo >= milk ? makeProofCode() : undefined,
    });
    // Check-ins stop at the answer that ended the case, so the history always matches the outcome.
    const plan = {
      ESCALATED: [['DAY1', 1, 'WORSE']],
      REFERRED: [['DAY1', 1, 'BETTER'], ['DAY3', 3, 'SAME']],
    }[outcome] ?? [['DAY1', 1, 'BETTER'], ['DAY3', 3, 'BETTER'], ['DAY7', 7, 'YES']];
    const checkIns = plan
      .filter(([, d]) => d <= daysAgo)
      .map(([kind, d, answer]) => ({
        case: c._id, kind, dueAt: new Date(openedAt.getTime() + d * DAY_MS), sentAt: new Date(openedAt.getTime() + d * DAY_MS),
        answer: outcome === 'NO_RESPONSE' ? null : answer,
        actionTaken: outcome === 'NO_RESPONSE' ? 'NO_RESPONSE'
          : { WORSE: 'ESCALATED', SAME: kind === 'DAY3' ? 'REFERRED' : 'CONTINUE', YES: 'RECOVERED' }[answer] ?? 'CONTINUE',
      }));
    if (checkIns.length) await CheckIn.insertMany(checkIns);
    cases.push(c);
  }

  // One sample alert so the map shows a red village (village 1: three FEVER cases this week).
  const feverIds = cases.filter((c) => c.village === villages[1].name && c.signCategory === 'FEVER' && c.status === 'OPEN').map((c) => c._id);
  await Alert.create({
    village: villages[1].name, villages: [villages[1].name], signCategory: 'FEVER', caseCount: feverIds.length, caseIds: feverIds,
    windowStart: ago(7), windowEnd: now, sentAt: ago(1), notifiedPhones: [], isSample: true,
  });

  return { cases: cases.length, villages: villages.length };
}

/** Removes sample data only. */
export async function clearSampleData() {
  const sampleCases = await Case.find({ isSample: true }).distinct('_id');
  await Promise.all([
    Treatment.deleteMany({ case: { $in: sampleCases } }),
    CheckIn.deleteMany({ case: { $in: sampleCases } }),
    Alert.deleteMany({ isSample: true }),
  ]);
  await Case.deleteMany({ isSample: true });
  const sampleFarmers = await Farmer.find({ phone: { $regex: `^${SAMPLE_PHONE_PREFIX}` } }).distinct('_id');
  await Animal.deleteMany({ farmer: { $in: sampleFarmers } });
  await Farmer.deleteMany({ _id: { $in: sampleFarmers } });
}

/**
 * POST /demo/reset: deletes every live case, animal, treatment, check-in and alert, resets live
 * farmers' chat state (they keep language, village and consent), then re-seeds the sample data.
 */
export async function resetDemoData() {
  await Message.deleteMany({}); // the live-chat log starts fresh for each rehearsal
  const liveCases = await Case.find({ isSample: { $ne: true } }).distinct('_id');
  await Promise.all([
    Treatment.deleteMany({ case: { $in: liveCases } }),
    CheckIn.deleteMany({ case: { $in: liveCases } }),
    Alert.deleteMany({ isSample: { $ne: true } }),
  ]);
  await Case.deleteMany({ _id: { $in: liveCases } });
  const liveFarmers = await Farmer.find({ phone: { $not: { $regex: `^${SAMPLE_PHONE_PREFIX}` } } }).distinct('_id');
  await Animal.deleteMany({ farmer: { $in: liveFarmers } });
  await Farmer.updateMany({ _id: { $in: liveFarmers } }, { $set: { convState: 'IDLE', convContext: {} } });
  await clearSampleData();
  return seedSampleData();
}
