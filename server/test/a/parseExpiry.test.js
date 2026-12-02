import test from 'node:test';
import assert from 'node:assert/strict';
import { parseExpiry } from '../../src/a/matching/parseExpiry.js';
import { EXPIRY_PATTERN } from '../../src/shared/constants.js';

const check = (cases) => {
  for (const [input, expected] of cases) {
    assert.equal(parseExpiry(input), expected, `parseExpiry(${JSON.stringify(input)})`);
  }
};

// Every row of the PRD table (section 17).
test('PRD row 1: month / four-digit year', () => {
  check([['03/2027', '2027-03'], ['3/2027', '2027-03'], ['03-2027', '2027-03'], ['03.2027', '2027-03']]);
});

test('PRD row 2: EXP with two-digit year is 20YY', () => {
  check([['EXP 03/27', '2027-03'], ['EXP. 03-27', '2027-03'], ['Exp:03/27', '2027-03']]);
});

test('PRD row 3: month names', () => {
  check([['Mar 2027', '2027-03'], ['MAR-27', '2027-03'], ['March 2027', '2027-03'], ['MAR.2027', '2027-03']]);
});

test('PRD row 4: year first', () => {
  check([['2027-03', '2027-03'], ['2027/03', '2027-03']]);
});

test('PRD row 5: invalid, empty and garbage give null', () => {
  check([['13/2027', null], ['', null], [null, null], ['garbage', null], [undefined, null], ['   ', null], [42, null]]);
});

test('PRD: MFG and EXP both printed -> the EXP date is used', () => {
  check([
    ['MFG 01/2025 EXP 12/2026', '2026-12'],
    ['MFG.DATE: 01/25 EXP.DATE: 12/26', '2026-12'],
    ['Mfd: Jan 2025 Exp: Dec 2026', '2026-12'],
  ]);
});

test('only a manufacturing date -> null, never used as expiry', () => {
  check([['MFG 01/2025', null], ['Mfd. Jan-25', null]]);
});

test('other common label formats', () => {
  check([
    ['EXP 31/03/2027', '2027-03'], // day/month/year
    ['Expiry Date: 09/2028', '2028-09'],
    ['USE BEFORE 11/27', '2027-11'],
    ['EXP SEPT 2027', '2027-09'],
    ['exp dec-26', '2026-12'],
    ['EXP 00/2027', null],
  ]);
});

test('every non-null result matches the shared EXPIRY_PATTERN', () => {
  for (const s of ['03/27', 'MAR 2027', '2027/12', 'EXP 1/2030']) {
    assert.match(parseExpiry(s), EXPIRY_PATTERN);
  }
});
