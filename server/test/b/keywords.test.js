// Free-text check-in answers. The dangerous mistake is reading "not better" as BETTER (wrong reassurance).
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkinAnswerFromText, yesNoFromText, signFromText } from '../../src/b/receptionist/keywords.js';

test('check-in answers: digits and plain words', () => {
  assert.equal(checkinAnswerFromText('1'), 'BETTER');
  assert.equal(checkinAnswerFromText(' 2 '), 'SAME');
  assert.equal(checkinAnswerFromText('3'), 'WORSE');
  assert.equal(checkinAnswerFromText('she is better today'), 'BETTER');
  assert.equal(checkinAnswerFromText('wahi haal hai, same'), 'SAME');
  assert.equal(checkinAnswerFromText('गाय की हालत खराब है'), 'WORSE');
});

test('a negated "better" is never BETTER', () => {
  for (const s of ['not better', 'no better', "isn't better", 'theek nahi hai', 'ठीक नहीं है', 'ಚೆನ್ನಾಗಿ ಇಲ್ಲ']) {
    assert.notEqual(checkinAnswerFromText(s), 'BETTER', s);
  }
});

test('a WORSE word always wins, even next to a digit or "better"', () => {
  assert.equal(checkinAnswerFromText('2 days and worse'), 'WORSE');
  assert.equal(checkinAnswerFromText('not better, worse'), 'WORSE');
});

test('unclear replies give null (the buttons are sent again)', () => {
  assert.equal(checkinAnswerFromText('hmm'), null);
  assert.equal(checkinAnswerFromText('12'), null);
  assert.equal(checkinAnswerFromText(''), null);
});

test('day 7: any negation is NO, so a case never closes as recovered by mistake', () => {
  assert.equal(yesNoFromText('yes'), 'YES');
  assert.equal(yesNoFromText('haan'), 'YES');
  assert.equal(yesNoFromText('1'), 'YES');
  assert.equal(yesNoFromText('no'), 'NO');
  assert.equal(yesNoFromText('not yet'), 'NO');
  assert.equal(yesNoFromText('haan, abhi nahi'), 'NO');
  assert.equal(yesNoFromText('ಇಲ್ಲ'), 'NO');
  assert.equal(yesNoFromText('maybe'), null);
});

test('problem text maps to a sign category, else OTHER (never a disease name)', () => {
  assert.equal(signFromText('गाय खाना नहीं खा रही'), 'NOT_EATING');
  assert.equal(signFromText('loose motion since morning'), 'LOOSE_DUNG');
  assert.equal(signFromText('something is wrong'), 'OTHER');
});
