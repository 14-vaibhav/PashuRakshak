// Owned by B. Vet-reviewed fixed sentences from data/sentences.json. The LLM never writes these.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../shared/config.js';

let sentences = null;

/** Tests only: use these sentences instead of data/sentences.json (null = read the file again). */
export function useSentences(obj) {
  sentences = obj;
}

function load() {
  const file = path.join(config.paths.data, 'sentences.json');
  sentences = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

// Show the English meaning under / beside the farmer's language (helps family members and visitors read
// it). Only when the line is really translated: an English placeholder is shown once, not twice.
export const SHOW_ENGLISH_BESIDE = true;

/**
 * The farmer-facing text: their language, then the English meaning in brackets on a new line.
 * bilingual('ASK_ANIMAL', 'hi') -> 'कौन सा जानवर?\n(Which animal is this for?)'
 */
export function bilingual(key, lang, vars = {}) {
  const native = getSentence(key, lang, vars);
  if (!SHOW_ENGLISH_BESIDE || lang === 'en') return native;
  const en = englishOf(key, vars);
  return en && en !== native ? `${native}\n(${en})` : native;
}

/** A button / list title: "आज / Today" when both fit in max characters, else the farmer's language only. */
export function bilingualTitle(key, lang, max, vars = {}) {
  const native = getSentence(key, lang, vars);
  if (!SHOW_ENGLISH_BESIDE || lang === 'en') return native;
  const en = englishOf(key, vars);
  const both = `${native} / ${en}`;
  return en && en !== native && both.length <= max ? both : native;
}

function englishOf(key, vars) {
  if (!sentences) load();
  const en = sentences[key]?.en;
  return typeof en === 'string' ? fill(en, vars) : null;
}

const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));

/**
 * getSentence('VERDICT_SAFE', 'hi', { milkDays: 3 })
 * Unknown key or language throws, so a missing safety line is caught in testing, not on stage.
 */
export function getSentence(key, lang, vars = {}) {
  if (!sentences) load();
  const text = sentences[key]?.[lang];
  if (typeof text !== 'string') throw new Error(`No sentence for ${key}/${lang} in data/sentences.json`);
  return fill(text, vars);
}
