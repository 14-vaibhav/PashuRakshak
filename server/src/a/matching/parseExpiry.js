// Turns the expiry text printed on a label into 'YYYY-MM', or null.
// Examples: 'EXP 03/27' -> '2027-03', 'MAR-2027' -> '2027-03', '13/2027' -> null.
//
// Safety rule: when in doubt, return null. A null expiry makes B say
// "expiry unknown", which is safe. A wrong expiry could make an expired
// medicine look fine.

const MONTHS = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

// Words that introduce the expiry date. The last one in the text wins, so
// 'MFG 01/25 EXP 12/26' reads the 12/26.
const EXPIRY_MARKER = /\b(?:EXP(?:IRY)?(?:\s*DATE)?|USE\s*(?:BEFORE|BY)|BEST\s*BEFORE)\b/gi;
const MFG_MARKER = /\b(?:MFG|MFD|MANUFACTURED|MFG\.?\s*DATE)\b/i;

const MONTH_NAME = '(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*';

// Tried in this order; the first one that gives a valid month and year wins.
const PATTERNS = [
  // 2027-03, 2027/03, 2027.03
  { re: /\b(\d{4})[-/.](\d{1,2})\b/, get: (m) => [m[1], m[2]] },
  // 31/03/2027, 31-03-27 (day/month/year: keep month and year)
  { re: /\b\d{1,2}[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/, get: (m) => [m[2], m[1]] },
  // 03/2027, 3/2027, 03-27, 03.2027
  { re: /\b(\d{1,2})[-/.](\d{4}|\d{2})\b/, get: (m) => [m[2], m[1]] },
  // MAR 2027, MAR-27, March 2027, MAR.2027
  { re: new RegExp(`\\b${MONTH_NAME}\\.?[\\s./-]*(\\d{4}|\\d{2})\\b`, 'i'), get: (m) => [m[2], MONTHS[m[1].slice(0, 3).toUpperCase()]] },
];

function toYearMonth(yearRaw, monthRaw) {
  let year = Number(yearRaw);
  const month = Number(monthRaw);
  if (String(yearRaw).length === 2) year += 2000; // two-digit years are 20YY
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function parseExpiry(raw) {
  if (typeof raw !== 'string') return null;
  let text = raw.trim();
  if (!text) return null;

  // Keep only what comes after the last expiry marker, if there is one.
  const markers = [...text.matchAll(EXPIRY_MARKER)];
  if (markers.length) {
    const last = markers[markers.length - 1];
    text = text.slice(last.index + last[0].length);
  } else if (MFG_MARKER.test(text)) {
    // Only a manufacturing date was read: never pass it off as the expiry.
    return null;
  }

  for (const { re, get } of PATTERNS) {
    const m = text.match(re);
    if (!m) continue;
    const [year, month] = get(m);
    const result = toYearMonth(year, month);
    if (result) return result;
  }
  return null;
}
