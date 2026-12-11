// Owned by B. Checks data/salts.json before import (PRD section 14). Used by scripts/import-data.js and tests.
import { ANIMALS, ID_PATTERNS } from '../../shared/constants.js';

/** Returns a list of error strings; empty means the file is valid. */
export function validateSalts(rows) {
  const errors = [];
  if (!Array.isArray(rows)) return ['salts.json must be an array'];
  const seen = new Set();
  rows.forEach((s, i) => {
    const at = `row ${i} (${s?.saltId ?? 'no id'})`;
    if (!ID_PATTERNS.salt.test(s?.saltId ?? '')) errors.push(`${at}: malformed saltId`);
    else if (seen.has(s.saltId)) errors.push(`${at}: duplicate saltId`);
    seen.add(s?.saltId);
    if (!s?.name) errors.push(`${at}: missing name`);
    for (const a of ANIMALS) {
      if (!s?.allowed || !(a in s.allowed)) errors.push(`${at}: allowed is missing "${a}"`);
    }
    if (s?.banned === true && !s.bannedSource) errors.push(`${at}: banned row has no bannedSource`);
    if (s?.vetChecked === true) {
      // A vet-checked row must have every safety value filled in from a source.
      if (!s.source) errors.push(`${at}: vetChecked row has no source`);
      if (typeof s.banned !== 'boolean') errors.push(`${at}: vetChecked row has no banned true/false`);
      for (const a of ANIMALS) {
        if (typeof s.allowed?.[a] !== 'boolean') errors.push(`${at}: vetChecked row has no allowed.${a} true/false`);
      }
    }
  });
  return errors;
}

/** Every required key has both hi and kn strings. */
export const REQUIRED_SENTENCE_KEYS = Object.freeze([
  'VERDICT_SAFE', 'VERDICT_BANNED', 'VERDICT_EXPIRED', 'VERDICT_WRONG_ANIMAL', 'VERDICT_NOT_IN_LIST',
  'EXPIRY_UNKNOWN', 'LABEL_UNREADABLE', 'NO_MATCH', 'ASK_LANGUAGE', 'ASK_ANIMAL', 'ASK_PROBLEM', 'ASK_PHOTO',
  'DANGER_CALL_1962', 'PARAVET_TOLD', 'DOSE_REMINDER', 'CHECKIN_DAY1', 'CHECKIN_DAY3', 'CHECKIN_DAY7', 'SEE_VET',
  'CASE_SUMMARY', 'MILK_SAFE', 'NO_REPLY_RETRY', 'TRY_AGAIN', 'ALERT_NEIGHBOUR', 'ALERT_VET',
]);

export function unreviewedSentenceKeys(sentences) {
  return Object.keys(sentences).filter((k) => !k.startsWith('_') && sentences[k]?.reviewed !== true);
}
