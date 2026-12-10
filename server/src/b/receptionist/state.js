// Owned by B. Reads and writes where each chat is (Farmer.convState + Farmer.convContext).
import { Farmer } from '../db/models.js';
import { CONV_STATES } from '../../shared/constants.js';

/**
 * Sets the state and replaces the context. Also updates the in-memory farmer document.
 * actingFor (a para-vet reporting for a farmer without a smartphone) is kept across steps unless the
 * new context names it explicitly (pass { actingFor: undefined } to stop).
 */
export async function setState(farmer, convState, ctx = {}) {
  if (!CONV_STATES.includes(convState)) throw new TypeError(`Unknown conv state ${convState}`);
  const carry = !('actingFor' in ctx) && farmer.convContext?.actingFor;
  const convContext = carry ? { ...ctx, actingFor: carry } : Object.fromEntries(Object.entries(ctx).filter(([, v]) => v !== undefined));
  await Farmer.updateOne({ _id: farmer._id }, { $set: { convState, convContext } });
  farmer.convState = convState;
  farmer.convContext = convContext;
}

export const ctxOf = (farmer) => ({ ...(farmer.convContext ?? {}) });

// A chat waiting for an answer (animal, problem, symptom question, medicine photo) is dropped when the
// farmer has been silent this long: their next message starts fresh instead of answering an old question.
// Check-in answers are not dropped (a check-in can be answered hours later).
export const STALE_AFTER_MIN = 15;
const DROPPABLE = ['AWAITING_ANIMAL', 'AWAITING_PROBLEM', 'AWAITING_TRIAGE', 'AWAITING_PHOTO_RETRY'];

/** True when the farmer's last message was long enough ago that the waiting question is stale. */
export function isStale(farmer, lastInboundAt, now = new Date()) {
  if (!DROPPABLE.includes(farmer.convState) || !lastInboundAt) return false;
  return now - new Date(lastInboundAt) > STALE_AFTER_MIN * 60 * 1000;
}
