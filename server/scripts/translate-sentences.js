// Translates data/sentences.json from English ('en') into Hindi and Kannada with Sarvam Translate.
// FOR THE FINALS: not run yet on purpose (decided 8 Dec 2026). It spends Sarvam credits.
//
//   node scripts/translate-sentences.js                 dry run: lists what would be translated, no API call
//   node scripts/translate-sentences.js --run           translate every line still in English (hi and kn)
//   node scripts/translate-sentences.js --run --lang hi only Hindi
//   node scripts/translate-sentences.js --run --only ASK_ANIMAL,VERDICT_SAFE
//   node scripts/translate-sentences.js --run --force   also re-translate lines that are already translated
//
// Rules kept:
//  - Placeholders like {brand} must come back exactly; a line that loses one keeps its English.
//  - Button / list titles must fit WhatsApp's limit (20 / 24 characters); too long keeps its English.
//  - 'en' (the English meaning) and 'reviewed' are never changed.
// Model: mayura:v1, everyday spoken style (modern-colloquial), digits 0-9.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/shared/config.js';
import { sarvamRequest } from '../src/a/speech/sarvam.js';

export const TRANSLATE_URL = 'https://api.sarvam.ai/translate';
const TARGET = Object.freeze({ hi: 'hi-IN', kn: 'kn-IN' });
const INPUT_MAX = 1000; // mayura:v1 limit, in characters

export const placeholdersOf = (s) => [...new Set(String(s ?? '').match(/\{\w+\}/g) ?? [])].sort().join(' ');
export const maxCharsFor = (key) => (key.startsWith('BTN_') ? 20 : key.startsWith('ANIMAL_') || key.startsWith('SIGN_') ? 24 : 1024);

/** One Sarvam call: English text -> target language. */
export async function sarvamTranslate(text, lang) {
  const res = await sarvamRequest({
    method: 'post',
    url: TRANSLATE_URL,
    headers: { 'content-type': 'application/json' },
    data: {
      input: text,
      source_language_code: 'en-IN',
      target_language_code: TARGET[lang],
      model: 'mayura:v1',
      mode: 'modern-colloquial',
      numerals_format: 'international',
    },
  }, 'translate');
  const out = res.data?.translated_text;
  if (typeof out !== 'string' || !out.trim()) throw new Error('[translate] empty answer');
  return out.trim();
}

/** Which (key, lang) pairs need translating: still the English text, or all with force. */
export function workList(sentences, { langs = ['hi', 'kn'], only = null, force = false } = {}) {
  const jobs = [];
  for (const [key, v] of Object.entries(sentences)) {
    if (key.startsWith('_') || typeof v?.en !== 'string') continue;
    if (only && !only.includes(key)) continue;
    for (const lang of langs) {
      if (force || !v[lang] || v[lang] === v.en) jobs.push({ key, lang, en: v.en });
    }
  }
  return jobs;
}

/** Words people must type exactly ("FOR 3210 2", "VERIFY PR-..."): a translation must keep them. */
export const commandWordsOf = (en) => [...new Set(String(en).match(/\b(FOR|VERIFY|NAYA)\b/g) ?? [])];

/** The translator sometimes capitalises a placeholder ({brand} -> {Brand}): put back the English spelling. */
export function samePlaceholderCase(out, en) {
  const names = new Map((String(en).match(/\{\w+\}/g) ?? []).map((p) => [p.toLowerCase(), p]));
  return String(out ?? '').replace(/\{\w+\}/g, (p) => names.get(p.toLowerCase()) ?? p);
}

/**
 * Translates the work list with translate(text, lang). Returns a NEW sentences object plus a report.
 * Never throws for one bad line: it is reported and keeps its old text.
 */
export async function translateAll(sentences, jobs, translate) {
  const next = structuredClone(sentences);
  const report = { done: [], skipped: [] };
  for (const { key, lang, en } of jobs) {
    if (en.length > INPUT_MAX) { report.skipped.push(`${key}/${lang}: English is over ${INPUT_MAX} characters`); continue; }
    let out;
    try {
      out = await translate(en, lang);
    } catch (err) {
      report.skipped.push(`${key}/${lang}: ${err.message}`);
      continue;
    }
    out = samePlaceholderCase(out, en);
    if (placeholdersOf(out) !== placeholdersOf(en)) {
      report.skipped.push(`${key}/${lang}: placeholders changed (${placeholdersOf(en) || 'none'} -> ${placeholdersOf(out) || 'none'})`);
      continue;
    }
    const lost = commandWordsOf(en).filter((w) => !out.includes(w));
    if (lost.length) {
      report.skipped.push(`${key}/${lang}: lost the command word ${lost.join(', ')} (farmers and para-vets type it)`);
      continue;
    }
    if (out.length > maxCharsFor(key)) {
      report.skipped.push(`${key}/${lang}: ${out.length} characters, limit ${maxCharsFor(key)} ("${out}")`);
      continue;
    }
    next[key][lang] = out;
    report.done.push(`${key}/${lang}`);
  }
  return { sentences: next, report };
}

function args(argv) {
  const get = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : null;
  };
  return {
    run: argv.includes('--run'),
    force: argv.includes('--force'),
    langs: get('--lang') ? [get('--lang')] : ['hi', 'kn'],
    only: get('--only') ? get('--only').split(',').map((s) => s.trim()) : null,
  };
}

async function main() {
  const opts = args(process.argv.slice(2));
  if (opts.langs.some((l) => !TARGET[l])) throw new Error('--lang must be hi or kn');
  const file = path.join(config.paths.data, 'sentences.json');
  const sentences = JSON.parse(fs.readFileSync(file, 'utf8'));
  const jobs = workList(sentences, opts);
  console.log(`${jobs.length} translations to do (${opts.langs.join(', ')}).`);

  if (!opts.run) {
    for (const j of jobs.slice(0, 20)) console.log(`  ${j.key}/${j.lang}: ${j.en}`);
    if (jobs.length > 20) console.log(`  ... and ${jobs.length - 20} more`);
    console.log('Dry run: nothing was sent and nothing was changed. Add --run to translate (uses Sarvam credits).');
    return;
  }

  const { sentences: next, report } = await translateAll(sentences, jobs, sarvamTranslate);
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`Translated: ${report.done.length}. Kept in English: ${report.skipped.length}.`);
  for (const s of report.skipped) console.log(`  kept English: ${s}`);
  console.log('Next: npm test (checks placeholders and lengths), then read the Hindi and Kannada in the chat.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
