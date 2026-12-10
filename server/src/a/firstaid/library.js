// Owned by A. The first-aid library (data/firstaid.json) and its search index (data/firstaid.index.json).
// Both are built and checked by the Python tools in rag/ (fetch_sources.py, build_index.py): every step
// there is taken from a trusted source, with a quote checked word for word. Nothing here writes text.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../../shared/config.js';

let cache = null;

/** The text that was embedded and hashed. Must match search_text() in rag/build_index.py. */
export function searchText(e) {
  return [e.id, e.title.en, ...e.steps.en, (e.keywords ?? []).join(', ')].join('\n');
}

export function libraryHash(entries) {
  return crypto.createHash('sha256').update(entries.map(searchText).join('\n\n'), 'utf8').digest('hex');
}

function readJson(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

/**
 * { entries, byId, sources, index } where index is null when it is missing or out of date
 * (then only the tree and the GENERAL entry are used: no search). Loaded once.
 */
export function loadLibrary() {
  if (cache) return cache;
  const lib = readJson(path.join(config.paths.data, 'firstaid.json'));
  if (!lib) throw new Error('data/firstaid.json is missing');
  const sources = Object.fromEntries((readJson(path.join(config.paths.repoRoot, 'rag', 'sources.json')) ?? []).map((s) => [s.id, s]));
  let index = readJson(path.join(config.paths.data, 'firstaid.index.json'));
  if (index && index.libraryHash !== libraryHash(lib.entries)) {
    console.warn('[firstaid] data/firstaid.index.json is out of date: search is off until rag/build_index.py --embed is run');
    index = null;
  }
  cache = { entries: lib.entries, byId: Object.fromEntries(lib.entries.map((e) => [e.id, e])), sources, index };
  return cache;
}

/** Tests only: use another library / index (null = reload from disk next time). */
export function useLibrary(lib) {
  cache = lib;
}
