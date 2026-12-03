import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validateProducts, validateFiles } from '../../scripts/validate-products.js';

// Test fixture only: not real data.
const salts = [{ saltId: 'SALT-0001', name: 'A' }, { saltId: 'SALT-0002', name: 'B' }];
const good = (n, extra = {}) => ({
  productId: `PRD-${String(n).padStart(5, '0')}`, brand: `Brand ${n}`, manufacturer: 'M', form: 'bolus',
  strength: '500 mg', saltIds: ['SALT-0001'], source: 'CDSCO list 2025, row 1', sourceType: 'CDSCO', ...extra,
});
const many = (count) => Array.from({ length: count }, (_, i) => good(i + 1));
const opts = { minRows: 2 };

test('valid data has no problems', () => {
  assert.deepEqual(validateProducts([good(1), good(2, { saltIds: ['SALT-0001', 'SALT-0002'] })], salts, opts), []);
});

test('fewer than 1000 rows is a problem by default; exactly 1000 is fine', () => {
  assert.match(validateProducts(many(999), salts).join('\n'), /only 999 products, need at least 1000/);
  assert.deepEqual(validateProducts(many(1000), salts), []);
});

test('duplicate productId names both rows', () => {
  const probs = validateProducts([good(1), good(2), good(1)], salts, opts);
  assert.deepEqual(probs, ['row 3 (PRD-00001): duplicate productId, first used in row 1']);
});

test('malformed and missing productId', () => {
  const probs = validateProducts([good(1, { productId: 'PRD-42' }), good(2, { productId: '' })], salts, opts);
  assert.match(probs[0], /row 1 \(PRD-42\): malformed productId/);
  assert.match(probs[1], /row 2: missing productId/);
});

test('malformed, unknown and repeated saltIds', () => {
  const probs = validateProducts(
    [good(1, { saltIds: ['SALT-1'] }), good(2, { saltIds: ['SALT-0099'] }), good(3, { saltIds: ['SALT-0001', 'SALT-0001'] })],
    salts,
    opts,
  );
  assert.match(probs[0], /row 1 .*malformed saltId "SALT-1"/);
  assert.match(probs[1], /row 2 .*unknown saltId SALT-0099 \(not in salts.json\)/);
  assert.match(probs[2], /row 3 .*saltId SALT-0001 listed twice/);
});

test('empty or missing saltIds', () => {
  const probs = validateProducts([good(1, { saltIds: [] }), good(2, { saltIds: undefined })], salts, opts);
  assert.equal(probs.filter((p) => /saltIds must be a non-empty list/.test(p)).length, 2);
});

test('bad form, empty source, bad sourceType, missing brand', () => {
  const probs = validateProducts(
    [good(1, { form: 'capsule' }), good(2, { source: '  ' }), good(3, { sourceType: 'WEB' }), good(4, { brand: null })],
    salts,
    { minRows: 4 },
  );
  assert.match(probs[0], /row 1 .*bad form "capsule"/);
  assert.match(probs[1], /row 2 .*empty source/);
  assert.match(probs[2], /row 3 .*bad sourceType "WEB"/);
  assert.match(probs[3], /row 4 .*missing brand/);
});

test('every problem is listed, not just the first', () => {
  const probs = validateProducts([good(1, { form: 'x', source: '', saltIds: ['SALT-0099'] })], salts, { minRows: 1 });
  assert.equal(probs.length, 3);
});

test('non-array input and non-object rows', () => {
  assert.deepEqual(validateProducts({}, salts), ['products.json must be a JSON array']);
  assert.deepEqual(validateProducts([], {}), ['salts.json must be a JSON array']);
  assert.deepEqual(validateProducts([null], salts, { minRows: 1 }), ['row 1: not an object']);
});

// ---- file reading and the script itself, using temporary fixture files ----

const tmpDirs = [];
async function fixtureDir(files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-validate-'));
  tmpDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}
test.after(() => Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true }))));

test('validateFiles reads both files', async () => {
  const dir = await fixtureDir({ 'products.json': [good(1), good(2)], 'salts.json': salts });
  assert.deepEqual(await validateFiles(dir, opts), { problems: [], count: 2 });
});

test('validateFiles reports missing and invalid files', async () => {
  const dir = await fixtureDir({ 'products.json': '{ not json' });
  const { problems } = await validateFiles(dir, opts);
  assert.match(problems[0], /products.json could not be read/);
  assert.match(problems[1], /salts.json not found/);
});

test('the script exits 1 and prints the problems for bad data', async () => {
  const dir = await fixtureDir({ 'products.json': [good(1)], 'salts.json': salts });
  // A file:// URL, not a plain path: Windows cannot import C:\... paths.
  const script = new URL('../../scripts/validate-products.js', import.meta.url).href;
  // The script always reads config.paths.data, so run a tiny wrapper that points it at the fixture.
  const wrapper = `import { validateFiles } from ${JSON.stringify(script)};
    const { problems } = await validateFiles(${JSON.stringify(dir)});
    for (const p of problems) console.error(p);
    process.exit(problems.length ? 1 : 0);`;
  await assert.rejects(promisify(execFile)(process.execPath, ['--input-type=module', '-e', wrapper]), (err) => {
    assert.equal(err.code, 1);
    assert.match(err.stderr, /only 1 products, need at least 1000/);
    return true;
  });
});
