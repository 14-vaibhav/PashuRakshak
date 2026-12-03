import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  parseAnswers, scoreOne, runEval, summarize, formatReport, exitCodeFor, COLUMNS,
} from '../../scripts/eval-labels.js';

const HEADER = COLUMNS.join(',');
const ans = (o) => ({ file: 'x.jpg', saltIds: ['SALT-0001'], expiry: '2027-03', condition: 'clean', expectedOutcome: 'READ', ...o });
const okLabel = { ok: true, label: { brand: 'B', salt: 'S', expiry: 'EXP 03/27' } };
const okMatch = (o) => ({ ok: true, productId: 'PRD-00001', saltIds: ['SALT-0001'], matchScore: 0.9, matchedBy: 'brand', expiry: '2027-03', ...o });

// ---- answers.csv ----

test('parseAnswers reads the PRD example rows', () => {
  const { rows, problems } = parseAnswers(`${HEADER}
IMG_0001.jpg,Example-Vet 500,SALT-0001,2027-03,clean,READ,cattle,SAFE
IMG_0002.jpg,,,,blurred,REFUSE,cattle,
IMG_0003.jpg,"Combo, Forte",SALT-0001;SALT-0002,,cut,READ,goat,`);
  assert.deepEqual(problems, []);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0].saltIds, ['SALT-0001']);
  assert.equal(rows[1].expiry, null);
  assert.deepEqual(rows[1].saltIds, []);
  assert.equal(rows[2].brand, 'Combo, Forte');
  assert.deepEqual(rows[2].saltIds, ['SALT-0001', 'SALT-0002']);
});

test('parseAnswers reports bad rows with line numbers and leaves them out', () => {
  const { rows, problems } = parseAnswers(`${HEADER}
a.jpg,,SALT-1,2027-13,dark,MAYBE,dog,
b.jpg,,,,clean,READ,,`);
  assert.equal(rows.length, 0);
  assert.match(problems[0], /^line 2: condition "dark".*expectedOutcome "MAYBE".*saltId "SALT-1".*expiry "2027-13".*animal "dog"/);
  assert.match(problems[1], /^line 3: a READ row needs saltIds/);
});

test('parseAnswers rejects a wrong header and an empty file', () => {
  assert.match(parseAnswers('file,brand\nx.jpg,y').problems[0], /header must be/);
  assert.deepEqual(parseAnswers('').problems, ['answers.csv is empty']);
  assert.deepEqual(parseAnswers(`${HEADER}\n`), { rows: [], problems: [] });
});

// ---- scoring one photo ----

test('read correctly: both ok, same salts (any order), same expiry', () => {
  assert.equal(scoreOne(ans({ saltIds: ['SALT-0002', 'SALT-0001'] }), okLabel, okMatch({ saltIds: ['SALT-0001', 'SALT-0002'] })).outcome, 'READ_CORRECT');
});

test('correctly refused: readLabel or matchProduct said ok:false', () => {
  assert.deepEqual(scoreOne(ans(), { ok: false, reason: 'LOW_CONFIDENCE' }, null), { outcome: 'REFUSED', detail: 'readLabel LOW_CONFIDENCE' });
  assert.deepEqual(scoreOne(ans(), okLabel, { ok: false, reason: 'NO_MATCH', expiry: null }), { outcome: 'REFUSED', detail: 'matchProduct NO_MATCH' });
});

test('confidently wrong: wrong salt', () => {
  const r = scoreOne(ans(), okLabel, okMatch({ saltIds: ['SALT-0009'] }));
  assert.equal(r.outcome, 'CONFIDENTLY_WRONG');
  assert.match(r.detail, /saltIds SALT-0009 \(expected SALT-0001\)/);
});

test('confidently wrong: wrong expiry, or expiry found when the answer has none', () => {
  assert.match(scoreOne(ans(), okLabel, okMatch({ expiry: '2026-03' })).detail, /expiry 2026-03 \(expected 2027-03\)/);
  assert.equal(scoreOne(ans({ expiry: null }), okLabel, okMatch({ expiry: '2027-03' })).outcome, 'CONFIDENTLY_WRONG');
  assert.equal(scoreOne(ans({ expiry: null }), okLabel, okMatch({ expiry: null })).outcome, 'READ_CORRECT');
});

