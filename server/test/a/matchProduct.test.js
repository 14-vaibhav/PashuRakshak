import test from 'node:test';
import assert from 'node:assert/strict';
import { ID_PATTERNS, EXPIRY_PATTERN, MATCH_FAILURES } from '../../src/shared/constants.js';
import {
  matchProduct, _setData, _resetData, cleanBrand, strengthKey, splitSalts, cleanSalt, sameStrength, formOf,
} from '../../src/a/matching/matchProduct.js';

// Test fixture only. These IDs and rows are NOT real data and carry no safety meaning.
const salts = [
  { saltId: 'SALT-0001', name: 'Oxytetracycline', aliases: ['OTC'] },
  { saltId: 'SALT-0002', name: 'Enrofloxacin', aliases: [] },
  { saltId: 'SALT-0003', name: 'Ceftriaxone', aliases: ['Ceftriaxone Sodium'] },
  { saltId: 'SALT-0004', name: 'Meloxicam', aliases: [] },
  { saltId: 'SALT-0005', name: 'Fenbendazole', aliases: [] },
  { saltId: 'SALT-0006', name: 'Albendazole', aliases: [] },
  { saltId: 'SALT-0007', name: 'Ivermectin', aliases: [] },
  { saltId: 'SALT-0008', name: 'Amoxicillin', aliases: ['Amoxycillin'] },
  { saltId: 'SALT-0009', name: 'Cloxacillin', aliases: [] },
  { saltId: 'SALT-0010', name: 'Cefotaxime', aliases: [] },
];
const p = (n, brand, form, strength, saltIds) => ({
  productId: `PRD-${String(n).padStart(5, '0')}`, brand, manufacturer: 'Fixture', form, strength, saltIds,
  source: 'test fixture', sourceType: 'CATALOGUE',
});
const products = [
  p(1, 'Terramycin LA', 'injection', '200 mg/ml', ['SALT-0001']),
  p(2, 'Oxytet-LA 200', 'injection', '200 mg', ['SALT-0001']),
  p(3, 'Enrocin 10%', 'injection', '10%', ['SALT-0002']),
  p(4, 'Intacef 1g', 'injection', '1 g', ['SALT-0003']),
  p(5, 'Intacef 500', 'injection', '500 mg', ['SALT-0003']),
  p(6, 'Melonex', 'injection', '5 mg/ml', ['SALT-0004']),
  p(7, 'Fenzole Bolus', 'bolus', '1.5 g', ['SALT-0005']),
  p(8, 'Albomar 2.5%', 'liquid', '2.5%', ['SALT-0006']),
  p(9, 'Ivomec', 'injection', '1%', ['SALT-0007']),
  p(10, 'Amoxirum Forte', 'injection', '250 mg + 250 mg', ['SALT-0008', 'SALT-0009']),
  p(11, 'Ceftivet 1 gm', 'injection', '1 g', ['SALT-0003']),
  p(12, 'Cefovet 1g', 'injection', '1 g', ['SALT-0010']),
  p(13, 'Panacur', 'powder', '10%', ['SALT-0005']),
  p(14, 'Duomax 250', 'injection', '250 mg', ['SALT-0008']),
  p(15, 'Duomax 500', 'injection', '500 mg', ['SALT-0008', 'SALT-0009']),
];

_setData({ products, salts });
test.after(() => _resetData());

// A label reading as readLabel would return it; only the fields a test needs are given.
const L = (o) => ({ brand: null, salt: null, strength: null, form: null, expiry: null, ...o });

// Every result must fit the contract shape (PRD 5.3).
function assertShape(r) {
  assert.ok(r.expiry === null || EXPIRY_PATTERN.test(r.expiry), `bad expiry ${r.expiry}`);
  if (!r.ok) return assert.ok(MATCH_FAILURES.includes(r.reason));
  assert.ok(r.productId === null || ID_PATTERNS.product.test(r.productId));
  assert.ok(['brand', 'salt'].includes(r.matchedBy));
  assert.ok(r.matchScore >= 0 && r.matchScore <= 1);
  for (const s of r.saltIds) assert.match(s, ID_PATTERNS.salt);
}

