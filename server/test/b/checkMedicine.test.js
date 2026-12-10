import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkMedicine, loadSalts } from '../../src/b/safety/checkMedicine.js';

// Test-only rows. NOT real safety data.
const all = { cattle: true, buffalo: true, goat: true, sheep: true, pig: true, poultry: true };
const rows = [
  { saltId: 'SALT-0001', allowed: all, banned: false, withdrawal: { milkDays: 3, meatDays: 14, eggDays: null }, vetChecked: true },
  { saltId: 'SALT-0002', allowed: { ...all, goat: false }, banned: false, withdrawal: { milkDays: 5, meatDays: 7, eggDays: null }, vetChecked: true },
  { saltId: 'SALT-0003', allowed: all, banned: true, withdrawal: {}, vetChecked: true },
  { saltId: 'SALT-0004', allowed: all, banned: false, withdrawal: { milkDays: 1 }, vetChecked: false },
];
const file = path.join(os.tmpdir(), `salts-${process.pid}.json`);
fs.writeFileSync(file, JSON.stringify(rows));
loadSalts(file);
const now = new Date('2026-12-10');
const run = (ids, animal, exp) => checkMedicine(ids, animal, exp, { now });

test('SAFE with waiting days', async () => {
  const r = await run(['SALT-0001'], 'cattle', '2027-03');
  assert.equal(r.verdict, 'SAFE');
  assert.deepEqual(r.waitingDays, { milk: 3, meat: 14, egg: null });
});
test('expiry month itself is still valid; month before is EXPIRED', async () => {
  assert.equal((await run(['SALT-0001'], 'cattle', '2026-12')).verdict, 'SAFE');
  assert.equal((await run(['SALT-0001'], 'cattle', '2026-11')).verdict, 'EXPIRED');
});
test('WRONG_ANIMAL', async () => assert.equal((await run(['SALT-0002'], 'goat', '2027-01')).verdict, 'WRONG_ANIMAL'));
test('BANNED beats everything', async () => assert.equal((await run(['SALT-0002', 'SALT-0003'], 'goat', '2020-01')).verdict, 'BANNED'));
test('not vet-checked = NOT_IN_LIST', async () => assert.equal((await run(['SALT-0004'], 'cattle', '2027-01')).verdict, 'NOT_IN_LIST'));
test('combination takes the strictest and longest wait', async () => {
  const r = await run(['SALT-0001', 'SALT-0002'], 'cattle', '2027-01');
  assert.equal(r.verdict, 'SAFE');
  assert.deepEqual(r.waitingDays, { milk: 5, meat: 14, egg: null });
});
test('missing expiry is flagged, not guessed', async () => {
  const r = await run(['SALT-0001'], 'cattle', null);
  assert.equal(r.verdict, 'SAFE');
  assert.ok(r.reasons.includes('EXPIRY_UNKNOWN'));
});
test('unknown animal throws', async () => assert.rejects(() => run(['SALT-0001'], 'horse', null)));

test('a government-banned salt (with its source) is BANNED even before the vet check', async () => {
  const f = path.join(os.tmpdir(), `salts-ban-${process.pid}.json`);
  fs.writeFileSync(f, JSON.stringify([
    { saltId: 'SALT-0047', name: 'Colistin', allowed: all, banned: true, bannedSource: 'Test: ban order S.O. 0000(E)', withdrawal: {}, vetChecked: false },
    { saltId: 'SALT-0048', name: 'No source', allowed: all, banned: true, withdrawal: {}, vetChecked: false },
    { saltId: 'SALT-0049', name: 'Ordinary', allowed: all, banned: false, withdrawal: { milkDays: 2 }, vetChecked: false },
  ]));
  loadSalts(f);
  try {
    const banned = await run(['SALT-0047'], 'cattle', '2027-03');
    assert.equal(banned.verdict, 'BANNED');
    assert.equal(banned.waitingDays, null, 'no waiting days from an unchecked row');
    assert.equal((await run(['SALT-0047', 'SALT-0049'], 'cattle', '2027-03')).verdict, 'BANNED', 'banned wins in a mix');
    assert.equal((await run(['SALT-0048'], 'cattle', '2027-03')).verdict, 'NOT_IN_LIST', 'a ban without its source still needs the vet');
    assert.equal((await run(['SALT-0049'], 'cattle', '2027-03')).verdict, 'NOT_IN_LIST', 'an ordinary unchecked salt');
  } finally {
    loadSalts(file);
  }
});
