// Owned by B. Reads the translators' filled-in worksheet back into data/sentences.json.
//   node scripts/import-translations.js            check only
//   node scripts/import-translations.js --write    save (only when there are no problems)
// Checks every Hindi / Kannada line keeps exactly the same {placeholders} as the English and fits the
// length limit. A line becomes "reviewed" only when both languages are filled AND:
//   - safety lines: the vet marked vet_reviewed = Y (PRD: fixed, vet-reviewed lines, no AI translation);
//   - other lines (buttons, questions): a translator_name is given.
// Empty cells keep the current text, so a sheet can be filled in bit by bit.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../src/shared/config.js';
import { parseCsv } from './review-csv.js';

const placeholders = (s) => [...new Set(String(s ?? '').match(/\{\w+\}/g) ?? [])].sort().join(' ');
const isYes = (v) => ['Y', 'YES', 'TRUE', '1'].includes(String(v ?? '').trim().toUpperCase());

/** Applies the sheet. Returns { sentences, changes, problems } and does not touch any file. */
export function applyTranslations(sentences, sheetRows) {
  const next = structuredClone(sentences);
  const problems = [];
  const changes = [];
  for (const [i, r] of sheetRows.entries()) {
    const where = `row ${i + 2} (${r.key})`;
    const cur = next[r.key];
    if (!cur || r.key.startsWith('_')) { problems.push(`${where}: unknown key`); continue; }
    const english = r.english_meaning || cur.en || cur.hi;
    const max = Number(r.max_chars) || 1024;
    let rowOk = true;
    for (const [col, lang] of [['hindi', 'hi'], ['kannada', 'kn']]) {
      const text = r[col];
      if (!text) continue;
      if (placeholders(text) !== placeholders(english)) {
        problems.push(`${where}: ${col} must keep exactly ${placeholders(english) || 'no placeholders'} (found: ${placeholders(text) || 'none'})`);
        rowOk = false;
        continue;
      }
      if (text.length > max) { problems.push(`${where}: ${col} is ${text.length} characters, limit ${max}`); rowOk = false; continue; }
      if (text !== cur[lang]) { cur[lang] = text; changes.push(`${r.key}: ${lang} updated`); }
    }
    if (!rowOk) continue;
    const bothTranslated = Boolean(r.hindi && r.kannada);
    const safety = Boolean(r.safety_line);
    const reviewed = bothTranslated && (safety ? isYes(r.vet_reviewed) : Boolean(r.translator_name));
    if (Boolean(cur.reviewed) !== reviewed) {
      cur.reviewed = reviewed;
      changes.push(`${r.key}: reviewed = ${reviewed}`);
    }
  }
  return { sentences: next, changes, problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sheet = path.join(config.paths.data, 'review', 'translations.csv');
  const file = path.join(config.paths.data, 'sentences.json');
  if (!fs.existsSync(sheet)) {
    console.error('No worksheet yet. Make it with: node scripts/make-review-sheets.js');
    process.exit(1);
  }
  const { sentences, changes, problems } = applyTranslations(
    JSON.parse(fs.readFileSync(file, 'utf8')),
    parseCsv(fs.readFileSync(sheet, 'utf8')),
  );
  console.log(changes.length ? `Changes:\n  ${changes.join('\n  ')}` : 'No changes.');
  if (problems.length) {
    console.error(`\n${problems.length} problem(s), nothing saved:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  if (!process.argv.includes('--write')) console.log('\nCheck only. Run again with --write to save data/sentences.json.');
  else {
    fs.writeFileSync(file, JSON.stringify(sentences, null, 2) + '\n');
    console.log('\nSaved data/sentences.json. Restart the server to use the new lines.');
  }
}
