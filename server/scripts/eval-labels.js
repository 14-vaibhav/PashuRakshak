// `npm run eval`: the photo exam (PRD section 18). Runs every photo in
// data/exam/answers.csv through readLabel then matchProduct and scores it:
//   read correctly     both ok, saltIds equal as a set, expiry equal
//   correctly refused  readLabel or matchProduct returned ok:false
//   confidently wrong  both ok, but saltIds or expiry differ  <- must be 0
// Exits 1 if anything is confidently wrong (or nothing could be evaluated).
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../src/shared/config.js';
import { ID_PATTERNS, EXPIRY_PATTERN, ANIMALS } from '../src/shared/constants.js';

export const COLUMNS = ['file', 'brand', 'saltIds', 'expiry', 'condition', 'expectedOutcome', 'animal', 'expectedVerdict'];
export const CONDITIONS = ['clean', 'blurred', 'cut', 'low_light'];
export const OUTCOMES = Object.freeze({ READ: 'READ_CORRECT', REFUSED: 'REFUSED', WRONG: 'CONFIDENTLY_WRONG', MISSING: 'MISSING_PHOTO', ERROR: 'ERROR' });

// ---- answers.csv ----

// One CSV line -> fields. Handles "quoted, fields" and "" escapes.
function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

// Returns { rows, problems }. Bad rows are reported and left out.
export function parseAnswers(text) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (!lines.length) return { rows: [], problems: ['answers.csv is empty'] };
  const header = splitCsvLine(lines[0]);
  if (header.join(',') !== COLUMNS.join(',')) {
    return { rows: [], problems: [`answers.csv header must be: ${COLUMNS.join(',')}`] };
  }

  const rows = [];
  const problems = [];
  lines.slice(1).forEach((line, i) => {
    const lineNo = i + 2;
    const f = splitCsvLine(line);
    const rec = Object.fromEntries(COLUMNS.map((c, j) => [c, f[j] ?? '']));
    const bad = [];
    const saltIds = rec.saltIds ? rec.saltIds.split(';').map((s) => s.trim()).filter(Boolean) : [];

    if (!rec.file) bad.push('missing file name');
    if (!CONDITIONS.includes(rec.condition)) bad.push(`condition "${rec.condition}" (use ${CONDITIONS.join(', ')})`);
    if (!['READ', 'REFUSE'].includes(rec.expectedOutcome)) bad.push(`expectedOutcome "${rec.expectedOutcome}" (use READ or REFUSE)`);
    for (const s of saltIds) if (!ID_PATTERNS.salt.test(s)) bad.push(`saltId "${s}"`);
    if (rec.expiry && !EXPIRY_PATTERN.test(rec.expiry)) bad.push(`expiry "${rec.expiry}" (use YYYY-MM or leave empty)`);
    if (rec.expectedOutcome === 'READ' && !saltIds.length) bad.push('a READ row needs saltIds');
    if (rec.animal && !ANIMALS.includes(rec.animal)) bad.push(`animal "${rec.animal}"`);

    if (bad.length) problems.push(`line ${lineNo}: ${bad.join('; ')}`);
    else rows.push({ ...rec, saltIds, expiry: rec.expiry || null });
  });
  return { rows, problems };
}

// ---- scoring ----

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// One photo's results vs the answer key.
export function scoreOne(answer, labelResult, matchResult) {
  if (!labelResult?.ok) return { outcome: OUTCOMES.REFUSED, detail: `readLabel ${labelResult?.reason}` };
  if (!matchResult?.ok) return { outcome: OUTCOMES.REFUSED, detail: `matchProduct ${matchResult?.reason}` };

  const problems = [];
  if (!sameSet([...new Set(matchResult.saltIds)], [...new Set(answer.saltIds)])) {
    problems.push(`saltIds ${matchResult.saltIds.join(';') || '-'} (expected ${answer.saltIds.join(';') || 'a refusal'})`);
  }
  if ((matchResult.expiry ?? null) !== (answer.expiry ?? null)) {
    problems.push(`expiry ${matchResult.expiry ?? 'null'} (expected ${answer.expiry ?? 'null'})`);
  }
  return problems.length
    ? { outcome: OUTCOMES.WRONG, detail: problems.join(', ') }
    : { outcome: OUTCOMES.READ, detail: `${matchResult.matchedBy} ${matchResult.productId ?? ''}`.trim() };
}

// Runs every row through the two functions (one at a time, to measure honest timings).
export async function runEval({ rows, photosDir, readLabel, matchProduct, clock = () => Date.now() }) {
  const results = [];
  for (const answer of rows) {
    const photo = path.join(photosDir, answer.file);
    const base = { file: answer.file, condition: answer.condition, expectedOutcome: answer.expectedOutcome };
    try {
      await fs.access(photo);
    } catch {
      results.push({ ...base, outcome: OUTCOMES.MISSING, detail: `not found in ${photosDir}`, ms: null });
      continue;
    }
    const t0 = clock();
    try {
      const labelResult = await readLabel(photo);
      const matchResult = labelResult?.ok ? await matchProduct(labelResult.label) : null;
      results.push({ ...base, ...scoreOne(answer, labelResult, matchResult), ms: clock() - t0 });
    } catch (err) {
      results.push({ ...base, outcome: OUTCOMES.ERROR, detail: err.message, ms: clock() - t0 });
    }
  }
  return results;
}