const brandCase = (name, label, productId, saltIds) =>
  test(`brand: ${name}`, async () => {
    const r = await matchProduct(L(label));
    assertShape(r);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.matchedBy, 'brand');
    assert.equal(r.productId, productId);
    assert.deepEqual(r.saltIds, saltIds);
    assert.ok(r.matchScore >= 0.6);
  });

const saltCase = (name, label, saltIds) =>
  test(`salt: ${name}`, async () => {
    const r = await matchProduct(L(label));
    assertShape(r);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.matchedBy, 'salt');
    assert.equal(r.productId, null);
    assert.deepEqual(r.saltIds, saltIds);
  });

const refuseCase = (name, label, reason) =>
  test(`refuse: ${name}`, async () => {
    const r = await matchProduct(L(label));
    assertShape(r);
    assert.deepEqual({ ok: r.ok, reason: r.reason }, { ok: false, reason }, JSON.stringify(r));
  });

// ---- 1-12: brand readings ----
brandCase('exact name', { brand: 'Terramycin LA' }, 'PRD-00001', ['SALT-0001']);
brandCase('typo "Terramicin LA"', { brand: 'Terramicin LA' }, 'PRD-00001', ['SALT-0001']);
brandCase('capitals, no hyphen "OXYTET LA 200"', { brand: 'OXYTET LA 200' }, 'PRD-00002', ['SALT-0001']);
brandCase('form word on label "Melonex Inj."', { brand: 'Melonex Inj.' }, 'PRD-00006', ['SALT-0004']);
brandCase('cut strip "Fenzol Bolus"', { brand: 'Fenzol Bolus' }, 'PRD-00007', ['SALT-0005']);
brandCase('OCR typo "Ivomek"', { brand: 'Ivomek' }, 'PRD-00009', ['SALT-0007']);
brandCase('strength field picks 500 mg', { brand: 'Intacef', strength: '500 mg' }, 'PRD-00005', ['SALT-0003']);
brandCase('strength field picks 1 g', { brand: 'Intacef', strength: '1 g' }, 'PRD-00004', ['SALT-0003']);
brandCase('1000 mg equals 1 g', { brand: 'Intacef', strength: '1000mg' }, 'PRD-00004', ['SALT-0003']);
brandCase('strength printed in the brand', { brand: 'Intacef 500' }, 'PRD-00005', ['SALT-0003']);
brandCase('combination product', { brand: 'Amoxirum Forte', salt: 'Amoxycillin + Cloxacillin' }, 'PRD-00010', ['SALT-0008', 'SALT-0009']);
brandCase('similar brand, different salt "Cefovet"', { brand: 'Cefovet 1g' }, 'PRD-00012', ['SALT-0010']);
brandCase('strength decides between brands with different salts', { brand: 'Duomax', strength: '500 mg' }, 'PRD-00015', ['SALT-0008', 'SALT-0009']);

