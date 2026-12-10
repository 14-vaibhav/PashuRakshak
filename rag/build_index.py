"""Checks the first-aid library and builds its search index (the RAG index).

Run from the code folder:
  rag/.venv/bin/python -I rag/build_index.py           check only: safety rules + every quote (free)
  rag/.venv/bin/python -I rag/build_index.py --embed   also make the embeddings (one paid Gemini call)

Checks, for every entry of data/firstaid.json:
  - fields present; 3-4 steps; short enough for WhatsApp;
  - no medicine / salt names (data/salts.json), no doses, no risky methods (drench, kerosene, ...);
  - every source quote appears WORD FOR WORD in the downloaded source (rag/sources/<id>.txt,
    on the given PDF page). Run rag/fetch_sources.py first.
With --embed it writes data/firstaid.index.json: one vector per entry, the model, and libraryHash.
The Node bot refuses an index whose libraryHash does not match the library (it then uses only
the tree and the GENERAL entry), so after any change to the library run --embed again.
"""
import hashlib
import json
import os
import re
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIBRARY = ROOT / "data" / "firstaid.json"
INDEX = ROOT / "data" / "firstaid.index.json"
SOURCES = ROOT / "rag" / "sources"
EMBED_MODEL = "gemini-embedding-2"
DIMS = 768
API = "https://generativelanguage.googleapis.com/v1beta"

SIGNS = {"NOT_EATING", "FEVER", "LOOSE_DUNG", "SWELLING", "BREATHING", "SKIN", "UDDER", "LAMENESS",
         "BLEEDING", "OTHER", "BLOAT", "CALVING", "POISONING", "FITS", "COLLAPSE"}
ANIMALS = {"cattle", "buffalo", "goat", "sheep", "pig", "poultry"}
AGES = {"ANY", "YOUNG", "ADULT", "PREGNANT"}
LEVELS = {"GREEN", "AMBER", "RED"}
MAX_STEP = 110
# Methods the sources mention that a farmer must not do without a vet.
RISKY = ["drench", "kerosene", "paraffin", "turpentine", "tourniquet", "trocar", "stomach tube", "antibiotic",
         "sulpha", "iodine", "antiseptic", "ointment", "vinegar", "charcoal", "enema", "inject it", "give an injection"]
DOSE = re.compile(r"\b\d+(\.\d+)?\s*(mg|ml|g|gm|kg|litre|liter|l|tablet|tablets|bolus|teaspoons?|spoons?)\b", re.I)


def norm(s: str) -> str:
    """Whitespace-insensitive, case-insensitive text; joins words split by a line-end hyphen in PDFs."""
    s = s.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    s = re.sub(r"(\w)-\s*\n\s*(\w)", r"\1\2", s)
    return re.sub(r"\s+", " ", s).strip().lower()


def search_text(e: dict) -> str:
    """The text that is embedded, and hashed. Same function in server/src/a/firstaid/library.js."""
    return "\n".join([e["id"], e["title"]["en"], *e["steps"]["en"], ", ".join(e.get("keywords", []))])


def library_hash(entries) -> str:
    return hashlib.sha256("\n\n".join(search_text(e) for e in entries).encode("utf-8")).hexdigest()


def source_text(src_id: str, at: str, cache: dict) -> str:
    if src_id not in cache:
        f = SOURCES / f"{src_id}.txt"
        cache[src_id] = f.read_text(encoding="utf-8") if f.exists() else None
    text = cache[src_id]
    if text is None:
        return None
    m = re.match(r"PDF page (\d+)$", at)
    if m:  # only that page of the PDF
        parts = re.split(r"=== page (\d+) ===\n", text)
        pages = {int(parts[i]): parts[i + 1] for i in range(1, len(parts), 2)}
        return pages.get(int(m.group(1)), "")
    return text


