// Turns what the label reader saw into product and salt IDs (PRD section 17).
//
//   1. Brand: fuzzy match (fuse.js) on the cleaned brand name.
//      matchScore = 1 - fuseScore; >= LIMITS.matchScoreMin is a match.
//      Among near-equal brand matches, the one whose strength matches the label wins.
//      The form printed on the pack decides first: a strip of tablets is never matched to the
//      injection of the same name. If our list has no such form, the salts are kept (the ban check
//      still runs) but productId is null, so no wrong form, strength or use is ever shown.
//   2. Salt: if the brand did not match, split the printed salt text on
//      "+", ",", "&" and "and", and look up every part EXACTLY (any case) in
//      salt names and aliases. Every part must match. productId is then null.
//   3. Otherwise LOW_SCORE (something resembled a match) or NO_MATCH.
//
// Safety: we never guess. Salts are matched exactly, never fuzzily, because
// similar-looking salts (Ceftriaxone / Cefotaxime) are different medicines.
// If two near-equal brands have different salts and the strength cannot
// decide, we refuse with LOW_SCORE rather than pick one.
//
// The printed salt also improves the brand match: brand candidates whose salts
// disagree with the label are skipped, so the salt can pick the right product
// among similar brands. If no brand candidate agrees, the salt fallback is used.
import fs from 'node:fs/promises';
import path from 'node:path';
import Fuse from 'fuse.js';
import { config } from '../../shared/config.js';
import { LIMITS } from '../../shared/constants.js';
import { parseExpiry } from './parseExpiry.js';

// Candidates scoring at least this are "something resembled it" (LOW_SCORE, not NO_MATCH).
const RESEMBLES_MIN = 0.4;
// Brand matches this close to the best count as a tie, decided by strength.
const TIE_WINDOW = 0.02;

const FORM_WORDS = [
  'tablets?', 'tabs?', 'bolus(?:es)?', 'injections?', 'inj', 'injectable', 'powder', 'pwd',
  'liquid', 'oral', 'solution', 'soln', 'suspension', 'susp', 'syrup', 'ointment', 'oint',
  'cream', 'gel', 'spray', 'drops?', 'vial', 'sachet', 'premix', 'for veterinary use', 'vet use',
];
const FORM_RE = new RegExp(`\\b(?:${FORM_WORDS.join('|')})\\b`, 'gi');
// A number with an optional unit: "200", "1 g", "2.5%", "200 mg/ml".
const STRENGTH_RE = /(?<![a-z0-9])(\d+(?:\.\d+)?)\s*(mg|mcg|µg|gm|g|ml|iu|%)?(?:\s*\/\s*(?:ml|kg|g|l))?(?:\s*w\/[vw])?(?![a-z0-9])/gi;
// Pharmacopoeia and grade marks that are not part of a salt's name.
const SALT_NOISE_RE = /\b(?:i\.?p|b\.?p|u\.?s\.?p|vet|eq(?:uivalent)?\s*to|w\/[vw])\b\.?/gi;

// The form in plain words on the label -> our product form. Only clear words count: "solution" and
// "suspension" can be oral or injectable, and two different forms together ("powder for injection") say nothing.
const FORM_GROUPS = {
  bolus: /\b(?:bolus(?:es)?|boli|tablets?|tabs?)\b/i,
  injection: /\b(?:injections?|inj|injectable)\b/i,
  powder: /\b(?:powder|pwd|granules)\b/i,
  liquid: /\b(?:syrup|liquid|drench|oral (?:solution|suspension))\b/i,
  spray: /\bspray\b/i,
};
export function formOf(text) {
  const found = Object.keys(FORM_GROUPS).filter((f) => FORM_GROUPS[f].test(String(text || '')));
  return found.length === 1 ? found[0] : null;
}
// The form field first, then the words around the brand and salt ("Tolfenamic Acid Bolus").
const labelForm = (label) => formOf(label.form) ?? formOf(label.brand) ?? formOf(label.salt);
// "other" in our list is not a form we can compare, so it never disagrees.
const formFits = (productForm, form) => !form || !(productForm in FORM_GROUPS) || productForm === form;

