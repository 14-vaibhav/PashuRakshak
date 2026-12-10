// Owned by B. Writes the three worksheets people fill in (open them in Excel or Google Sheets):
//   data/review/vet-medicine-review.csv   for the vet: allowed animals, banned, waiting days, source
//   data/review/vet-firstaid-review.csv   for the vet: the 34 first-aid entries, with the source's own words
//   data/review/translations.csv          for native speakers (+ the vet for safety lines): Hindi, Kannada
// Run: node scripts/make-review-sheets.js     (safe to run again: it never overwrites a filled-in sheet
// unless you pass --force). Read them back with import-vet-review.js and import-translations.js.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/shared/config.js';
import { ANIMALS } from '../src/shared/constants.js';
import { toCsv } from './review-csv.js';

const dir = path.join(config.paths.data, 'review');
fs.mkdirSync(dir, { recursive: true });
const force = process.argv.includes('--force');
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(config.paths.data, f), 'utf8'));

function write(name, headers, rows) {
  const file = path.join(dir, name);
  if (fs.existsSync(file) && !force) {
    console.log(`kept ${path.relative(config.paths.repoRoot, file)} (already exists; --force to rebuild)`);
    return;
  }
  fs.writeFileSync(file, toCsv(headers, rows));
  console.log(`wrote ${path.relative(config.paths.repoRoot, file)} (${rows.length} rows)`);
}

// ---------- vet worksheet ----------
// Suggested first: medicines common in village practice, plus the officially banned ones for the demo.
// This is only a suggestion of WHICH rows to review first; it says nothing about safety.
const SUGGESTED_FIRST = new Set([
  'Oxytetracycline', 'Enrofloxacin', 'Amoxicillin', 'Ceftriaxone', 'Gentamicin', 'Sulfadimidine',
  'Meloxicam', 'Ivermectin', 'Albendazole', 'Fenbendazole', 'Chloramphenicol', 'Colistin', 'Calcium borogluconate',
]);
const yn = (v) => (v === true ? 'Y' : v === false ? 'N' : '');
const salts = readJson('salts.json');
const vetHeaders = [
  'saltId', 'name', 'aliases', 'class', 'review_first',
  'banned', 'banned_source',
  ...ANIMALS.map((a) => `allowed_${a}`),
  'milk_days', 'meat_days', 'egg_days',
  'source_of_values', 'vet_confirms_row', 'vet_name', 'notes',
];
write('vet-medicine-review.csv', vetHeaders, salts.map((s) => ({
  saltId: s.saltId,
  name: s.name,
  aliases: (s.aliases ?? []).join('; '),
  class: s.class,
  review_first: SUGGESTED_FIRST.has(s.name) ? 'YES' : '',
  banned: yn(s.banned),
  banned_source: s.bannedSource ?? '',
  ...Object.fromEntries(ANIMALS.map((a) => [`allowed_${a}`, yn(s.allowed?.[a])])),
  milk_days: s.withdrawal?.milkDays ?? '',
  meat_days: s.withdrawal?.meatDays ?? '',
  egg_days: s.withdrawal?.eggDays ?? '',
  source_of_values: s.source ?? '',
  vet_confirms_row: s.vetChecked ? 'Y' : '',
  vet_name: s.vetReviewedBy ?? '',
  notes: '',
})));

// ---------- first-aid worksheet ----------
// The library is Person A's data/firstaid.json. The vet says whether each entry may be sent to a farmer.
const aidSources = new Map(JSON.parse(fs.readFileSync(path.join(config.paths.repoRoot, 'rag', 'sources.json'), 'utf8')).map((s) => [s.id, s]));
write('vet-firstaid-review.csv', [
  'id', 'title', 'problems', 'animals', 'age', 'urgency', 'steps_sent_to_farmer', 'source', 'source_words',
  'vet_confirms', 'change_needed', 'vet_name',
], readJson('firstaid.json').entries.map((e) => ({
  id: e.id,
  title: e.title.en,
  problems: e.signs.join('; '),
  animals: e.animals === '*' ? 'all' : e.animals.join('; '),
  age: e.age,
  urgency: e.levels.join('; '),
  steps_sent_to_farmer: e.steps.en.map((s, i) => `${i + 1}. ${s}`).join(' '),
  source: e.sources.map((s) => `${aidSources.get(s.id)?.short ?? s.id}, ${s.at}`).join(' | '),
  source_words: e.sources.map((s) => s.quote).join(' | '),
  vet_confirms: '', change_needed: '', vet_name: '',
})));

// ---------- translation worksheet ----------
// Safety lines: anything that tells a farmer what to do about a medicine, milk or a sick animal.
// They need the vet's review after translation (PRD: fixed, vet-reviewed lines; no AI translation).
const SAFETY = /^(VERDICT_|GUIDE_|TRIAGE_|EXPIRY_UNKNOWN|LABEL_UNREADABLE|NO_MATCH|DANGER_|FIRST_AID_|VET_WILL_CALL|VETCALL_NONE|DOSE_REMINDER|CHECKIN_DAY|SEE_VET|CASE_SUMMARY|MILK_SAFE|ALERT_|PARAVET_|VERIFY_|CASE_RECOVERED)/;
const maxChars = (k) => (k.startsWith('BTN_') ? 20 : k.startsWith('ANIMAL_') || k.startsWith('SIGN_') ? 24 : 1024);
const sentences = readJson('sentences.json');
const trHeaders = [
  'key', 'safety_line', 'english_meaning', 'keep_exactly', 'max_chars',
  'hindi', 'kannada', 'translator_name', 'vet_reviewed', 'notes',
];
write('translations.csv', trHeaders, Object.entries(sentences).filter(([k]) => !k.startsWith('_')).map(([key, v]) => {
  const english = v.en ?? v.hi; // 'en' is the English meaning (older files: hi held the English placeholder)
  const translated = (lang) => (v[lang] && v[lang] !== english ? v[lang] : '');
  return {
    key,
    safety_line: SAFETY.test(key) ? 'YES (vet must review)' : '',
    english_meaning: english,
    keep_exactly: [...new Set(String(english).match(/\{\w+\}/g) ?? [])].join(' '),
    max_chars: maxChars(key),
    hindi: translated('hi'),
    kannada: translated('kn'),
    translator_name: '',
    vet_reviewed: v.reviewed ? 'Y' : '',
    notes: '',
  };
}));
