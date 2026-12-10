import test from 'node:test';
import assert from 'node:assert/strict';
import { findDangerWords, REVIEWED, DANGER_WORDS } from '../../src/b/safety/dangerWords.js';

test('the list is still a draft until the vet reviews it', () => {
  assert.equal(REVIEWED, false);
});

const MUST_CATCH = {
  'urea kha liya': 'POISONING',
  'यूरिया खा लिया': 'POISONING',
  'pet bahut phula hua hai': 'BLOAT',
  'uthti nahi': 'CANNOT_STAND',
  'do din se kuch nahi khaya': 'NOT_EATING_A_DAY',
  'bachcha bahar nahi aa raha': 'CALVING',
  'meri gaay ka pet phool gaya hai': 'BLOAT',
  'kal se nahi khaya': 'NOT_EATING_A_DAY',
  'the cow was poisoned': 'POISONING',
  'she has fits': 'FITS',
};
for (const [phrase, group] of Object.entries(MUST_CATCH)) {
  test(`danger: "${phrase}" -> ${group}`, () => {
    assert.ok(findDangerWords(phrase).includes(group), JSON.stringify(findDangerWords(phrase)));
    assert.ok(findDangerWords(phrase.toUpperCase()).includes(group), 'any case');
  });
}

test('English words match as whole words only: "benefits" is not FITS', () => {
  for (const t of ['benefits of this medicine', 'the outfits', 'saaph pani diya', 'bloodline is good', 'unpoisonedx']) {
    assert.deepEqual(findDangerWords(t), [], t);
  }
});

test('every listed word or phrase finds itself', () => {
  for (const [group, words] of Object.entries(DANGER_WORDS)) {
    for (const w of words) assert.ok(findDangerWords(`gaay ${w} hai`).includes(group), `${group}: ${w}`);
  }
});
