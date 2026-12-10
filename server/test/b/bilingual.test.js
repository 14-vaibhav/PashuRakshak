// Both languages on screen, and the (not yet run) Sarvam translation tool. No real API calls.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';

const { bilingual, bilingualTitle, useSentences, getSentence } = await import('../../src/b/safety/sentences.js');
const { workList, translateAll, placeholdersOf } = await import('../../scripts/translate-sentences.js');

const SAMPLE = {
  _meta: {},
  ASK_ANIMAL: { reviewed: false, en: 'Which animal is this for?', hi: 'यह किस जानवर के लिए है?', kn: 'Which animal is this for?' },
  VERDICT_SAFE: { reviewed: false, en: '{brand}: milk safe after {milkDays} days.', hi: '{brand}: {milkDays} दिन बाद दूध सुरक्षित।', kn: '{brand}: milk safe after {milkDays} days.' },
  BTN_YES: { reviewed: false, en: 'Yes', hi: 'हाँ', kn: 'Yes' },
  BTN_SINCE_LONG: { reviewed: false, en: 'More than 3 days', hi: '3 दिन से ज़्यादा', kn: 'More than 3 days' },
};
after(() => useSentences(null)); // back to the real file for other tests

test('a translated line shows the farmer\'s language, then the English meaning', () => {
  useSentences(structuredClone(SAMPLE));
  assert.equal(bilingual('ASK_ANIMAL', 'hi'), 'यह किस जानवर के लिए है?\n(Which animal is this for?)');
  assert.equal(bilingual('VERDICT_SAFE', 'hi', { brand: 'Albentas', milkDays: 3 }), 'Albentas: 3 दिन बाद दूध सुरक्षित।\n(Albentas: milk safe after 3 days.)');
});

test('a line still in English (placeholder) is shown once, not twice', () => {
  useSentences(structuredClone(SAMPLE));
  assert.equal(bilingual('ASK_ANIMAL', 'kn'), 'Which animal is this for?');
});

test('button titles: "हाँ / Yes" when both fit, the farmer\'s language only when too long', () => {
  useSentences(structuredClone(SAMPLE));
  assert.equal(bilingualTitle('BTN_YES', 'hi', 20), 'हाँ / Yes');
  assert.equal(bilingualTitle('BTN_SINCE_LONG', 'hi', 20), '3 दिन से ज़्यादा', '"3 दिन से ज़्यादा / More than 3 days" is over 20');
  assert.equal(bilingualTitle('BTN_YES', 'kn', 20), 'Yes', 'not translated yet: once');
});

test('the voice text (getSentence) stays in the farmer\'s language only', () => {
  useSentences(structuredClone(SAMPLE));
  assert.equal(getSentence('ASK_ANIMAL', 'hi'), 'यह किस जानवर के लिए है?');
});

test('translation tool: only lines still in English are sent; --force sends all', () => {
  const jobs = workList(SAMPLE);
  assert.deepEqual(jobs.map((j) => `${j.key}/${j.lang}`).sort(), ['ASK_ANIMAL/kn', 'BTN_SINCE_LONG/kn', 'BTN_YES/kn', 'VERDICT_SAFE/kn']);
  assert.equal(workList(SAMPLE, { force: true }).length, 8);
  assert.deepEqual(workList(SAMPLE, { langs: ['hi'], only: ['BTN_YES'], force: true }).map((j) => j.key), ['BTN_YES']);
});

test('translation tool: lost placeholders, too-long buttons and errors keep the English', async () => {
  const fake = async (text) => {
    if (text.startsWith('{brand}')) return 'ದಿನಗಳ ನಂತರ ಹಾಲು ಸುರಕ್ಷಿತ'; // dropped {brand} and {milkDays}
    if (text === 'More than 3 days') return 'ಮೂರು ದಿನಗಳಿಗಿಂತ ಹೆಚ್ಚು ಸಮಯದಿಂದ'; // over 20
    if (text === 'Yes') throw new Error('HTTP 429');
    return 'ಇದು ಯಾವ ಪ್ರಾಣಿಗೆ?';
  };
  const { sentences, report } = await translateAll(SAMPLE, workList(SAMPLE), fake);
  assert.equal(sentences.ASK_ANIMAL.kn, 'ಇದು ಯಾವ ಪ್ರಾಣಿಗೆ?');
  assert.equal(sentences.VERDICT_SAFE.kn, SAMPLE.VERDICT_SAFE.kn, 'placeholders lost: kept English');
  assert.equal(sentences.BTN_SINCE_LONG.kn, 'More than 3 days', 'too long: kept English');
  assert.equal(sentences.BTN_YES.kn, 'Yes', 'API error: kept English');
  assert.deepEqual(report.done, ['ASK_ANIMAL/kn']);
  assert.equal(report.skipped.length, 3);
  assert.equal(sentences.ASK_ANIMAL.en, SAMPLE.ASK_ANIMAL.en, 'English never changed');
  assert.equal(sentences.ASK_ANIMAL.reviewed, false, 'reviewed flag never changed');
  assert.equal(SAMPLE.ASK_ANIMAL.kn, 'Which animal is this for?', 'input not modified');
  assert.equal(placeholdersOf('{b} x {a} {b}'), '{a} {b}');
});
