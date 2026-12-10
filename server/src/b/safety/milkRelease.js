// Owned by B. When may the farmer be told the milk waiting period is over (MILK_SAFE + record code)?
// One rule, used by the waiting-period-end job, the dashboard, VERIFY and the demo advance:
//   - the verdict is SAFE and the milk waiting days are known (from the vet-checked list);
//   - the total number of doses is known and every dose is confirmed;
//   - the waiting period, counted from the LAST dose, has passed;
//   - no other medicine for the same animal is still in its waiting period or has unknown milk days.
// Anything unknown blocks the release: we never guess.
import { Treatment, Case } from '../db/models.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** End of the milk waiting period: last dose (else the photo time) + milk days. Null when unknown. */
export function waitEndsAt(t) {
  const milk = t?.waitingDays?.milk;
  const from = t?.lastDoseAt ?? t?.givenAt;
  if (typeof milk !== 'number' || !from) return null;
  return new Date(new Date(from).getTime() + milk * DAY_MS);
}

/** The other treatments of the same animal (any case), never this one. */
async function otherTreatmentsOfAnimal(t) {
  const c = await Case.findById(t.case, 'animal').lean();
  if (!c?.animal) return [];
  const caseIds = await Case.find({ animal: c.animal }).distinct('_id');
  return Treatment.find({ case: { $in: caseIds }, _id: { $ne: t._id } }).lean();
}

/**
 * Why the milk cannot be released yet. Empty list = it can.
 * Returns { blockers: string[], endsAt: Date|null, waitFor: Date|null } where waitFor is the latest
 * known date another medicine's waiting period ends (to try again then).
 */
export async function milkReleaseCheck(t, now = new Date()) {
  const blockers = [];
  if (t.verdict !== 'SAFE') blockers.push('NOT_SAFE');
  const endsAt = waitEndsAt(t);
  if (!endsAt) blockers.push('MILK_DAYS_UNKNOWN');
  if (!(Number.isInteger(t.dosesTotal) && t.dosesTotal > 0)) blockers.push('DOSES_UNKNOWN');
  else if (!((t.dosesGiven ?? 0) >= t.dosesTotal)) blockers.push('DOSES_NOT_CONFIRMED');
  if (endsAt && endsAt > now) blockers.push('WAITING');

  let waitFor = null;
  for (const o of await otherTreatmentsOfAnimal(t)) {
    const oEnds = waitEndsAt(o);
    if (!oEnds) { blockers.push('OTHER_MEDICINE_UNKNOWN'); continue; }
    if (oEnds > now) {
      blockers.push('OTHER_MEDICINE_WAITING');
      if (!waitFor || oEnds > waitFor) waitFor = oEnds;
    }
  }
  return { blockers: [...new Set(blockers)], endsAt, waitFor };
}

/** Status shown on the dashboard and to VERIFY: RELEASED, WAITING (only the date is left) or UNKNOWN. */
export async function milkStatus(t, now = new Date()) {
  const { blockers, endsAt } = await milkReleaseCheck(t, now);
  if (t.cleanMilkIssuedAt && blockers.length === 0) return { status: 'CLEAN', blockers, endsAt };
  const onlyTime = blockers.every((b) => b === 'WAITING' || b === 'OTHER_MEDICINE_WAITING');
  return { status: blockers.length && onlyTime ? 'WAITING' : blockers.length ? 'UNKNOWN' : 'WAITING', blockers, endsAt };
}
