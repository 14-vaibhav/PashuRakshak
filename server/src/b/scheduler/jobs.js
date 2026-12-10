// Owned by B. What each scheduled job does (PRD section 19).
// Each job gets { caseId, checkInId }. The CheckIn is created first, then scheduled.
import { Farmer, Case, Treatment, CheckIn } from '../db/models.js';
import { config } from '../../shared/config.js';
import { scheduler } from './agenda.js';
import { say, sendCheckInQuestion } from '../receptionist/messages.js';
import { markNoResponse } from '../receptionist/escalate.js';
import { callbackTimeout } from '../receptionist/flows/callback.js';
import { makeProofCode } from '../db/helpers.js';
import { milkReleaseCheck } from '../safety/milkRelease.js';

const MIN_MS = 60 * 1000;
const HOUR_MS = 60 * MIN_MS;

export const JOB_NAMES = Object.freeze([
  'dose-reminder', 'checkin-day1', 'checkin-day3', 'checkin-day7', 'no-reply-retry', 'waiting-period-end',
  'vet-callback-timeout',
]);
export const JOB_BY_KIND = Object.freeze({
  DOSE: 'dose-reminder', DAY1: 'checkin-day1', DAY3: 'checkin-day3', DAY7: 'checkin-day7', WAITING_END: 'waiting-period-end',
});
const CHECKIN_JOBS = ['checkin-day1', 'checkin-day3', 'checkin-day7', 'no-reply-retry'];

const jobData = (checkIn) => ({ caseId: String(checkIn.case), checkInId: String(checkIn._id) });

async function createAndSchedule({ caseId, kind, dueAt, treatmentId }) {
  const checkIn = await CheckIn.create({ case: caseId, kind, dueAt, treatment: treatmentId });
  await scheduler.schedule(dueAt, JOB_BY_KIND[kind], jobData(checkIn));
  return checkIn;
}

/** Day 1 / 3 / 7 check-ins for a case. Safe to call twice: does nothing if they already exist. */
export async function scheduleCaseFollowUps(caseDoc) {
  if (await CheckIn.exists({ case: caseDoc._id, kind: 'DAY1' })) return [];
  const start = new Date(caseDoc.openedAt ?? Date.now()).getTime();
  const d = config.checkinDelaysMin;
  return Promise.all([
    createAndSchedule({ caseId: caseDoc._id, kind: 'DAY1', dueAt: new Date(start + d.day1 * MIN_MS) }),
    createAndSchedule({ caseId: caseDoc._id, kind: 'DAY3', dueAt: new Date(start + d.day3 * MIN_MS) }),
    createAndSchedule({ caseId: caseDoc._id, kind: 'DAY7', dueAt: new Date(start + d.day7 * MIN_MS) }),
  ]);
}

/** MILK_SAFE at withdrawalEndsAt. Only for a SAFE verdict with a known milk waiting period. */
export async function scheduleWaitingPeriodEnd(treatment) {
  if (treatment.verdict !== 'SAFE' || !treatment.withdrawalEndsAt) return null;
  return createAndSchedule({
    caseId: treatment.case, kind: 'WAITING_END', dueAt: treatment.withdrawalEndsAt, treatmentId: treatment._id,
  });
}

/** A dose was confirmed: move the waiting-period-end job to the new end date (old job cancelled). */
export async function rescheduleWaitingPeriodEnd(treatment) {
  if (treatment.verdict !== 'SAFE' || !treatment.withdrawalEndsAt) return null;
  const ci = await CheckIn.findOne({ treatment: treatment._id, kind: 'WAITING_END' });
  if (!ci) return null; // none was scheduled (e.g. not a milk animal)
  await scheduler.cancel({ name: 'waiting-period-end', data: { checkInId: String(ci._id) } });
  ci.dueAt = treatment.withdrawalEndsAt;
  await ci.save();
  await scheduler.schedule(ci.dueAt, 'waiting-period-end', jobData(ci));
  return ci;
}

/**
 * Dose reminders: only the dose count and interval that the label or the treater stated.
 * Never invented: with no stated count/interval there are no reminders.
 */
export async function scheduleDoseReminders(treatment, intervalHours) {
  if (treatment.verdict !== 'SAFE') return []; // never remind anyone to give a medicine that is not allowed
  if (!(treatment.dosesTotal > 1) || !(intervalHours > 0)) return [];
  const first = new Date(treatment.givenAt ?? Date.now()).getTime();
  const out = [];
  for (let n = 1; n < treatment.dosesTotal; n++) {
    out.push(await createAndSchedule({
      caseId: treatment.case, kind: 'DOSE', dueAt: new Date(first + n * intervalHours * HOUR_MS), treatmentId: treatment._id,
    }));
  }
  return out;
}

