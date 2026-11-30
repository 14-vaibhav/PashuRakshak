// Remembers WhatsApp message IDs we have already handled, so a message that
// Meta delivers twice is only processed once. In memory: cleared on restart.

const TTL_MS = 24 * 60 * 60 * 1000; // keep IDs for 24 hours
const MAX_IDS = 5000;

// A Map keeps insertion order, so the first key is always the oldest.
const seen = new Map(); // id -> time first seen (ms)

function prune(now) {
  for (const [id, at] of seen) {
    if (now - at < TTL_MS && seen.size <= MAX_IDS) break;
    seen.delete(id);
  }
}

// Returns true if this ID was seen before; otherwise records it and returns false.
export function isDuplicate(id, now = Date.now()) {
  prune(now);
  if (seen.has(id)) return true;
  seen.set(id, now);
  if (seen.size > MAX_IDS) prune(now);
  return false;
}

// For tests only.
export function _resetDedupe() {
  seen.clear();
}

export function _dedupeSize() {
  return seen.size;
}
