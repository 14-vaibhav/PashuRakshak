// Owned by B. After the problem is chosen: ask how many doses the treater said, and how often,
// so dose reminders can run. Never prescribing: we only record what the farmer says the treater told them.
// "Don't know" means no reminders. Works as buttons tied to the case (no new conversation state).
import { Treatment } from '../../db/models.js';
import { scheduleDoseReminders } from '../../scheduler/jobs.js';
import { say, sendListQuestion, askOthersSick } from '../messages.js';
import { setState, ctxOf } from '../state.js';

export const DOSE_COUNTS = Object.freeze([1, 2, 3, 4, 5]);
export const DOSE_GAPS_HOURS = Object.freeze([8, 12, 24, 48]);

export function askDoses(farmer) {
  return sendListQuestion(farmer, 'ASK_DOSES', [
    ...DOSE_COUNTS.map((n) => ({ id: `DOSES_${n}`, key: `DOSES_${n}` })),
    { id: 'DOSES_UNKNOWN', key: 'DONT_KNOW' },
  ]);
}

function askDoseGap(farmer) {
  return sendListQuestion(farmer, 'ASK_DOSE_GAP', [
    ...DOSE_GAPS_HOURS.map((h) => ({ id: `DOSEGAP_${h}`, key: `DOSEGAP_${h}` })),
    { id: 'DOSEGAP_UNKNOWN', key: 'DONT_KNOW' },
  ]);
}

const latestTreatment = (caseId) => (caseId ? Treatment.findOne({ case: caseId }).sort({ givenAt: -1 }) : null);

/** DOSES_n / DOSES_UNKNOWN (any state; uses the case in the chat context). */
export async function onDoses(farmer, id) {
  const ctx = ctxOf(farmer);
  const tr = await latestTreatment(ctx.caseId);
  const n = Number(id.slice('DOSES_'.length));
  if (!tr || tr.verdict !== 'SAFE' || !Number.isInteger(n)) {
    // Not an allowed medicine (or "Don't know"): no dose plan, no reminders. Never a guess.
    await askOthersSick(farmer); // "Don't know" or no treatment: no reminders, never a guess
    return setState(farmer, 'IDLE', { caseId: ctx.caseId });
  }
  tr.dosesTotal = n;
  tr.dosesGiven = 1; // the dose the photo was taken for
  await tr.save();
  if (n > 1) {
    await askDoseGap(farmer);
    return setState(farmer, 'IDLE', { caseId: ctx.caseId });
  }
  await askOthersSick(farmer);
  return setState(farmer, 'IDLE', { caseId: ctx.caseId });
}

/** DOSEGAP_h / DOSEGAP_UNKNOWN: schedule the remaining doses at the stated interval. */
export async function onDoseGap(farmer, id) {
  const ctx = ctxOf(farmer);
  const tr = await latestTreatment(ctx.caseId);
  const hours = Number(id.slice('DOSEGAP_'.length));
  if (tr && tr.verdict === 'SAFE' && tr.dosesTotal > 1 && DOSE_GAPS_HOURS.includes(hours)) {
    const reminders = await scheduleDoseReminders(tr, hours);
    if (reminders.length) await say(farmer, 'DOSE_PLAN_SAVED', { count: reminders.length });
  }
  await askOthersSick(farmer);
  return setState(farmer, 'IDLE', { caseId: ctx.caseId });
}