def check(lib: dict, sources: dict, salts: list) -> list:
    errors = []
    names = sorted({n.lower() for s in salts for n in [s.get("name"), *(s.get("aliases") or [])] if n and len(n) > 3})
    ids, cache = set(), {}
    for e in lib["entries"]:
        where = e.get("id", "?")
        for f in ("id", "signs", "animals", "age", "levels", "title", "steps", "sources"):
            if f not in e:
                errors.append(f"{where}: missing {f}")
        if errors and errors[-1].startswith(where):
            continue
        if e["id"] in ids:
            errors.append(f"{where}: duplicate id")
        ids.add(e["id"])
        if not set(e["signs"]) <= SIGNS:
            errors.append(f"{where}: unknown sign {set(e['signs']) - SIGNS}")
        if e["animals"] != "*" and not set(e["animals"]) <= ANIMALS:
            errors.append(f"{where}: unknown animal {set(e['animals']) - ANIMALS}")
        if e["age"] not in AGES or not set(e["levels"]) <= LEVELS:
            errors.append(f"{where}: bad age or level")
        steps = e["steps"]["en"]
        if not 3 <= len(steps) <= 4:
            errors.append(f"{where}: {len(steps)} steps (need 3-4)")
        for line in [e["title"]["en"], *steps]:
            low = line.lower()
            if len(line) > MAX_STEP:
                errors.append(f"{where}: too long ({len(line)}): {line}")
            if DOSE.search(line):
                errors.append(f"{where}: looks like a dose: {line}")
            for w in RISKY:
                if w in low:
                    errors.append(f"{where}: risky method '{w}': {line}")
            for n in names:
                if re.search(rf"\b{re.escape(n)}\b", low):
                    errors.append(f"{where}: medicine name '{n}': {line}")
        if not e["sources"]:
            errors.append(f"{where}: no source")
        for s in e["sources"]:
            if s["id"] not in sources:
                errors.append(f"{where}: unknown source {s['id']}")
                continue
            text = source_text(s["id"], s["at"], cache)
            if text is None:
                errors.append(f"{where}: rag/sources/{s['id']}.txt missing: run rag/fetch_sources.py")
            elif norm(s["quote"]) not in norm(text):
                errors.append(f"{where}: quote not found in {s['id']} ({s['at']}): {s['quote'][:80]}")
    if "GENERAL" not in ids:
        errors.append("the GENERAL entry (used when nothing matches) is missing")
    return errors


def api_key() -> str:
    key = os.environ.get("VISION_API_KEY", "")
    env = ROOT / "server" / ".env"
    if not key and env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.startswith("VISION_API_KEY="):
                key = line.split("=", 1)[1].strip().strip('"').strip("'")
    if not key:
        sys.exit("VISION_API_KEY is not set (server/.env)")
    return key


def embed_documents(entries) -> list:
    """One batchEmbedContents call. Document format from the gemini-embedding-2 docs."""
    reqs = [{
        "model": f"models/{EMBED_MODEL}",
        "content": {"parts": [{"text": f"title: {e['title']['en']} | text: {' '.join(e['steps']['en'])} Also said as: {', '.join(e.get('keywords', []))}"}]},
        "outputDimensionality": DIMS,
    } for e in entries]
    req = urllib.request.Request(
        f"{API}/models/{EMBED_MODEL}:batchEmbedContents",
        data=json.dumps({"requests": reqs}).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key()},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        out = json.loads(r.read())
    vectors = [x["values"] for x in out["embeddings"]]
    if len(vectors) != len(entries) or any(len(v) != DIMS for v in vectors):
        sys.exit("unexpected embedding response")
    return vectors


def main():
    lib = json.loads(LIBRARY.read_text(encoding="utf-8"))
    sources = {s["id"]: s for s in json.loads((ROOT / "rag" / "sources.json").read_text(encoding="utf-8"))}
    salts = json.loads((ROOT / "data" / "salts.json").read_text(encoding="utf-8"))
    errors = check(lib, sources, salts)
    entries = lib["entries"]
    quotes = sum(len(e["sources"]) for e in entries)
    if errors:
        print(f"{len(errors)} problem(s):")
        for x in errors:
            print("  -", x)
        sys.exit(1)
    print(f"OK: {len(entries)} entries, {quotes} quotes found word for word in {len(sources)} sources, no medicine names or doses.")
    h = library_hash(entries)
    if "--embed" not in sys.argv:
        current = json.loads(INDEX.read_text())["libraryHash"] if INDEX.exists() else None
        print("Index is up to date." if current == h else "Index is missing or out of date: run again with --embed (one paid Gemini call).")
        return
    vectors = embed_documents(entries)
    index = {
        "_about": "Built by rag/build_index.py from data/firstaid.json. Do not edit by hand.",
        "model": EMBED_MODEL,
        "dims": DIMS,
        "libraryHash": h,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "entries": {e["id"]: [round(x, 6) for x in v] for e, v in zip(entries, vectors)},
    }
    INDEX.write_text(json.dumps(index, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {INDEX.relative_to(ROOT)}: {len(vectors)} vectors of {DIMS} numbers.")


if __name__ == "__main__":
    main()
