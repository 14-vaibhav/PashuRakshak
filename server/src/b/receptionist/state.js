// Owned by B. Reads and writes where each chat is (Farmer.convState + Farmer.convContext).
import { Farmer } from '../db/models.js';
import { CONV_STATES } from '../../shared/constants.js';

/** Sets the state and replaces the context. Also updates the in-memory farmer document. */
export async function setState(farmer, convState, convContext = {}) {
  if (!CONV_STATES.includes(convState)) throw new TypeError(`Unknown conv state ${convState}`);
  await Farmer.updateOne({ _id: farmer._id }, { $set: { convState, convContext } });
  farmer.convState = convState;
  farmer.convContext = convContext;
}

export const ctxOf = (farmer) => ({ ...(farmer.convContext ?? {}) });
