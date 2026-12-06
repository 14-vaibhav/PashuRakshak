// `npm run validate:products` checks data/products.json against data/salts.json
// (PRD sections 7 and 15). Prints every problem and exits 1 if there are any.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../src/shared/config.js';
import { ID_PATTERNS } from '../src/shared/constants.js';

export const FORMS = Object.freeze(['tablet', 'bolus', 'injection', 'powder', 'liquid', 'ointment', 'spray', 'other']);
export const SOURCE_TYPES = Object.freeze(['CDSCO', 'CATALOGUE']);
export const MIN_ROWS = 350; // PRD said 1000; agreed target for the hackathon is 350 (company-catalogue rows only)

const filled = (v) => typeof v === 'string' && v.trim() !== '';

// Returns a list of problem messages; an empty list means the data is valid.
export function validateProducts(products, salts, { minRows = MIN_ROWS } = {}) {
  const problems = [];
  if (!Array.isArray(products)) return ['products.json must be a JSON array'];
  if (!Array.isArray(salts)) return ['salts.json must be a JSON array'];

  const knownSalts = new Set(salts.map((s) => s?.saltId).filter(Boolean));
  if (knownSalts.size === 0) problems.push('salts.json has no saltIds');

  if (products.length < minRows) problems.push(`only ${products.length} products, need at least ${minRows}`);

  const firstRowOf = new Map(); // productId -> row number where first seen
  products.forEach((p, i) => {
    const row = i + 1;
    const where = `row ${row}${filled(p?.productId) ? ` (${p.productId})` : ''}`;
    const bad = (msg) => problems.push(`${where}: ${msg}`);

    if (!p || typeof p !== 'object' || Array.isArray(p)) return bad('not an object');

    if (!filled(p.productId)) bad('missing productId');
    else if (!ID_PATTERNS.product.test(p.productId)) bad(`malformed productId "${p.productId}" (expected PRD-00001)`);
    else if (firstRowOf.has(p.productId)) bad(`duplicate productId, first used in row ${firstRowOf.get(p.productId)}`);
    else firstRowOf.set(p.productId, row);

    if (!filled(p.brand)) bad('missing brand');

    if (!FORMS.includes(p.form)) bad(`bad form "${p.form}" (allowed: ${FORMS.join(', ')})`);

    if (!Array.isArray(p.saltIds) || p.saltIds.length === 0) {
      bad('saltIds must be a non-empty list');
    } else {
      const seen = new Set();
      for (const id of p.saltIds) {
        if (typeof id !== 'string' || !ID_PATTERNS.salt.test(id)) bad(`malformed saltId "${id}" (expected SALT-0001)`);
        else if (!knownSalts.has(id)) bad(`unknown saltId ${id} (not in salts.json)`);
        if (seen.has(id)) bad(`saltId ${id} listed twice`);
        seen.add(id);
      }
    }

    if (!filled(p.source)) bad('empty source');
    if (!SOURCE_TYPES.includes(p.sourceType)) bad(`bad sourceType "${p.sourceType}" (allowed: ${SOURCE_TYPES.join(', ')})`);
  });

  return problems;
}

async function readJson(dataDir, file) {
  const full = path.join(dataDir, file);
  try {
    return { data: JSON.parse(await fs.readFile(full, 'utf8')) };
  } catch (err) {
    if (err.code === 'ENOENT') return { problem: `${file} not found at ${full}` };
    return { problem: `${file} could not be read: ${err.message}` };
  }
}

// Reads products.json and salts.json from dataDir and validates them.
export async function validateFiles(dataDir, opts) {
  const [products, salts] = await Promise.all([readJson(dataDir, 'products.json'), readJson(dataDir, 'salts.json')]);
  const fileProblems = [products.problem, salts.problem].filter(Boolean);
  if (fileProblems.length) return { problems: fileProblems, count: 0 };
  return { problems: validateProducts(products.data, salts.data, opts), count: products.data.length ?? 0 };
}

async function main() {
  const { problems, count } = await validateFiles(config.paths.data);
  if (problems.length) {
    console.error(`products.json: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`products.json OK: ${count} products, every saltId found in salts.json`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
