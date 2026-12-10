// Owned by B. Check-in answers and their branches (PRD section 19).
import { Case, CheckIn, Treatment } from '../../db/models.js';
import { closeCase } from '../../db/helpers.js';
import { scheduler } from '../../scheduler/agenda.js';
import { cancelCaseCheckIns, rescheduleWaitingPeriodEnd } from '../../scheduler/jobs.js';
import { waitEndsAt } from '../../safety/milkRelease.js';
import { say, sendCheckInQuestion } from '../messages.js';
import { escalate, refer } from '../escalate.js';
import { setState, ctxOf } from '../state.js';
import { checkinAnswerFromText, yesNoFromText } from '../keywords.js';

// Button ID -> the answer and which check-in kinds it can answer.
export const CHECKIN_BUTTONS = Object.freeze({
  CHECKIN_BETTER: { answer: 'BETTER', kinds: ['DAY1', 'DAY3'] },
  CHECKIN_SAME: { answer: 'SAME', kinds: ['DAY1', 'DAY3'] },
  CHECKIN_WORSE: { answer: 'WORSE', kinds: ['DAY1', 'DAY3'] },
  DAY7_YES: { answer: 'YES', kinds: ['DAY7'] },
  DAY7_NO: { answer: 'NO', kinds: ['DAY7'] },
  DOSE_GIVEN: { answer: 'GIVEN', kinds: ['DOSE'] },
});

/** The check-in being answered: the one in context if it fits, else the newest sent, unanswered one. */
async function findOpenCheckIn(farmer, kinds) {
  const ctx = ctxOf(farmer);
  if (ctx.checkInId) {
    const ci = await CheckIn.findById(ctx.checkInId);
    if (ci && !ci.answer && ci.sentAt && kinds.includes(ci.kind)) return ci;
  }
  const caseIds = await Case.find({ farmer: farmer._id }).distinct('_id');
  return CheckIn.findOne({ case: { $in: caseIds }, kind: { $in: kinds }, sentAt: { $ne: null }, answer: null })
    .sort({ sentAt: -1 });
}

/** A tapped check-in button, in any state. */
export async function onCheckInButton(farmer, msg) {
  const { answer, kinds } = CHECKIN_BUTTONS[msg.buttonId];
  const checkIn = await findOpenCheckIn(farmer, kinds);
  if (!checkIn) return say(farmer, 'CHECKIN_THANKS'); // stale tap: nothing open to answer
  return recordAnswer(farmer, checkIn, answer, msg.text);
}

/** AWAITING_CHECKIN + text / voice ("1", "2", "3", or words). */
export async function onCheckInText(farmer, text) {
  const ctx = ctxOf(farmer);
  const checkIn = ctx.checkInId ? await CheckIn.findById(ctx.checkInId) : null;
  if (!checkIn || checkIn.answer) {
    await setState(farmer, 'IDLE', {});
    return say(farmer, 'ASK_PHOTO');
  }
  const answer = checkIn.kind === 'DAY7' ? yesNoFromText(text) : checkinAnswerFromText(text);
  if (!answer || checkIn.kind === 'DOSE') return sendCheckInQuestion(farmer, checkIn.kind); // ask again
  return recordAnswer(farmer, checkIn, answer, text);
}

async function recordAnswer(farmer, checkIn, answer, answerText) {
  checkIn.answer = answer;
  checkIn.answerText = answerText;
  checkIn.answeredAt = new Date();
  // Save the answer BEFORE acting on it: the case summary sent to the vet must include this answer.
  await checkIn.save();
  await scheduler.cancel({ name: 'no-reply-retry', data: { checkInId: String(checkIn._id) } });
  const caseId = checkIn.case;
  let action = 'CONTINUE';

  if (checkIn.kind === 'DOSE') {
    // A confirmed dose is the new last dose: the milk waiting period starts again from now.
    const tr = await Treatment.findById(checkIn.treatment);
    if (tr) {
      tr.dosesGiven = (tr.dosesGiven ?? 0) + 1;
      tr.lastDoseAt = new Date();
      tr.withdrawalEndsAt = waitEndsAt(tr) ?? undefined;
      await tr.save();
      await rescheduleWaitingPeriodEnd(tr);
    }
    action = 'DOSE_RECORDED';
    await say(farmer, 'CHECKIN_THANKS');
  } else if (answer === 'WORSE') {
    action = 'ESCALATED';
    await escalate(farmer, caseId);
  } else if (checkIn.kind === 'DAY3' && answer === 'SAME') {
    action = 'REFERRED';
    await refer(farmer, caseId);
  } else if (checkIn.kind === 'DAY7' && answer === 'NO') {
    action = 'REFERRED';
    await refer(farmer, caseId);
  } else if (checkIn.kind === 'DAY7' && answer === 'YES') {
    action = 'RECOVERED';
    await closeCase(caseId, 'RECOVERED');
    await cancelCaseCheckIns(caseId);
    await say(farmer, 'CASE_RECOVERED', {}, { voice: true });
  } else {
    await say(farmer, 'CHECKIN_THANKS');
  }

  checkIn.actionTaken = action;
  await checkIn.save();
  if (farmer.convState === 'AWAITING_CHECKIN' || ['ESCALATED', 'REFERRED', 'RECOVERED'].includes(action)) {
    await setState(farmer, 'IDLE', {});
  }
}