const squash = (s) => s.toLowerCase().replace(/[^a-z0-9%]+/g, ' ').replace(/\s+/g, ' ').trim();
// British and American spellings are the same salt: "sulfate" = "sulphate", "sulfadiazine" = "sulphadiazine".
const sameSpelling = (s) => s.replace(/sulf/g, 'sulph');
// Salt-form words printed after the active ingredient ("Colistin Sulphate", "Atropine Sulfate"). Used only
// on the LABEL side, only when the exact name is not found: the active ingredient is then looked up exactly.
const SALT_FORM_RE = /\b(?:sulphate|hydrochloride|hcl|sodium|potassium|phosphate|trihydrate|monohydrate|dihydrate|anhydrous)\b/g;

// "Oxytet-LA 200 Inj." -> "oxytet la"
export function cleanBrand(brand) {
  return squash(String(brand || '').replace(FORM_RE, ' ').replace(STRENGTH_RE, ' '));
}

// "1 g" and "1000 mg" -> "1000mg"; "200 mg/ml" -> "200mg"; "" -> ""
export function strengthKey(text) {
  const parts = [];
  for (const m of String(text || '').matchAll(STRENGTH_RE)) {
    let value = Number(m[1]);
    let unit = (m[2] || '').toLowerCase();
    if (unit === 'g' || unit === 'gm') [value, unit] = [value * 1000, 'mg'];
    if (unit === 'mcg' || unit === 'µg') [value, unit] = [value / 1000, 'mg'];
    parts.push(`${+value.toFixed(6)}${unit}`);
  }
  return parts.join('+');
}

// Do two strength keys mean the same thing? "500" (no unit, e.g. printed in
// the brand) equals "500mg"; otherwise units must agree too.
export function sameStrength(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const unitless = (k) => !/[a-z%]/.test(k);
  if (!unitless(a) && !unitless(b)) return false;
  const nums = (k) => k.split('+').map((x) => parseFloat(x)).join('+');
  return nums(a) === nums(b);
}

// "Oxytetracycline 200 mg IP" -> "oxytetracycline"
export function cleanSalt(text) {
  return sameSpelling(squash(String(text || '').replace(STRENGTH_RE, ' ').replace(SALT_NOISE_RE, ' ')));
}

// "colistin sulphate" -> "colistin" (still matched exactly afterwards, never fuzzily)
export function activeIngredient(cleaned) {
  return cleaned.replace(SALT_FORM_RE, ' ').replace(/\s+/g, ' ').trim();
}

// "A + B", "A, B", "A & B", "A and B" -> ['A', 'B']
export function splitSalts(text) {
  return String(text || '')
    .split(/\+|,|&|\band\b/i)
    .map((p) => p.trim())
    .filter((p) => cleanSalt(p));
}

// ---- data: loaded once, lazily; tests inject fixtures with _setData ----

let state = null;
let loading = null;

function build({ products, salts }) {
  if (!Array.isArray(products) || !Array.isArray(salts)) {
    throw new TypeError('matchProduct data needs { products: [], salts: [] }');
  }
  const rows = products.map((p) => ({ ...p, _brandKey: cleanBrand(p.brand), _strength: strengthKey(p.strength || p.brand) }));
  const fuse = new Fuse(rows.filter((r) => r._brandKey), {
    keys: ['_brandKey'],
    includeScore: true,
    ignoreLocation: true,
    threshold: 1 - RESEMBLES_MIN,
  });
  const saltIndex = new Map(); // cleaned name or alias -> saltId (first one wins)
  for (const s of salts) {
    for (const name of [s.name, ...(s.aliases || [])]) {
      const key = cleanSalt(name);
      if (key && !saltIndex.has(key)) saltIndex.set(key, s.saltId);
    }
  }
  return { fuse, saltIndex };
}

async function readJson(file) {
  const full = path.join(config.paths.data, file);
  let text;
  try {
    text = await fs.readFile(full, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`[matchProduct] missing data file ${full}`);
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`[matchProduct] ${file} is not valid JSON: ${err.message}`);
  }
}

async function getState() {
  if (state) return state;
  loading ??= Promise.all([readJson('products.json'), readJson('salts.json')])
    .then(([products, salts]) => (state = build({ products, salts })))
    .catch((err) => {
      loading = null; // allow a retry after the file is fixed
      throw err;
    });
  return loading;
}