test('a photo that should be refused but is read is confidently wrong', () => {
  const r = scoreOne(ans({ saltIds: [], expiry: null, expectedOutcome: 'REFUSE' }), okLabel, okMatch({ expiry: null }));
  assert.equal(r.outcome, 'CONFIDENTLY_WRONG');
  assert.match(r.detail, /expected a refusal/);
});

// ---- the whole run, with fake readLabel / matchProduct ----

test('runEval + summarize + report, with fake results', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-eval-'));
  try {
    for (const f of ['ok.jpg', 'blur.jpg', 'wrong.jpg', 'boom.jpg', 'dark.jpg']) await fs.writeFile(path.join(dir, f), 'x');
    const rows = [
      ans({ file: 'ok.jpg' }),
      ans({ file: 'blur.jpg', condition: 'blurred', expectedOutcome: 'REFUSE', saltIds: [], expiry: null }),
      ans({ file: 'wrong.jpg', condition: 'cut' }),
      ans({ file: 'dark.jpg', condition: 'low_light' }),
      ans({ file: 'boom.jpg' }),
      ans({ file: 'gone.jpg' }),
    ];
    const fakeRead = async (p) => {
      const f = path.basename(p);
      if (f === 'blur.jpg') return { ok: false, reason: 'UNREADABLE' };
      if (f === 'dark.jpg') return { ok: false, reason: 'LOW_CONFIDENCE' };
      if (f === 'boom.jpg') throw new Error('kaboom');
      return { ...okLabel, file: f };
    };
    const wrongAware = async (p) => {
      const r = await fakeRead(p);
      return r.ok ? { ok: true, label: { ...r.label, _file: path.basename(p) } } : r;
    };
    const matchAware = async (label) => (label._file === 'wrong.jpg' ? okMatch({ saltIds: ['SALT-0042'] }) : okMatch());

    let t = 0;
    const clock = () => (t += 100); // every call advances 100 ms: each photo takes 100 ms
    const results = await runEval({ rows, photosDir: dir, readLabel: wrongAware, matchProduct: matchAware, clock });
    const s = summarize(results);

    assert.deepEqual(
      { total: s.total, read: s.read, refused: s.refused, wrong: s.wrong, missing: s.missing, error: s.error, missedReads: s.missedReads },
      { total: 6, read: 1, refused: 2, wrong: 1, missing: 1, error: 1, missedReads: 1 },
    );
    assert.deepEqual(s.wrongFiles, [{ file: 'wrong.jpg', detail: 'saltIds SALT-0042 (expected SALT-0001)' }]);
    assert.deepEqual(s.missingFiles, ['gone.jpg']);
    assert.equal(s.avgMs, 100);
    assert.deepEqual(s.byCondition.cut, { total: 1, read: 0, refused: 0, wrong: 1, missing: 0, error: 0 });
    assert.equal(s.byCondition.blurred.refused, 1);
    assert.equal(exitCodeFor(s), 1);

    const report = formatReport(s);
    assert.match(report, /Confidently wrong: 1 {3}<-- MUST BE 0/);
    assert.match(report, /✗ wrong\.jpg: saltIds SALT-0042/);
    assert.match(report, /! boom\.jpg: kaboom/);
    assert.match(report, /Missing photos: 1 \(gone\.jpg\)/);
    assert.match(report, /cut {8}1 photos: read 0, refused 0, wrong 1/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('slowest photo is reported', () => {
  const s = summarize([
    { file: 'a.jpg', condition: 'clean', outcome: 'READ_CORRECT', ms: 900 },
    { file: 'b.jpg', condition: 'clean', outcome: 'REFUSED', ms: 4200, expectedOutcome: 'REFUSE' },
  ]);
  assert.deepEqual(s.slowest, { file: 'b.jpg', ms: 4200 });
  assert.equal(s.avgMs, 2550);
  assert.match(formatReport(s), /slowest 4200 ms \(b\.jpg\)/);
});

test('exit code: 0 only when something was evaluated and nothing is confidently wrong', () => {
  assert.equal(exitCodeFor(summarize([{ file: 'a', condition: 'clean', outcome: 'READ_CORRECT', ms: 1 }])), 0);
  assert.equal(exitCodeFor(summarize([{ file: 'a', condition: 'clean', outcome: 'REFUSED', ms: 1 }])), 0);
  assert.equal(exitCodeFor(summarize([])), 1, 'an empty exam must not pass');
  assert.equal(exitCodeFor(summarize([{ file: 'a', condition: 'clean', outcome: 'MISSING_PHOTO', ms: null }])), 1);
});
