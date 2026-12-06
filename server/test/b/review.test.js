// The vet and translation worksheets: what gets imported, and what is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyVetReview } from '../../scripts/import-vet-review.js';
import { applyTranslations } from '../../scripts/import-translations.js';
import { toCsv, parseCsv } from '../../scripts/review-csv.js';

const ANIM = ['cattle', 'buffalo', 'goat', 'sheep', 'pig', 'poultry'];
const salt = (id, name) => ({
  saltId: id, name, aliases: [], class: 'antibiotic', allowed: Object.fromEntries(ANIM.map((a) => [a, null])),
  banned: null, bannedSource: null, withdrawal: { milkDays: null, meatDays: null, eggDays: null }, source: null, vetChecked: false,
});
const fullRow = (over = {}) => ({
  saltId: 'SALT-0001', name: 'Oxytetracycline', vet_confirms_row: 'Y', vet_name: 'Dr Rao',
  banned: 'N', banned_source: '', ...Object.fromEntries(ANIM.map((a) => [`allowed_${a}`, a === 'poultry' ? 'N' : 'Y'])),
  milk_days: '7', meat_days: '28', egg_days: '', source_of_values: 'Product label, batch 123', ...over,
});

test('CSV: round trip with Hindi, Kannada, quotes, commas and new lines', () => {
  const rows = [{ a: 'गाय, "मवेशी"', b: 'ಹಸು\nಎರಡನೇ' }, { a: '', b: 'x' }];
  const back = parseCsv(toCsv(['a', 'b'], rows));
  assert.deepEqual(back, rows);
});

test('vet review: a complete confirmed row is imported; blank days stay unknown', () => {
  const { salts, problems } = applyVetReview([salt('SALT-0001', 'Oxytetracycline')], [fullRow()], { today: new Date('2026-12-06') });
  assert.deepEqual(problems, []);
  const s = salts[0];
  assert.equal(s.vetChecked, true);
  assert.equal(s.vetReviewedBy, 'Dr Rao');
  assert.equal(s.allowed.poultry, false);
  assert.deepEqual(s.withdrawal, { milkDays: 7, meatDays: 28, eggDays: null });
});

test('vet review: rows not confirmed are ignored; incomplete confirmed rows are refused', () => {
  assert.equal(applyVetReview([salt('SALT-0001', 'X')], [fullRow({ vet_confirms_row: '' })]).salts[0].vetChecked, false);
  const cases = [
    [{ allowed_goat: '' }, /allowed_goat must be Y or N/],
    [{ banned: 'maybe' }, /banned must be Y or N/],
    [{ banned: 'Y', banned_source: '' }, /needs banned_source/],
    [{ milk_days: 'about 5' }, /whole number/],
    [{ source_of_values: '' }, /source_of_values is required/],
    [{ vet_name: '' }, /vet_name is required/],
    [{ saltId: 'SALT-9999' }, /unknown saltId/],
  ];
  for (const [over, re] of cases) {
    const { problems, salts } = applyVetReview([salt('SALT-0001', 'X')], [fullRow(over)]);
    assert.ok(problems.some((p) => re.test(p)), `${JSON.stringify(over)} -> ${problems.join(' | ')}`);
    assert.equal(salts[0].vetChecked, false, 'nothing imported from a refused row');
  }
});

test('vet review: un-confirming a row in the sheet takes the approval back', () => {
  const before = { ...salt('SALT-0001', 'X'), vetChecked: true };
  const { salts, changes } = applyVetReview([before], [fullRow({ vet_confirms_row: 'N' })]);
  assert.equal(salts[0].vetChecked, false);
  assert.ok(changes.some((c) => /back to unchecked/.test(c)));
});

const sentences = () => ({
  _meta: {},
  VERDICT_SAFE: { reviewed: false, hi: '{brand} ok {milkDays} days', kn: '{brand} ok {milkDays} days' },
  BTN_YES: { reviewed: false, hi: 'Yes', kn: 'Yes' },
});

test('translations: placeholders must match exactly; length limits hold', () => {
  const { problems } = applyTranslations(sentences(), [
    { key: 'VERDICT_SAFE', safety_line: 'YES', english_meaning: '{brand} ok {milkDays} days', max_chars: '1024', hindi: '{brand} ठीक है', kannada: '' },
    { key: 'BTN_YES', english_meaning: 'Yes', max_chars: '20', hindi: 'हाँ'.repeat(10), kannada: '' },
  ]);
  assert.ok(problems.some((p) => /must keep exactly \{brand\} \{milkDays\}/.test(p)));
  assert.ok(problems.some((p) => /limit 20/.test(p)));
});

test('translations: a safety line is reviewed only with the vet; a button only with a translator', () => {
  const sheet = (over) => [{
    key: 'VERDICT_SAFE', safety_line: 'YES', english_meaning: '{brand} ok {milkDays} days', max_chars: '1024',
    hindi: '{brand} सुरक्षित, {milkDays} दिन', kannada: '{brand} ಸುರಕ್ಷಿತ, {milkDays} ದಿನ', translator_name: 'A', vet_reviewed: '', ...over,
  }];
  let r = applyTranslations(sentences(), sheet({}));
  assert.deepEqual(r.problems, []);
  assert.equal(r.sentences.VERDICT_SAFE.hi, '{brand} सुरक्षित, {milkDays} दिन');
  assert.equal(r.sentences.VERDICT_SAFE.reviewed, false, 'translated but not vet-reviewed');
  r = applyTranslations(sentences(), sheet({ vet_reviewed: 'Y' }));
  assert.equal(r.sentences.VERDICT_SAFE.reviewed, true);
  r = applyTranslations(sentences(), [{ key: 'BTN_YES', english_meaning: 'Yes', max_chars: '20', hindi: 'हाँ', kannada: 'ಹೌದು', translator_name: 'B' }]);
  assert.equal(r.sentences.BTN_YES.reviewed, true);
  r = applyTranslations(sentences(), [{ key: 'BTN_YES', english_meaning: 'Yes', max_chars: '20', hindi: 'हाँ', kannada: '', translator_name: 'B' }]);
  assert.equal(r.sentences.BTN_YES.reviewed, false, 'one language only: not done yet');
});
