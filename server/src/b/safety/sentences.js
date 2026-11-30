// Owned by B. Vet-reviewed fixed sentences from data/sentences.json. The LLM never writes these.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../shared/config.js';

let sentences = null;

function load() {
  const file = path.join(config.paths.data, 'sentences.json');
  sentences = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

/**
 * getSentence('VERDICT_SAFE', 'hi', { milkDays: 3 })
 * Unknown key or language throws, so a missing safety line is caught in testing, not on stage.
 */
export function getSentence(key, lang, vars = {}) {
  if (!sentences) load();
  const text = sentences[key]?.[lang];
  if (typeof text !== 'string') throw new Error(`No sentence for ${key}/${lang} in data/sentences.json`);
  return text.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}