test('brand: same brand, same salts, no strength -> still matched', async () => {
  const r = await matchProduct(L({ brand: 'Intacef' }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.saltIds, ['SALT-0003']);
  assert.ok(['PRD-00004', 'PRD-00005'].includes(r.productId));
});

// ---- 13-19: salt fallback ----
saltCase('salt only, no brand', { salt: 'Oxytetracycline' }, ['SALT-0001']);
saltCase('alias with strength "OTC 200 mg"', { brand: 'Zqxwv', salt: 'OTC 200 mg' }, ['SALT-0001']);
saltCase('combination with "+"', { salt: 'Amoxycillin 250 mg + Cloxacillin 250 mg' }, ['SALT-0008', 'SALT-0009']);
saltCase('combination with "and"', { salt: 'Amoxicillin and Cloxacillin' }, ['SALT-0008', 'SALT-0009']);
saltCase('combination with ","', { salt: 'cloxacillin, amoxicillin' }, ['SALT-0009', 'SALT-0008']);
saltCase('alias plus pharmacopoeia mark "Ceftriaxone Sodium IP 1 g"', { salt: 'Ceftriaxone Sodium IP 1 g' }, ['SALT-0003']);
saltCase('unknown brand falls back to salt', { brand: 'Unknownvet', salt: 'Meloxicam 5 mg/ml' }, ['SALT-0004']);

// ---- 20-26: refusals ----
refuseCase('brands with different salts and no strength', { brand: 'Duomax' }, 'LOW_SCORE');
refuseCase('brand only resembles a product "Panamax" (0.57)', { brand: 'Panamax' }, 'LOW_SCORE');
refuseCase('combination with one unknown salt', { salt: 'Amoxicillin + Gentamicin' }, 'LOW_SCORE');
refuseCase('salt typo is never fuzzy-matched', { salt: 'Ceftriaxon' }, 'NO_MATCH');
refuseCase('medicine not in the list', { brand: 'Xylazine', salt: 'Xylazine' }, 'NO_MATCH');
refuseCase('brand and salt both empty', {}, 'NO_MATCH');

// ---- the printed salt helps choose the product ----
brandCase('printed salt agrees with the brand', { brand: 'Ivomec', salt: 'Ivermectin 1% w/v' }, 'PRD-00009', ['SALT-0007']);
brandCase('unknown salt on a cut strip does not block the brand', { brand: 'Ivomec', salt: 'Iverm...' }, 'PRD-00009', ['SALT-0007']);
brandCase('partly-read combination salt that agrees', { brand: 'Amoxirum Forte', salt: 'Amoxicillin + Clox...' }, 'PRD-00010', ['SALT-0008', 'SALT-0009']);
brandCase('salt settles a brand tie (combination)', { brand: 'Duomax', salt: 'Amoxicillin + Cloxacillin' }, 'PRD-00015', ['SALT-0008', 'SALT-0009']);
brandCase('salt settles a brand tie (single salt)', { brand: 'Duomax', salt: 'Amoxicillin' }, 'PRD-00014', ['SALT-0008']);
brandCase('salt picks the right one of two similar brands', { brand: 'Cefvet 1g', salt: 'Cefotaxime' }, 'PRD-00012', ['SALT-0010']);
saltCase('brand matches a product with other salts: printed salt is used', { brand: 'Ceftriax', salt: 'Cefotaxime' }, ['SALT-0010']);
saltCase('one printed salt is not in the brand product: printed salts are used', { brand: 'Ivomec', salt: 'Ivermectin + Albendazole' }, ['SALT-0007', 'SALT-0006']);
refuseCase('brand disagrees and the salt is only partly read', { brand: 'Ivomec', salt: 'Albendazole + Zzz' }, 'LOW_SCORE');

test('refuse: null label', async () => {
  assert.deepEqual(await matchProduct(null), { ok: false, reason: 'NO_MATCH', expiry: null });
});

// ---- expiry is always passed through parseExpiry ----
test('expiry is parsed on a match', async () => {
  const r = await matchProduct(L({ brand: 'Ivomec', expiry: 'MFG 01/25 EXP 03/27' }));
  assert.equal(r.expiry, '2027-03');
});

test('expiry is parsed on a refusal too', async () => {
  const r = await matchProduct(L({ brand: 'Xylazine', expiry: 'Exp: Mar 2028' }));
  assert.deepEqual(r, { ok: false, reason: 'NO_MATCH', expiry: '2028-03' });
});

test('unreadable expiry is null, not guessed', async () => {
  assert.equal((await matchProduct(L({ brand: 'Ivomec', expiry: '13/2027' }))).expiry, null);
});

// ---- helpers ----
test('cleanBrand drops form words, strengths and punctuation', () => {
  assert.equal(cleanBrand('Oxytet-LA 200 Inj.'), 'oxytet la');
  assert.equal(cleanBrand('Albomar 2.5% Suspension'), 'albomar');
  assert.equal(cleanBrand('Vitamin B12'), 'vitamin b12');
});

test('strengthKey normalises units', () => {
  assert.equal(strengthKey('1 g'), '1000mg');
  assert.equal(strengthKey('1000 mg'), '1000mg');
  assert.equal(strengthKey('200 mg/ml'), '200mg');
  assert.equal(strengthKey('250 mg + 250 mg'), '250mg+250mg');
  assert.equal(strengthKey(null), '');
});

test('sameStrength: a bare number matches the same number with a unit', () => {
  assert.equal(sameStrength('500', '500mg'), true);
  assert.equal(sameStrength('500mg', '500mg'), true);
  assert.equal(sameStrength('500mg', '500ml'), false);
  assert.equal(sameStrength('1000mg', '500mg'), false);
  assert.equal(sameStrength('', '500mg'), false);
});

test('splitSalts and cleanSalt', () => {
  assert.deepEqual(splitSalts('A + B, C & D and E'), ['A', 'B', 'C', 'D', 'E']);
  assert.equal(cleanSalt('Oxytetracycline 200 mg IP'), 'oxytetracycline');
});

test('_setData rejects malformed data', () => {
  assert.throws(() => _setData({ products: null, salts: [] }), TypeError);
  _setData({ products, salts });
});

test('salt forms and spellings: "Colistin Sulphate" and "Colistin Sulfate" match Colistin, still exactly', async () => {
  _setData({ products, salts: [...salts, { saltId: 'SALT-0047', name: 'Colistin', aliases: [] },
    { saltId: 'SALT-0151', name: 'Atropine sulphate', aliases: [] }, { saltId: 'SALT-0041', name: 'Sulfadiazine', aliases: [] }] });
  try {
    for (const salt of ['Colistin Sulphate', 'Colistin Sulfate', 'COLISTIN SULPHATE IP', 'Colistin']) {
      const r = await matchProduct({ salt });
      assert.deepEqual([r.ok, r.saltIds], [true, ['SALT-0047']], salt);
    }
    assert.deepEqual((await matchProduct({ salt: 'Atropine Sulfate' })).saltIds, ['SALT-0151'], 'spelling on a name that has the form');
    assert.deepEqual((await matchProduct({ salt: 'Sulphadiazine' })).saltIds, ['SALT-0041']);
    assert.equal((await matchProduct({ salt: 'Colistine' })).ok, false, 'a different word is still not matched');
  } finally {
    _setData({ products, salts });
  }
});

// ---- the form on the pack: a tablet is never shown as the injection of the same name ----
test('form: the pack decides between products of the same name; a form we do not list gives no product', async () => {
  _setData({
    salts,
    products: [
      p(21, 'Tolfine 8%', 'injection', '80 mg', ['SALT-0004']),
      p(22, 'Tolfine Bolus', 'bolus', '500 mg', ['SALT-0004']),
      p(23, 'Melonex', 'injection', '5 mg', ['SALT-0004']),
      p(24, 'Oddvet', 'other', '5 mg', ['SALT-0004']),
    ],
  });
  try {
    const id = async (o) => {
      const r = await matchProduct(L(o));
      assertShape(r);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.deepEqual(r.saltIds, ['SALT-0004'], 'the salts stay known, so the ban check still runs');
      return r.productId;
    };
    assert.equal(await id({ brand: 'Tolfine', form: 'BOLUS' }), 'PRD-00022');
    assert.equal(await id({ brand: 'Tolfine', form: '2 Boli' }), 'PRD-00022');
    assert.equal(await id({ brand: 'Tolfine', form: 'Injection' }), 'PRD-00021');
    assert.equal(await id({ brand: 'Tolfine Bolus' }), 'PRD-00022', 'form word in the brand');
    assert.equal(await id({ brand: 'Tolfine', salt: 'Meloxicam Bolus' }) !== 'PRD-00021', true, 'form word next to the salt');
    assert.equal(await id({ brand: 'Tolfine', form: 'bolus', strength: '80 mg' }), 'PRD-00022', 'form comes before strength');
    assert.equal(await id({ brand: 'Tolfine' }), null, 'two forms and the pack does not say which: no guess');
    assert.equal(await id({ brand: 'Tolfine', strength: '500 mg' }), 'PRD-00022', 'no form, but the strength settles it');
    assert.equal(await id({ brand: 'Melonex', form: 'Bolus', strength: '100 mg' }), null, 'only the injection is in our list');
    assert.equal(await id({ brand: 'Melonex', form: 'injection' }), 'PRD-00023');
    assert.equal(await id({ brand: 'Melonex' }), 'PRD-00023', 'no form read, one product: as before');
    assert.equal(await id({ brand: 'Oddvet', form: 'bolus' }), 'PRD-00024', '"other" never disagrees');
  } finally {
    _setData({ products, salts });
  }
});

test('formOf: only clear, single forms', () => {
  assert.equal(formOf('Tablets'), 'bolus');
  assert.equal(formOf('Inj.'), 'injection');
  assert.equal(formOf('oral suspension'), 'liquid');
  for (const x of [null, '', 'solution', 'suspension', 'powder for injection', 'Boliden']) assert.equal(formOf(x), null, String(x));
});
