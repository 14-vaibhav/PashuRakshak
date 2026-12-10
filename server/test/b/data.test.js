// B's datasets: salts.json is valid and has no unchecked safety values; sentences have hi + kn.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../src/shared/config.js';
import { ANIMALS, SIGN_CATEGORIES, VERDICTS } from '../../src/shared/constants.js';
import { validateSalts, REQUIRED_SENTENCE_KEYS } from '../../src/b/db/validateData.js';
import { getSentence } from '../../src/b/safety/sentences.js';
import { findDangerWords } from '../../src/b/safety/dangerWords.js';

const readData = (f) => JSON.parse(fs.readFileSync(path.join(config.paths.data, f), 'utf8'));

test('data/salts.json passes the import check', () => {
  const salts = readData('salts.json');
  assert.ok(salts.length >= 100, 'about 150 salts expected');
  assert.deepEqual(validateSalts(salts), []);
});

test('an unchecked salt row carries no safety values (never filled from memory)', () => {
  for (const s of readData('salts.json').filter((r) => r.vetChecked !== true)) {
    // The only value allowed before the vet's check: a ban copied from an official government notice,
    // cited with its notification number and its link on an official .gov.in site.
    if (s.banned !== null) {
      assert.equal(s.banned, true, `${s.saltId} banned`);
      assert.match(s.bannedSource ?? '', /S\.O\. \d+\(E\)/, `${s.saltId} cites the notification number`);
      assert.match(s.bannedSource ?? '', /https:\/\/[a-z.]*\.gov\.in\//, `${s.saltId} links the official notice`);
    }
    assert.deepEqual(Object.values(s.withdrawal), [null, null, null], `${s.saltId} withdrawal`);
    assert.ok(Object.values(s.allowed).every((v) => v === null), `${s.saltId} allowed`);
  }
});

test('validateSalts catches bad rows', () => {
  const ok = { saltId: 'SALT-0001', name: 'x', allowed: Object.fromEntries(ANIMALS.map((a) => [a, null])), banned: null };
  assert.deepEqual(validateSalts([ok]), []);
  assert.ok(validateSalts([{ ...ok, saltId: 'SALT-1' }]).some((e) => e.includes('malformed')));
  assert.ok(validateSalts([ok, ok]).some((e) => e.includes('duplicate')));
  assert.ok(validateSalts([{ ...ok, allowed: { cattle: true } }]).some((e) => e.includes('missing')));
  assert.ok(validateSalts([{ ...ok, banned: true }]).some((e) => e.includes('bannedSource')));
  assert.ok(validateSalts([{ ...ok, vetChecked: true }]).some((e) => e.includes('vetChecked')));
});

test('every required sentence key has both hi and kn', () => {
  const s = readData('sentences.json');
  for (const k of REQUIRED_SENTENCE_KEYS) {
    for (const lang of ['hi', 'kn']) assert.equal(typeof s[k]?.[lang], 'string', `${k}/${lang}`);
  }
});

test('every sentence key B uses exists (verdicts, animals, signs, buttons)', () => {
  const keys = [
    ...Object.values(VERDICTS).map((v) => `VERDICT_${v}`),
    'VERDICT_SAFE_NO_MILK_DAYS', 'VERDICT_SAFE_PLAIN',
    ...ANIMALS.map((a) => `ANIMAL_${a}`),
    ...SIGN_CATEGORIES.map((c) => `SIGN_${c}`),
  ];
  // Plus every literal key passed to say()/getSentence()/t() in B's source.
  const srcDir = path.join(config.paths.serverRoot, 'src', 'b');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  for (const f of walk(srcDir)) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(?:\bsay\(\w+, |\bgetSentence\(|\bt\(\w+, )'([A-Z][A-Z0-9_]+)'/g)) keys.push(m[1]);
  }
  for (const k of new Set(keys)) {
    for (const lang of ['hi', 'kn']) assert.doesNotThrow(() => getSentence(k, lang), `${k}/${lang}`);
  }
});

test('button and list titles fit WhatsApp limits', () => {
  const s = readData('sentences.json');
  for (const [k, v] of Object.entries(s)) {
    const max = k.startsWith('BTN_') ? 20 : k.startsWith('ANIMAL_') || k.startsWith('SIGN_') ? 24 : 1024;
    for (const lang of ['hi', 'kn']) assert.ok(!v[lang] || v[lang].length <= max, `${k}/${lang} too long`);
  }
});

test('getSentence fills placeholders and throws on an unknown key', () => {
  assert.match(getSentence('ALERT_VET', 'hi', { village: 'Hosahalli', count: 3 }), /Hosahalli.*3/);
  assert.throws(() => getSentence('NO_SUCH_KEY', 'hi'));
  assert.throws(() => getSentence('VERDICT_SAFE', 'ta'), 'a language we do not have');
  assert.equal(getSentence('VERDICT_SAFE', 'en', { brand: 'X', milkDays: 3 }).includes('X'), true, "'en' is the English meaning");
});

test('villages.json has names and coordinates', () => {
  for (const v of readData('villages.json')) {
    assert.ok(v.name && v.district && typeof v.lat === 'number' && typeof v.lng === 'number');
  }
});

test('danger words: found in English, Hindi and Kannada; normal text is not danger', () => {
  assert.deepEqual(findDangerWords('My cow CANNOT STAND since morning'), ['CANNOT_STAND']);
  assert.ok(findDangerWords('गाय के पैर में सूजन है').includes('SWELLING'));
  assert.ok(findDangerWords('ಹಸುವಿಗೆ ರಕ್ತ ಬರುತ್ತಿದೆ').includes('BLEEDING'));
  assert.deepEqual(findDangerWords('the cow is eating a little less'), []);
  assert.deepEqual(findDangerWords(''), []);
});

test('every sentence has its English meaning (en) with the same placeholders as hi and kn', () => {
  const s = readData('sentences.json');
  const ph = (t) => [...new Set(String(t).match(/\{\w+\}/g) ?? [])].sort().join(' ');
  for (const [k, v] of Object.entries(s)) {
    if (k.startsWith('_')) continue;
    assert.equal(typeof v.en, 'string', `${k} has no en`);
    for (const lang of ['hi', 'kn']) assert.equal(ph(v[lang]), ph(v.en), `${k}/${lang} placeholders`);
  }
});
