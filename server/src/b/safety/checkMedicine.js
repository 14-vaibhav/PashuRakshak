// Owned by B. Plain rules, no AI. Every verdict comes from data/salts.json (vet-checked rows only).
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../shared/config.js';
import { ANIMALS, VERDICTS, VERDICT_PRIORITY, EXPIRY_PATTERN } from '../../shared/constants.js';

let saltsById = null;

export function loadSalts(file = path.join(config.paths.data, 'salts.json')) {
  saltsById = new Map();
  if (!fs.existsSync(file)) return saltsById;
  for (const s of JSON.parse(fs.readFileSync(file, 'utf8'))) saltsById.set(s.saltId, s);
  return saltsById;
}

/** One salt from data/salts.json (name, class, ...), or null. */
export function saltById(id) {
  if (!saltsById) loadSalts();
  return saltsById.get(id) ?? null;
}

const currentMonth = (now) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

// A medicine stays valid until the end of its expiry month.
export function isExpired(expiry, now = new Date()) {
  return EXPIRY_PATTERN.test(expiry ?? '') && expiry < currentMonth(now);
}

/**
 * The verdict before the animal is known: only when it is the same for every animal (BANNED, EXPIRED or
 * NOT_IN_LIST), by the same rules as checkMedicine. null = it depends on the animal, so ask that first.
 */
export async function checkBeforeAnimal(saltIds, expiry, opts = {}) {
  const all = await Promise.all(ANIMALS.map((a) => checkMedicine(saltIds, a, expiry, opts)));
  const { verdict } = all[0];
  if (![VERDICTS.BANNED, VERDICTS.EXPIRED, VERDICTS.NOT_IN_LIST].includes(verdict)) return null;
  return all.every((v) => v.verdict === verdict) ? all[0] : null;
}

function maxOrNull(values) {
  if (values.some((v) => v === null || v === undefined)) return null;
  return Math.max(0, ...values);
}

/**
 * @param {string[]} saltIds  e.g. ['SALT-0001']
 * @param {string} animal     one of ANIMALS
 * @param {string|null} expiry 'YYYY-MM' or null
 * @returns {Promise<{verdict:string, reasons:string[],
 *   waitingDays:{milk:number|null, meat:number|null, egg:number|null}|null}>}
 */
export async function checkMedicine(saltIds, animal, expiry, { now = new Date() } = {}) {
  if (!ANIMALS.includes(animal)) throw new TypeError(`Unknown animal: ${animal}`);
  if (!saltsById) loadSalts();

  const found = new Set();
  const reasons = [];
  const known = [];

  if (!Array.isArray(saltIds) || saltIds.length === 0) {
    found.add(VERDICTS.NOT_IN_LIST);
    reasons.push('NOT_IN_LIST:NO_SALTS');
  }

  if (expiry === null || expiry === undefined) reasons.push('EXPIRY_UNKNOWN');
  else if (isExpired(expiry, now)) {
    found.add(VERDICTS.EXPIRED);
    reasons.push(`EXPIRED:${expiry}`);
  }

  for (const id of saltIds ?? []) {
    const s = saltsById.get(id);
    // A government ban with its source is a fact, not a vet's judgement: BANNED even before the vet
    // review. Every other verdict (allowed animals, waiting days) still needs vetChecked.
    if (s?.banned === true && String(s.bannedSource ?? '').trim()) {
      found.add(VERDICTS.BANNED);
      reasons.push(`BANNED:${id}`);
      if (s.vetChecked === true) known.push(s);
      else reasons.push(`NOT_IN_LIST:${id}`); // waiting days stay unknown: never guessed
      continue;
    }
    if (!s || s.vetChecked !== true) {
      found.add(VERDICTS.NOT_IN_LIST);
      reasons.push(`NOT_IN_LIST:${id}`);
      continue;
    }
    known.push(s);
    if (s.banned) {
      found.add(VERDICTS.BANNED);
      reasons.push(`BANNED:${id}`);
    } else if (s.allowed?.[animal] !== true) {
      found.add(VERDICTS.WRONG_ANIMAL);
      reasons.push(`WRONG_ANIMAL:${id}:${animal}`);
    }
  }

  const verdict = VERDICT_PRIORITY.find((v) => found.has(v)) ?? VERDICTS.SAFE;

  const allKnown = known.length > 0 && known.length === (saltIds ?? []).length;
  const waitingDays = allKnown
    ? {
        milk: maxOrNull(known.map((s) => s.withdrawal?.milkDays)),
        meat: maxOrNull(known.map((s) => s.withdrawal?.meatDays)),
        egg: maxOrNull(known.map((s) => s.withdrawal?.eggDays)),
      }
    : null;

  return { verdict, reasons, waitingDays };
}