/** Case closed: cancel its pending check-in jobs. Dose reminders and MILK_SAFE still run. */
export async function cancelCaseCheckIns(caseId) {
  await scheduler.cancel({ names: CHECKIN_JOBS, data: { caseId: String(caseId) } });
  await CheckIn.updateMany(
    // actionTaken null: a check-in already marked (e.g. SKIPPED_DEMO) keeps its note.
    { case: caseId, kind: { $in: ['DAY1', 'DAY3', 'DAY7'] }, sentAt: null, answer: null, actionTaken: null },
    { $set: { actionTaken: 'CANCELLED_CASE_CLOSED' } },
  );
}

// ---------- job handlers ----------

async function load(checkInId) {
  const checkIn = await CheckIn.findById(checkInId);
  if (!checkIn) return {};
  const c = await Case.findById(checkIn.case);
  const farmer = c ? await Farmer.findById(c.farmer) : null;
  return { checkIn, c, farmer };
}

async function sendCheckIn({ checkInId }) {
  const { checkIn, c, farmer } = await load(checkInId);
  if (!checkIn || !farmer || c.status !== 'OPEN' || checkIn.answer) return;
  await sendCheckInQuestion(farmer, checkIn.kind);
  checkIn.sentAt = new Date();
  await checkIn.save();
  // Point the chat at this check-in. A farmer mid-photo keeps their state; the buttons still work.
  // Symptom questions left unanswered are stale by now (a check-in comes a day later): the check-in wins.
  const ctx = { ...(farmer.convContext ?? {}), checkInId: String(checkIn._id) };
  const update = { convContext: ctx };
  if (['IDLE', 'AWAITING_CHECKIN', 'AWAITING_TRIAGE'].includes(farmer.convState)) {
    update.convState = 'AWAITING_CHECKIN';
    delete ctx.triage;
  }
  await Farmer.updateOne({ _id: farmer._id }, { $set: update });
  const retryAt = new Date(Date.now() + config.checkinDelaysMin.noReplyRetry * MIN_MS);
  await scheduler.schedule(retryAt, 'no-reply-retry', jobData(checkIn));
}

async function noReplyRetry({ checkInId }) {
  const { checkIn, c, farmer } = await load(checkInId);
  if (!checkIn || !farmer || c.status !== 'OPEN' || checkIn.answer) return;
  if (checkIn.retries < 1) {
    await say(farmer, 'NO_REPLY_RETRY');
    await sendCheckInQuestion(farmer, checkIn.kind);
    checkIn.retries += 1;
    await checkIn.save();
    const retryAt = new Date(Date.now() + config.checkinDelaysMin.noReplyRetry * MIN_MS);
    await scheduler.schedule(retryAt, 'no-reply-retry', jobData(checkIn));
    return;
  }
  checkIn.actionTaken = 'NO_RESPONSE';
  await checkIn.save();
  await markNoResponse(farmer, c._id);
}

async function waitingPeriodEnd({ checkInId, asOf }) {
  const { checkIn, farmer } = await load(checkInId);
  if (!checkIn || !farmer) return;
  const tr = await Treatment.findById(checkIn.treatment);
  if (!tr || tr.cleanMilkIssuedAt) return;
  // Checked again here, so an old or early job can never release the milk (safety/milkRelease.js).
  // asOf: the demo jumps to the end date (DEMO_MODE only).
  const now = config.demoMode && asOf ? new Date(asOf) : new Date();
  const { blockers, endsAt, waitFor } = await milkReleaseCheck(tr, now);
  if (blockers.length) {
    checkIn.actionTaken = `MILK_HELD:${blockers.join(',')}`;
    // Own period over, only another medicine still waiting: try again when that one ends.
    if (blockers.every((b) => b === 'OTHER_MEDICINE_WAITING') && waitFor && endsAt <= now) {
      checkIn.dueAt = waitFor;
      await scheduler.schedule(waitFor, 'waiting-period-end', jobData(checkIn));
    }
    await checkIn.save();
    return;
  }
  // Issue the proof first, with its code, so the message can carry it (a dairy checks it from any phone).
  tr.cleanMilkIssuedAt = new Date();
  tr.proofCode = tr.proofCode ?? (await uniqueProofCode());
  await tr.save();
  await say(farmer, 'MILK_SAFE', { brand: tr.label?.brand ?? tr.productId ?? '', code: tr.proofCode }, { voice: true });
  checkIn.sentAt = new Date();
  checkIn.actionTaken = 'MILK_SAFE_SENT';
  await checkIn.save();
}

