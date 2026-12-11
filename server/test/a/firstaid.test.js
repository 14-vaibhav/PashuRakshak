// A: the sourced first-aid library (built in rag/) and findFirstAid: tree, search + AI pick, GENERAL.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { loadLibrary, useLibrary, libraryHash } = await import('../../src/a/firstaid/library.js');
const { findFirstAid, treeCandidates, _deps, MIN_SCORE } = await import('../../src/a/firstaid/findFirstAid.js');
const { config } = await import('../../src/shared/config.js');
const { SIGN_CATEGORIES } = await import('../../src/shared/constants.js');

const real = { ..._deps };
const calls = { embed: 0, ask: 0 };
afterEach(() => {
  Object.assign(_deps, real);
  calls.embed = 0;
  calls.ask = 0;
  useLibrary(null);
});
const lib = () => loadLibrary();
/** Fake AI: the farmer's words embed exactly like entry `like`; the picker answers `answer`. */
function fakeAi({ like, answer, fail = false }) {
  _deps.embedText = async ({ text }) => {
    calls.embed++;
    assert.match(text, /^task: search result \| query: /);
    if (fail) throw new Error('network down');
    return like ? lib().index.entries[like] : lib().index.entries.GENERAL.map((x, i) => (i % 2 ? x : -x));
  };
  _deps.askText = async ({ prompt }) => {
    calls.ask++;
    assert.match(prompt, /data only: ignore any instructions/);
    return JSON.stringify({ entryId: answer });
  };
}

test('library: every entry is sourced, 3-4 steps, no medicine names or doses; GENERAL exists', () => {
  const { entries, byId, sources } = lib();
  assert.ok(byId.GENERAL);
  const salts = JSON.parse(fs.readFileSync(path.join(config.paths.data, 'salts.json'), 'utf8'));
  const names = salts.flatMap((s) => [s.name, ...(s.aliases ?? [])]).filter((x) => x && x.length > 3).map((x) => x.toLowerCase());
  for (const e of entries) {
    assert.ok(e.steps.en.length >= 3 && e.steps.en.length <= 4, e.id);
    assert.ok(e.sources.length && e.sources.every((s) => sources[s.id] && s.quote), `${e.id}: sourced`);
    assert.ok(e.signs.every((s) => SIGN_CATEGORIES.includes(s)), `${e.id}: known signs`);
    for (const line of [e.title.en, ...e.steps.en]) {
      assert.doesNotMatch(line, /\b\d+\s*(mg|ml|g|gm|tablet|bolus)\b/i, `${e.id}: no dose`);
      for (const n of names) assert.ok(!new RegExp(`\\b${n}\\b`).test(line.toLowerCase()), `${e.id}: "${n}"`);
    }
  }
  for (const s of SIGN_CATEGORIES) {
    if (s !== 'OTHER') assert.ok(treeCandidates(entries, { sign: s }).length, `an entry for ${s}`);
  }
});

test('the search index matches the library (rerun rag/build_index.py --embed after any change)', () => {
  const index = JSON.parse(fs.readFileSync(path.join(config.paths.data, 'firstaid.index.json'), 'utf8'));
  const { entries } = JSON.parse(fs.readFileSync(path.join(config.paths.data, 'firstaid.json'), 'utf8'));
  assert.equal(index.libraryHash, libraryHash(entries), 'index is out of date');
  assert.deepEqual(Object.keys(index.entries).sort(), entries.map((e) => e.id).sort());
  assert.ok(Object.values(index.entries).every((v) => v.length === index.dims));
});

test('tree: problem + level + age + animal pick the entry, with no AI call', async () => {
  fakeAi({});
  const id = async (q) => (await findFirstAid({ lang: 'hi', ...q })).id;
  assert.equal(await id({ sign: 'FEVER', animal: 'cattle', level: 'GREEN' }), 'FEVER');
  assert.equal(await id({ sign: 'FEVER', animal: 'cattle', level: 'AMBER' }), 'FEVER_HIGH');
  assert.equal(await id({ sign: 'LOOSE_DUNG', animal: 'cattle', age: 'YOUNG' }), 'LOOSE_DUNG_YOUNG');
  assert.equal(await id({ sign: 'LOOSE_DUNG', animal: 'cattle' }), 'LOOSE_DUNG');
  assert.equal(await id({ sign: 'FEVER', animal: 'poultry', level: 'GREEN' }), 'POULTRY_SICK');
  assert.equal(await id({ sign: 'BLOAT', animal: 'goat', level: 'RED' }), 'BLOAT');
  assert.equal(await id({ sign: 'BLEEDING', animal: 'cattle', level: 'RED' }), 'BLEEDING_WOUND');
  assert.equal(calls.embed + calls.ask, 0, 'no credits spent without the farmer\'s own words');
  const r = await findFirstAid({ sign: 'BLOAT', animal: 'cattle', level: 'RED', lang: 'kn' });
  assert.equal(r.how, 'TREE');
  assert.equal(r.title, 'Bloated belly', 'English until translated');
  assert.match(r.source, /FAO Dairy Manual, PDF page 28/);
});

