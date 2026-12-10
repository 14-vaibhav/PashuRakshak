"""Downloads the trusted first-aid sources listed in rag/sources.json and extracts their text.

Run from the code folder:  rag/.venv/bin/python -I rag/fetch_sources.py
Writes rag/sources/<id>.pdf|.html (the download) and rag/sources/<id>.txt (plain text, one
"=== page N ===" line before each PDF page). build_index.py checks every first-aid quote against
these .txt files. Downloads are data only: nothing in them is run.
"""
import json
import re
import sys
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

RAG = Path(__file__).resolve().parent
OUT = RAG / "sources"
UA = "Mozilla/5.0 (research tool; livestock first-aid library)"


class _Text(HTMLParser):
    SKIP = {"script", "style", "noscript", "head"}

    def __init__(self):
        super().__init__()
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.skip += 1
        elif tag in {"p", "br", "li", "tr", "h1", "h2", "h3", "h4", "div"}:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip:
            self.skip -= 1

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def html_text(raw: bytes) -> str:
    p = _Text()
    p.feed(raw.decode("utf-8", errors="replace"))
    text = "".join(p.parts)
    return re.sub(r"\n\s*\n+", "\n\n", re.sub(r"[ \t]+", " ", text)).strip()


def pdf_text(path: Path) -> str:
    from pypdf import PdfReader

    reader = PdfReader(str(path))
    pages = []
    for i, page in enumerate(reader.pages, start=1):
        pages.append(f"=== page {i} ===\n{page.extract_text() or ''}")
    return "\n".join(pages)


def main(only=None):
    OUT.mkdir(exist_ok=True)
    sources = json.loads((RAG / "sources.json").read_text(encoding="utf-8"))
    for s in sources:
        if only and s["id"] not in only:
            continue
        raw_path = OUT / f"{s['id']}.{s['kind']}"
        try:
            req = urllib.request.Request(s.get("download_url") or s["url"], headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as r:
                raw_path.write_bytes(r.read())
            text = pdf_text(raw_path) if s["kind"] == "pdf" else html_text(raw_path.read_bytes())
            (OUT / f"{s['id']}.txt").write_text(text, encoding="utf-8")
            print(f"OK   {s['id']}: {raw_path.stat().st_size // 1024} KB, {len(text):,} characters of text")
        except Exception as e:  # one failed source never stops the others
            print(f"FAIL {s['id']}: {e}")


if __name__ == "__main__":
    main(set(sys.argv[1:]) or None)