// For tests: use these products and salts instead of the files in data/.
export function _setData(data) {
  state = build(data);
  loading = null;
}

export function _resetData() {
  state = null;
  loading = null;
}

// ---- matching ----

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// What the printed salt text tells us: the salt IDs we could look up, and
// whether every part was found. null when no salt was printed.
function readSalts(saltIndex, label) {
  const parts = splitSalts(label.salt);
  if (!parts.length) return null;
  const ids = parts.map((p) => {
    const key = cleanSalt(p);
    return saltIndex.get(key) ?? saltIndex.get(activeIngredient(key)) ?? null;
  });
  const known = [...new Set(ids.filter(Boolean))];
  return { known, complete: known.length > 0 && ids.every(Boolean) };
}

// Does a product agree with the printed salt? Unknown salts are ignored (a cut
// strip often loses them), but every salt we DO know must be in the product,
// and if we know them all, the product must have exactly those salts.
function agreesWithSalts(productSaltIds, salts) {
  if (!salts || !salts.known.length) return true;
  if (salts.known.some((id) => !productSaltIds.includes(id))) return false;
  return !salts.complete || sameSet(salts.known, productSaltIds);
}

// Brand first; the printed salt and strength help choose among the brand candidates.
function matchByBrand(fuse, label, salts) {
  const key = cleanBrand(label.brand);
  if (!key) return { result: null, resembled: false };

  const all = fuse.search(key).map((h) => ({ product: h.item, score: 1 - h.score }));
  if (!all.length) return { result: null, resembled: false };

  // Drop candidates whose salts disagree with the label. If none are left,
  // the brand reading is not trusted and the salt fallback takes over.
  const hits = all.filter((h) => agreesWithSalts(h.product.saltIds, salts));
  if (!hits.length || hits[0].score < LIMITS.matchScoreMin) return { result: null, resembled: true };

  const best = hits[0].score;
  const tied = hits.filter((h) => h.score >= best - TIE_WINDOW);
  // The form on the pack picks among products of the same name (bolus / injection / powder).
  const form = labelForm(label);
  const formHits = tied.filter((h) => formFits(h.product.form, form));
  const candidates = formHits.length ? formHits : tied;
  const wanted = strengthKey(label.strength || label.brand);
  const strengthHits = wanted ? candidates.filter((h) => sameStrength(h.product._strength, wanted)) : [];
  const pool = strengthHits.length ? strengthHits : candidates;

  // Near-equal brands with different salts and nothing to choose between them: refuse.
  const first = pool[0];
  if (pool.some((h) => !sameSet(h.product.saltIds, first.product.saltIds))) {
    return { result: null, resembled: true };
  }

  // Our list has only another form of this name, or several forms and the pack does not say which:
  // the medicine is known, the exact product is not. Never state a form we cannot confirm.
  const sureProduct = formHits.length > 0 && pool.every((h) => h.product.form === first.product.form);

  return {
    result: {
      ok: true,
      productId: sureProduct ? first.product.productId : null,
      saltIds: [...first.product.saltIds],
      matchScore: +first.score.toFixed(3),
      matchedBy: 'brand',
    },
    resembled: true,
  };
}

// Fallback: every printed salt must be found exactly. productId is then null.
function matchBySalt(salts) {
  if (!salts) return { result: null, resembled: false };
  if (!salts.complete) return { result: null, resembled: salts.known.length > 0 };
  return {
    result: { ok: true, productId: null, saltIds: salts.known, matchScore: 1, matchedBy: 'salt' },
    resembled: true,
  };
}

export async function matchProduct(label) {
  const expiry = parseExpiry(label?.expiry ?? null);
  if (!label || (!label.brand && !label.salt)) return { ok: false, reason: 'NO_MATCH', expiry };

  const { fuse, saltIndex } = await getState();
  const salts = readSalts(saltIndex, label);

  const byBrand = matchByBrand(fuse, label, salts);
  if (byBrand.result) return { ...byBrand.result, expiry };

  const bySalt = matchBySalt(salts);
  if (bySalt.result) return { ...bySalt.result, expiry };

  const reason = byBrand.resembled || bySalt.resembled ? 'LOW_SCORE' : 'NO_MATCH';
  return { ok: false, reason, expiry };
}
