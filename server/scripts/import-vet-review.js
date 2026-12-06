// Owned by B. Reads the vet's filled-in worksheet back into data/salts.json.
//   node scripts/import-vet-review.js            check only: lists what would change and every problem
//   node scripts/import-vet-review.js --write    save (only when there are no problems)
// Only rows the vet marked vet_confirms_row = Y are imported, and only when complete:
// every animal Y/N, banned Y/N (with its official source when Y), waiting days as whole numbers
// (blank = not known, stays unknown), the source of the values, and the vet's name.
// A row that was vet-checked before but is no longer confirmed in the sheet goes back to unchecked.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../src/shared/config.js';
import { ANIMALS } from '../src/shared/constants.js';
import { validateSalts } from '../src/b/db/validateData.js';
import { parseCsv } from './review-csv.js';

const YES = new Set(['Y', 'YES', 'TRUE', '1']);
const NO = new Set(['N', 'NO', 'FALSE', '0']);
const flag = (v) => (YES.has(String(v).trim().toUpperCase()) ? true : NO.has(String(v).trim().toUpperCase()) ? false : null);
const days = (v) => {
  const s = String(v ?? '').trim();
  if (s === '') return { ok: true, value: null }; // not known: stays unknown, never guessed
  return /^\d{1,3}$/.test(s) ? { ok: true, value: Number(s) } : { ok: false };
};

/** Applies the sheet to the salts. Returns { salts, changes, problems } and does not touch any file. */
export function applyVetReview(salts, sheetRows, { today = new Date() } = {}) {
  const byId = new Map(salts.map((s) => [s.saltId, s]));
  const next = salts.map((s) => structuredClone(s));
  const nextById = new Map(next.map((s) => [s.saltId, s]));
  const problems = [];
  const changes = [];
  const confirmedIds = new Set();

  for (const [i, r] of sheetRows.entries()) {
    const where = `row ${i + 2} (${r.saltId || 'no saltId'} ${r.name || ''})`.trim();
    if (flag(r.vet_confirms_row) !== true) continue;
    const s = nextById.get(r.saltId);
    if (!s) { problems.push(`${where}: unknown saltId`); continue; }
    const rowProblems = [];
    const allowed = {};
    for (const a of ANIMALS) {
      const v = flag(r[`allowed_${a}`]);
      if (v === null) rowProblems.push(`allowed_${a} must be Y or N`);
      allowed[a] = v;
    }
    const banned = flag(r.banned);
    if (banned === null) rowProblems.push('banned must be Y or N');
    if (banned === true && !r.banned_source) rowProblems.push('banned = Y needs banned_source (the official notice)');
    const milk = days(r.milk_days);
    const meat = days(r.meat_days);
    const egg = days(r.egg_days);
    for (const [n, d] of [['milk_days', milk], ['meat_days', meat], ['egg_days', egg]]) {
      if (!d.ok) rowProblems.push(`${n} must be a whole number of days, or blank if not known`);
    }
    if (!r.source_of_values) rowProblems.push('source_of_values is required (label, document, page)');
    if (!r.vet_name) rowProblems.push('vet_name is required');
    if (rowProblems.length) { problems.push(`${where}: ${rowProblems.join('; ')}`); continue; }

    confirmedIds.add(s.saltId);
    Object.assign(s, {
      allowed,
      banned,
      bannedSource: banned ? r.banned_source : null,
      withdrawal: { milkDays: milk.value, meatDays: meat.value, eggDays: egg.value },
      source: r.source_of_values,
      vetChecked: true,
      vetReviewedBy: r.vet_name,
      vetReviewedAt: (byId.get(s.saltId).vetChecked && byId.get(s.saltId).vetReviewedAt) || today.toISOString().slice(0, 10),
    });
    if (JSON.stringify(s) !== JSON.stringify(byId.get(s.saltId))) changes.push(`${s.saltId} ${s.name}: vet-checked by ${r.vet_name}`);
  }

  // Safer direction: a row no longer confirmed in the sheet stops giving verdicts.
  for (const s of next) {
    if (s.vetChecked === true && !confirmedIds.has(s.saltId) && sheetRows.some((r) => r.saltId === s.saltId)) {
      s.vetChecked = false;
      changes.push(`${s.saltId} ${s.name}: no longer confirmed in the sheet -> back to unchecked`);
    }
  }
  problems.push(...validateSalts(next).map((e) => `after import: ${e}`));
  return { salts: next, changes, problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sheet = path.join(config.paths.data, 'review', 'vet-medicine-review.csv');
  const saltsFile = path.join(config.paths.data, 'salts.json');
  if (!fs.existsSync(sheet)) {
    console.error('No worksheet yet. Make it with: node scripts/make-review-sheets.js');
    process.exit(1);
  }
  const { salts, changes, problems } = applyVetReview(
    JSON.parse(fs.readFileSync(saltsFile, 'utf8')),
    parseCsv(fs.readFileSync(sheet, 'utf8')),
  );
  console.log(changes.length ? `Changes:\n  ${changes.join('\n  ')}` : 'No changes.');
  if (problems.length) {
    console.error(`\n${problems.length} problem(s), nothing saved:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  if (!process.argv.includes('--write')) {
    console.log('\nCheck only. Run again with --write to save data/salts.json, then npm run import:data.');
  } else {
    fs.writeFileSync(saltsFile, JSON.stringify(salts, null, 2) + '\n');
    console.log(`\nSaved data/salts.json (${salts.filter((s) => s.vetChecked).length} vet-checked). Now run: npm run import:data`);
  }
}
