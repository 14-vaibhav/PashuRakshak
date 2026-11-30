import test from 'node:test';
import assert from 'node:assert/strict';
import { isDuplicate, _resetDedupe, _dedupeSize } from '../../src/a/whatsapp/dedupe.js';

const DAY = 24 * 60 * 60 * 1000;

test('first time is new, second time is a duplicate', () => {
  _resetDedupe();
  assert.equal(isDuplicate('wamid.A'), false);
  assert.equal(isDuplicate('wamid.A'), true);
  assert.equal(isDuplicate('wamid.B'), false);
});

test('IDs are forgotten after 24 hours', () => {
  _resetDedupe();
  const t0 = 1_000_000;
  isDuplicate('wamid.OLD', t0);
  assert.equal(isDuplicate('wamid.OLD', t0 + DAY - 1), true);
  assert.equal(isDuplicate('wamid.OLD', t0 + DAY + 1 + DAY), false);
});

test('never holds more than 5000 IDs; the oldest go first', () => {
  _resetDedupe();
  for (let i = 0; i < 5100; i++) isDuplicate(`id-${i}`, 1000 + i);
  assert.equal(_dedupeSize(), 5000);
  assert.equal(isDuplicate('id-5099', 7000), true); // newest still remembered
  assert.equal(isDuplicate('id-0', 7000), false); // oldest was dropped
});