const emptyCounts = () => ({ total: 0, read: 0, refused: 0, wrong: 0, missing: 0, error: 0 });
const KEY = { READ_CORRECT: 'read', REFUSED: 'refused', CONFIDENTLY_WRONG: 'wrong', MISSING_PHOTO: 'missing', ERROR: 'error' };

export function summarize(results) {
  const all = emptyCounts();
  const byCondition = Object.fromEntries(CONDITIONS.map((c) => [c, emptyCounts()]));
  for (const r of results) {
    for (const bucket of [all, byCondition[r.condition]].filter(Boolean)) {
      bucket.total++;
      bucket[KEY[r.outcome]]++;
    }
  }
  const timed = results.filter((r) => typeof r.ms === 'number');
  const slowest = timed.reduce((a, r) => (!a || r.ms > a.ms ? r : a), null);
  return {
    ...all,
    // A photo that should have been read but was refused: safe, but worth improving.
    missedReads: results.filter((r) => r.outcome === OUTCOMES.REFUSED && r.expectedOutcome === 'READ').length,
    wrongFiles: results.filter((r) => r.outcome === OUTCOMES.WRONG).map((r) => ({ file: r.file, detail: r.detail })),
    missingFiles: results.filter((r) => r.outcome === OUTCOMES.MISSING).map((r) => r.file),
    errorFiles: results.filter((r) => r.outcome === OUTCOMES.ERROR).map((r) => ({ file: r.file, detail: r.detail })),
    avgMs: timed.length ? Math.round(timed.reduce((s, r) => s + r.ms, 0) / timed.length) : null,
    slowest: slowest ? { file: slowest.file, ms: slowest.ms } : null,
    byCondition,
  };
}

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');

export function formatReport(s) {
  const evaluated = s.read + s.refused + s.wrong;
  const lines = [
    `Photo exam: ${s.total} rows, ${evaluated} evaluated`,
    `  Read correctly:    ${s.read} (${pct(s.read, evaluated)})`,
    `  Correctly refused: ${s.refused} (${pct(s.refused, evaluated)})${s.missedReads ? `, of which ${s.missedReads} were readable photos` : ''}`,
    `  Confidently wrong: ${s.wrong}${s.wrong ? '   <-- MUST BE 0' : ''}`,
  ];
  for (const w of s.wrongFiles) lines.push(`    ✗ ${w.file}: ${w.detail}`);
  if (s.error) {
    lines.push(`  Errors: ${s.error}`);
    for (const e of s.errorFiles) lines.push(`    ! ${e.file}: ${e.detail}`);
  }
  if (s.missing) lines.push(`  Missing photos: ${s.missing} (${s.missingFiles.join(', ')})`);
  lines.push(`  Time per photo: average ${s.avgMs ?? '-'} ms, slowest ${s.slowest ? `${s.slowest.ms} ms (${s.slowest.file})` : '-'}`);
  lines.push('  By condition:');
  for (const [c, b] of Object.entries(s.byCondition)) {
    if (b.total) lines.push(`    ${c.padEnd(10)} ${b.total} photos: read ${b.read}, refused ${b.refused}, wrong ${b.wrong}${b.missing ? `, missing ${b.missing}` : ''}`);
  }
  return lines.join('\n');
}

// Exit code: 1 if anything is confidently wrong, or nothing was evaluated.
export function exitCodeFor(s) {
  return s.wrong > 0 || s.read + s.refused + s.wrong === 0 ? 1 : 0;
}

async function main() {
  const examDir = path.join(config.paths.data, 'exam');
  const csv = await fs.readFile(path.join(examDir, 'answers.csv'), 'utf8');
  const { rows, problems } = parseAnswers(csv);
  for (const p of problems) console.error(`answers.csv ${p}`);

  const { readLabel, matchProduct } = await import('../src/a/index.js');
  const results = await runEval({ rows, photosDir: path.join(examDir, 'photos'), readLabel, matchProduct });
  const summary = summarize(results);
  console.log(formatReport(summary));

  // npm run eval -- --json <file>: also save the results for tools/exam_chart.py
  const jsonAt = process.argv.indexOf('--json');
  if (jsonAt !== -1 && process.argv[jsonAt + 1]) {
    const file = path.resolve(process.argv[jsonAt + 1]);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({ generatedAt: new Date().toISOString(), summary, results }, null, 2));
    console.log(`Results saved to ${file}`);
  }
  const code = exitCodeFor(summary);
  if (code && summary.wrong === 0) console.error('Nothing was evaluated: add photos and rows to data/exam/answers.csv');
  process.exit(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