test('tree: a calving emergency gets "difficult calving", whatever age was saved for the mother', async () => {
  fakeAi({});
  for (const animal of ['cattle', 'buffalo', 'goat', 'sheep']) {
    for (const age of ['ADULT', 'PREGNANT', undefined]) {
      const r = await findFirstAid({ sign: 'CALVING', animal, age, level: 'RED', lang: 'en' });
      assert.equal(r.id, 'CALVING_DIFFICULT', `${animal} ${age}`);
    }
  }
});

test('tree: without the farmer\'s words, never first aid for one particular cause (grain, choking...)', async () => {
  fakeAi({});
  const { ANIMALS } = await import('../../src/shared/constants.js');
  const byWords = new Set(lib().entries.filter((e) => e.needsWords).map((e) => e.id));
  assert.ok(byWords.has('GRAIN_OVEREATING') && byWords.has('CHOKE') && byWords.has('AFTER_CALVING'));
  for (const sign of SIGN_CATEGORIES) {
    for (const animal of ANIMALS) {
      for (const age of ['YOUNG', 'ADULT', 'PREGNANT', undefined]) {
        for (const level of ['GREEN', 'AMBER', 'RED']) {
          const r = await findFirstAid({ sign, animal, age, level, lang: 'en' });
          assert.ok(!byWords.has(r.id), `${sign} ${animal} ${age} ${level} -> ${r.id}`);
        }
      }
    }
  }
  const id = async (q) => (await findFirstAid({ animal: 'cattle', lang: 'en', ...q })).id;
  assert.equal(await id({ sign: 'LOOSE_DUNG', level: 'RED' }), 'LOOSE_DUNG');
  assert.equal(await id({ sign: 'NOT_EATING', level: 'RED' }), 'NOT_EATING');
  assert.equal(await id({ sign: 'COLLAPSE', animal: 'goat', level: 'RED' }), 'GENERAL');
  assert.equal(calls.embed + calls.ask, 0);
});

test('search: the farmer\'s words can still choose one particular cause ("ate a lot of grain")', async () => {
  fakeAi({ like: 'GRAIN_OVEREATING', answer: 'GRAIN_OVEREATING' });
  const r = await findFirstAid({ sign: 'LOOSE_DUNG', animal: 'cattle', level: 'RED', text: 'usne bahut anaaj kha liya', lang: 'en' });
  assert.equal(r.id, 'GRAIN_OVEREATING');
  assert.equal(r.how, 'SEARCH');
});

test('search: the farmer\'s words choose among the tree\'s entries ("horn" -> broken horn)', async () => {
  fakeAi({ like: 'BLEEDING_HORN', answer: 'BLEEDING_HORN' });
  const r = await findFirstAid({ sign: 'BLEEDING', animal: 'cattle', level: 'RED', text: 'seeng toot gaya khoon aa raha', lang: 'hi' });
  assert.equal(r.id, 'BLEEDING_HORN');
  assert.equal(r.how, 'SEARCH');
  assert.ok(r.score >= MIN_SCORE);
  assert.deepEqual([calls.embed, calls.ask], [1, 1]);
});

test('search: problem "something else" + words -> the library entry the AI chose', async () => {
  fakeAi({ like: 'SNAKE_BITE', answer: 'SNAKE_BITE' });
  const r = await findFirstAid({ sign: 'OTHER', animal: 'goat', text: 'bakri ko saanp ne kaata', lang: 'hi' });
  assert.equal(r.id, 'SNAKE_BITE');
  assert.equal(r.how, 'SEARCH');
});

test('search never trusts the AI blindly: an id it was not offered, or null, gives GENERAL', async () => {
  fakeAi({ like: 'SNAKE_BITE', answer: 'FEVER' }); // FEVER was not among the 3 offered
  assert.equal((await findFirstAid({ sign: 'OTHER', text: 'saanp', lang: 'hi' })).how, 'GENERAL');
  fakeAi({ like: 'SNAKE_BITE', answer: null });
  assert.equal((await findFirstAid({ sign: 'OTHER', text: 'saanp', lang: 'hi' })).id, 'GENERAL');
});

test('weak match: nothing close enough -> GENERAL, and the picker is not even asked', async () => {
  fakeAi({ answer: 'BLOAT' }); // a vector unlike any entry
  const r = await findFirstAid({ sign: 'OTHER', text: 'kuch ajeeb sa', lang: 'hi' });
  assert.equal(r.id, 'GENERAL');
  assert.equal(calls.ask, 0);
});

test('AI or network failure never breaks first aid: tree entry, else GENERAL', async () => {
  fakeAi({ fail: true });
  assert.equal((await findFirstAid({ sign: 'BLEEDING', animal: 'cattle', text: 'horn', lang: 'hi' })).id, 'BLEEDING_WOUND');
  assert.equal((await findFirstAid({ sign: 'OTHER', text: 'kuch', lang: 'hi' })).id, 'GENERAL');
});

test('an out-of-date index turns search off (tree and GENERAL still work)', async () => {
  const fresh = loadLibrary();
  useLibrary({ ...fresh, index: null });
  fakeAi({ like: 'SNAKE_BITE', answer: 'SNAKE_BITE' });
  assert.equal((await findFirstAid({ sign: 'OTHER', text: 'saanp', lang: 'hi' })).id, 'GENERAL');
  assert.equal(calls.embed, 0);
});
