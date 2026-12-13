// The company's own words per product (scripts/fetch-product-info.js -> data/product-info.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { extractInfo } = await import('../../scripts/fetch-product-info.js');
const { config } = await import('../../src/shared/config.js');

const PAGE = `<div><h3 class="t"> Indications </h3><div><p>Control of roundworms.<br /> Give 1 bolus per 80 kg body weight.<br />
  Treatment of tapeworms.<br/>Administer orally.<br/>Effective against flukes.<br/>A fourth use.</p></div></div>
  <h3>Usage &amp; Recommendation</h3><p>Target Species: Adult Cattle, Buffaloes<br/>7.5 mg per kg</p><script>var x = "Indications";</script>`;

test('extractInfo: the company\'s lines word for word, at most 3, never a dose or how to give it', () => {
  const info = extractInfo(PAGE);
  assert.deepEqual(info.uses, ['Control of roundworms.', 'Treatment of tapeworms.', 'Effective against flukes.']);
  assert.equal(info.species, 'Adult Cattle, Buffaloes');
  assert.deepEqual(extractInfo('<p>nothing here</p>'), { uses: [], species: null });
});

test('data/product-info.json: every product known, sourced, and no doses anywhere', () => {
  const file = path.join(config.paths.data, 'product-info.json');
  if (!fs.existsSync(file)) return;
  const { products } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const known = new Set(JSON.parse(fs.readFileSync(path.join(config.paths.data, 'products.json'), 'utf8')).map((p) => p.productId));
  for (const [id, p] of Object.entries(products)) {
    assert.ok(known.has(id), id);
    assert.match(p.url, /^https:\/\//, `${id}: source page`);
    for (const line of [...p.uses, p.species ?? '']) {
      assert.doesNotMatch(line, /\d\s*(mg|ml|kg|iu)\b|per\s+\d|body\s*weight|administ/i, `${id}: ${line}`);
    }
  }
});