/** A proof code not used by any other treatment (a clash is astronomically unlikely, but checked). */
export async function uniqueProofCode() {
  for (;;) {
    const code = makeProofCode();
    if (!(await Treatment.exists({ proofCode: code }))) return code;
  }
}

async function doseReminder({ checkInId }) {
  const { checkIn, farmer } = await load(checkInId);
  if (!checkIn || !farmer || checkIn.answer) return;
  const tr = await Treatment.findById(checkIn.treatment);
  if (!tr || tr.verdict !== 'SAFE' || tr.dosesGiven >= tr.dosesTotal) return;
  await sendCheckInQuestion(farmer, 'DOSE', {
    doseNumber: tr.dosesGiven + 1, dosesTotal: tr.dosesTotal, brand: tr.label?.brand ?? '',
  });
  checkIn.sentAt = new Date();
  await checkIn.save();
  await Farmer.updateOne({ _id: farmer._id }, { $set: { 'convContext.checkInId': String(checkIn._id) } });
}

const HANDLERS = {
  'checkin-day1': sendCheckIn,
  'checkin-day3': sendCheckIn,
  'checkin-day7': sendCheckIn,
  'no-reply-retry': noReplyRetry,
  'waiting-period-end': waitingPeriodEnd,
  'dose-reminder': doseReminder,
  'vet-callback-timeout': callbackTimeout,
};

/** Agenda calls this; tests and the demo can call it directly too. */
export async function runJob(name, data) {
  const handler = HANDLERS[name];
  if (!handler) throw new Error(`Unknown job ${name}`);
  try {
    await handler(data);
  } catch (err) {
    console.error(`[job ${name}]`, err);
    throw err;
  }
}

// ---------- demo: jump a case forward (DEMO_MODE only) ----------

const DAY_KINDS = { 1: ['DAY1'], 3: ['DAY1', 'DAY3'], 7: ['DAY1', 'DAY3', 'DAY7'] };

/**
 * POST /demo/advance/:caseId?day=3. Cancels that case's pending jobs up to day 3,
 * marks earlier unanswered check-ins skipped, and runs the day-3 job now.
 * day=milk runs the waiting-period-end job now.
 */
export async function advanceCase(caseId, day) {
  const c = await Case.findById(caseId);
  if (!c) return { ok: false, status: 404, error: 'case not found' };

  if (day === 'milk') {
    const ci = await CheckIn.findOne({ case: c._id, kind: 'WAITING_END' });
    if (!ci) return { ok: false, status: 409, error: 'no milk waiting period for this case (needs a SAFE verdict with known milk days)' };
    // Same rule as the real job; the demo only skips the wait itself (it jumps to the end date).
    const tr = await Treatment.findById(ci.treatment);
    const check = tr ? await milkReleaseCheck(tr, new Date(8.64e15)) : { blockers: ['NO_TREATMENT'] };
    const blockers = check.blockers.filter((b) => b !== 'WAITING' && b !== 'OTHER_MEDICINE_WAITING');
    if (blockers.length) return { ok: false, status: 409, error: `milk cannot be released: ${blockers.join(', ')}` };
    await scheduler.cancel({ name: 'waiting-period-end', data: { caseId: String(c._id) } });
    await scheduler.now('waiting-period-end', { ...jobData(ci), asOf: new Date(Math.max(check.endsAt, check.waitFor ?? 0)).toISOString() });
    return { ok: true, ran: 'waiting-period-end' };
  }

  const kinds = DAY_KINDS[day];
  if (!kinds) return { ok: false, status: 400, error: 'day must be 1, 3, 7 or milk' };
  if (c.status !== 'OPEN') return { ok: false, status: 409, error: `case is ${c.status} (${c.outcome})` };

  await scheduleCaseFollowUps(c);
  const target = kinds.at(-1);
  const jobNames = [...kinds.map((k) => JOB_BY_KIND[k]), 'no-reply-retry'];
  await scheduler.cancel({ names: jobNames, data: { caseId: String(c._id) } });
  await CheckIn.updateMany(
    { case: c._id, kind: { $in: kinds.slice(0, -1) }, answer: null },
    { $set: { actionTaken: 'SKIPPED_DEMO' } },
  );
  const ci = await CheckIn.findOne({ case: c._id, kind: target });
  if (ci.answer) return { ok: false, status: 409, error: `${target} already answered` };
  await scheduler.now(JOB_BY_KIND[target], jobData(ci));
  return { ok: true, ran: JOB_BY_KIND[target] };
}
