// Watchtower (PRD section 20): counts similar cases per village per week and
// raises a "possible outbreak" alert once per window.
//
// Safety: the alert is always "possible" and never names a disease. The words
// are B's vet-reviewed sentences (getSentence), never generated here.
//
// Import rule: B's models and getSentence are loaded INSIDE the function, so
// this file never imports B at the top level (no import cycles).
import { LIMITS, SIGN_CATEGORIES } from '../../shared/constants.js';
import { sendText } from '../whatsapp/send.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// Tests may replace sendText.
export const _deps = { sendText };

export async function checkVillageAlert({ village, signCategory, at = new Date(), force = false } = {}) {
  if (typeof village !== 'string' || !village.trim()) throw new RangeError('checkVillageAlert needs a village');
  if (!SIGN_CATEGORIES.includes(signCategory)) throw new RangeError(`checkVillageAlert: unknown signCategory "${signCategory}"`);
  const windowEnd = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(windowEnd.getTime())) throw new RangeError('checkVillageAlert: "at" is not a valid date');

  const { Case, Farmer, Alert } = await import('../../b/db/models.js');
  const { getSentence } = await import('../../b/index.js');

  const windowStart = new Date(windowEnd.getTime() - LIMITS.alertWindowDays * DAY_MS);
  const cases = await Case.find({ village, signCategory, openedAt: { $gt: windowStart, $lte: windowEnd } })
    .select('_id')
    .lean();
  const count = cases.length;

  if (count < LIMITS.alertCaseThreshold && !force) return { alert: null, count };

  // Only one alert per village + sign per window.
  const existing = await Alert.findOne({ village, signCategory, windowEnd: { $gt: windowStart, $lte: windowEnd } }).lean();
  if (existing) return { alert: null, count };

  const alert = await Alert.create({
    village,
    signCategory,
    caseCount: count,
    caseIds: cases.map((c) => c._id),
    windowStart,
    windowEnd,
    sentAt: new Date(),
    notifiedPhones: [],
  });

  // Tell the village. WhatsApp users only: SMS / IVR farmers are reached by B's channels.
  const people = await Farmer.find({ village, channel: { $in: ['whatsapp', null] } }).lean();
  const notified = [];
  for (const person of people) {
    const lang = person.language || 'hi';
    const text = person.role === 'paravet' || person.role === 'vet'
      ? getSentence('ALERT_VET', lang, { village, count })
      : getSentence('ALERT_NEIGHBOUR', lang, { village });
    try {
      await _deps.sendText(person.phone, text);
      notified.push(person.phone);
    } catch (err) {
      console.error(`[watchtower] could not notify ${person.phone}: ${err.message}`);
    }
  }

  alert.notifiedPhones = notified;
  await alert.save();
  console.log(`[watchtower] possible outbreak in ${village} (${signCategory}): ${count} cases, ${notified.length}/${people.length} notified`);
  return { alert: alert.toObject(), count };
}
