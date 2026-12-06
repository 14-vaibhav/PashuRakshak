#!/usr/bin/env python3
"""Build data/products.json from a CDSCO list or a manufacturer catalogue (PRD section 15).

Offline tool for Person A. The server never runs Python: it only reads the JSON this writes,
and `npm run validate:products` (Node) checks the result independently.

Safety rules kept here:
  * Salts are linked EXACTLY (any case) to names and aliases in B's data/salts.json.
    A row whose salt is not found is LEFT OUT and listed for B. No salt ID is ever invented.
  * Every row records where it came from: "<source>, page P row R" or "<source>, row R".
  * Existing productIds are kept; new rows continue the numbering. IDs are never reused.

Step 1, look at the file's columns:
  tools/.venv/bin/python tools/build_products.py list.pdf --list-columns
Step 2, build (column names as printed by step 1):
  tools/.venv/bin/python tools/build_products.py list.pdf --brand "Brand Name" --salt "Composition"
      --strength "Strength" --form "Dosage Form" --manufacturer "Firm"
      --source "CDSCO approved veterinary list 2025" --source-type CDSCO
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from collections import Counter
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
FORMS = ('tablet', 'bolus', 'injection', 'powder', 'liquid', 'ointment', 'spray', 'other')
SOURCE_TYPES = ('CDSCO', 'CATALOGUE')
PRODUCT_ID = re.compile(r'^PRD-(\d{5})$')
SALT_ID = re.compile(r'^SALT-\d{4}$')

# Checked in this order: the first word found decides the form.
FORM_WORDS = [
    ('bolus', r'bolus(?:es)?'),
    ('injection', r'inj(?:ection|ectable)?s?|vials?|ampoules?|infusion'),
    ('tablet', r'tab(?:let)?s?|capsules?|caps?'),
    ('ointment', r'ointments?|oint|creams?|gels?|paste'),
    ('spray', r'sprays?|aerosol'),
    ('powder', r'powders?|pwd|premix|sachets?|granules?|feed supplement'),
    ('liquid', r'liquids?|suspensions?|susp|solutions?|soln|syrups?|oral|drops?|pour[- ]?on|drench|emulsion|elixir'),
]
# A number with an optional unit: "200", "1 g", "2.5%", "200 mg/ml", "10% w/v".
STRENGTH = re.compile(
    r'(?<![a-z0-9])(\d+(?:\.\d+)?)\s*(mg|mcg|µg|gm|g|ml|iu|%)?(?:\s*/\s*(?:ml|kg|g|l|tab|bolus))?(?:\s*w/[vw])?(?![a-z0-9])',
    re.I,
)
SALT_NOISE = re.compile(r'\b(?:i\.?p|b\.?p|u\.?s\.?p|vet|eq(?:uivalent)?\s*to|w/[vw]|each|contains?|ml|per)\b\.?', re.I)


def squash(text: str) -> str:
    return re.sub(r'\s+', ' ', re.sub(r'[^a-z0-9%]+', ' ', text.lower())).strip()


def clean_cell(value) -> str:
    """Cell value -> one-line text ('' for empty)."""
    if value is None:
        return ''
    return re.sub(r'\s+', ' ', str(value)).strip()


def normalize_form(text: str) -> str:
    """'Inj.' -> 'injection', 'Oral Suspension' -> 'liquid', unknown -> 'other'."""
    low = (text or '').lower()
    for form, pattern in FORM_WORDS:
        if re.search(rf'(?<![a-z])(?:{pattern})(?![a-z])', low):
            return form
    return 'other'


def split_salts(text: str) -> list[str]:
    """'A 250 mg + B, C & D and E' -> ['A 250 mg', 'B', 'C', 'D', 'E']"""
    parts = re.split(r'\+|,|&|;|\band\b|\bwith\b', text or '', flags=re.I)
    return [p.strip() for p in parts if clean_salt(p)]


def clean_salt(text: str) -> str:
    """'Oxytetracycline 200 mg IP' -> 'oxytetracycline'"""
    return squash(SALT_NOISE.sub(' ', STRENGTH.sub(' ', text or '')))


def strengths_in(text: str) -> str:
    """'Amoxycillin 250 mg + Cloxacillin 250 mg' -> '250 mg + 250 mg'"""
    found = [m.group(0).strip() for m in STRENGTH.finditer(text or '') if m.group(2)]
    return ' + '.join(found)


def salt_index(salts: list[dict]) -> dict[str, str]:
    """Cleaned name or alias -> saltId. The first salt wins if two share a name."""
    index: dict[str, str] = {}
    for s in salts:
        sid = s.get('saltId', '')
        if not SALT_ID.match(sid):
            continue
        for name in [s.get('name', '')] + list(s.get('aliases') or []):
            key = clean_salt(spelling(name))
            if key and key not in index:
                index[key] = sid
    return index


def link_salts(salt_text: str, index: dict[str, str]) -> tuple[list[str], list[str]]:
    """Returns (saltIds found, parts not found). Exact match only, never fuzzy."""
    found, missing = [], []
    for part in split_salts(salt_text):
        sid = index.get(clean_salt(spelling(part)))
        if sid:
            if sid not in found:
                found.append(sid)
        else:
            missing.append(clean_salt(part))
    return found, missing


QUANTITY = re.compile(r'\d[\d,]*(?:\.\d+)?\s*(?:%|mg|mcg|µg|gm?|kg|ml|iu|i\.u\.|cfu|ppm|lakh|million|billion)(?![a-z])', re.I)
HEADER_LINE = re.compile(r'^\s*(composition|ingredients?)\s*:?\s*$|\b(contains?|provides?)\s*:?\s*$', re.I)
EXCIPIENT = re.compile(r'\b(preservatives?|vehicle|excipients?|base|q\.?\s*s\.?p?\.?|water for injections?|solvents?|'
                       r'flavou?rs?|colou?r(ant|s)?|carriers?|stabili[sz]ers?|buffers?|antioxidants?|benzyl alcohol|'
                       r'diluents?|filler|binder|in an oily)\b', re.I)


DOSAGE_LINE = re.compile(r'/\s*kg\b|\bkg\s*(b\.?\s*w|body)|\bper (litre|liter|animal|bird)\b|\borally\b|'
                         r'\bdrinking water\b|\bas recommended\b|\b(chicks|layers|broilers)\b|\b\d+\s*:\s*\d+\b', re.I)


def spelling(text: str) -> str:
    """Indian/British spellings -> the ones in salts.json ('sulphamethoxazole' -> 'sulfamethoxazole')."""
    text = re.sub(r'ceph', 'cef', re.sub(r'sulph', 'sulf', text.lower()))  # British spellings
    return re.sub(r'\bvit\b\.?\s*', 'vitamin ', text)  # "Vit. A" -> "vitamin a"


def ingredient_lines(composition: str) -> list[str]:
    """Composition text -> one line per active ingredient (headers and excipients dropped).
    A line holding only a quantity is joined to the ingredient name above it."""
    merged: list[str] = []
    # one ingredient per line: also split "A 10 mg, B 20 mg" (but not "100,000 IU")
    for raw in re.split(r'\n|;|,\s*(?=[A-Za-z])|(?<=[a-z])(?=[A-Z][a-z]{2,}\b)', composition or ''):
        line = raw.strip(' .:-–…')
        if not line:
            continue
        if merged and QUANTITY.fullmatch(line.replace(' ', '')) or (merged and re.fullmatch(r'[\d.,\s]+(%|\w{1,4})?', line)):
            merged[-1] += ' ' + line
        else:
            merged.append(line)
    lines = []
    for l in merged:
        if DOSAGE_LINE.search(l):  # the composition ended; the page went on to the dose
            break
        if not HEADER_LINE.search(l) and not EXCIPIENT.search(l):
            lines.append(l)
    return lines


def scan_salts(composition: str, index: dict[str, str]) -> tuple[list[str], list[str], str]:
    """Free-text composition -> (saltIds, unknown ingredients, strength).
    Every line that has a quantity must contain a known salt, or the line is 'unknown'.
    Matching is exact on whole words (longest name first), never fuzzy."""
    keys = sorted(index, key=len, reverse=True)
    found: list[str] = []
    unknown: list[str] = []
    strengths: list[str] = []
    for line in ingredient_lines(composition):
        text = ' ' + squash(spelling(SALT_NOISE.sub(' ', line))) + ' '
        hits = []
        for k in keys:
            if f' {k} ' in text:
                hits.append(index[k])
                text = text.replace(f' {k} ', ' # ')
        qty = QUANTITY.search(line)
        # Safety net: more quantities than recognised salts means an ingredient we do not know
        # sits on the same line ("Calcium 3500 mg Vitamin D3 16000 IU"). Never half-link a product.
        after_header = re.sub(r'(?i)^.*\b(contains?|provides?)\b', '', line)
        if hits and not qty:  # a salt with no stated amount: a vague list, not a composition
            unknown.append((clean_salt(line) or line.lower()) + ' (no amount stated)')
            continue
        if hits and len(QUANTITY.findall(after_header)) > len(hits):
            unknown.append(clean_salt(line) or line.lower())
            continue
        if hits:
            for sid in hits:
                if sid not in found:
                    found.append(sid)
            if qty:
                strengths.append(re.sub(r'\s+', ' ', qty.group(0)))
        elif qty:
            unknown.append(clean_salt(QUANTITY.split(line)[0]) or line.lower())
    strength = ' + '.join(dict.fromkeys(strengths))
    return found, unknown, strength


GROUP_START = re.compile(r'^\s*each\b.*\b(contains?|provides?)\b', re.I)


def scan_variants(composition: str, index: dict[str, str]) -> list[tuple[list[str], list[str], str]]:
    """Like scan_salts, but a page that lists several pack sizes of the same salts
    ("Each 1.5 g bolus contains 1.5 g Albendazole / Each 3 g bolus contains 3 g Albendazole")
    gives one result per pack size. Anything less clear-cut stays one product."""
    whole = scan_salts(composition, index)
    groups: list[list[str]] = []
    for line in re.split(r'\n', composition or ''):
        if GROUP_START.match(line):
            groups.append([line])
        elif groups:
            groups[-1].append(line)
    if len(groups) < 2:
        return [whole]
    parts = [scan_salts('\n'.join(g), index) for g in groups]
    same_salts = all(sorted(p[0]) == sorted(parts[0][0]) and p[0] and not p[1] for p in parts)
    strengths = [p[2] for p in parts]
    if same_salts and all(strengths) and len(set(strengths)) == len(strengths):
        return parts
    return [whole]


def product_key(brand: str, strength: str, manufacturer: str) -> str:
    """Two rows with the same key are the same product."""
    return '|'.join(squash(x or '') for x in (brand, strength, manufacturer))


# ---- reading the input file ----

def read_rows(path: Path, sheet: str | None = None, header_row: int | None = None) -> tuple[list[str], list[dict]]:
    """Returns (column names, rows). Each row is {column: text, '_where': 'page 2 row 5' | 'row 5'}."""
    suffix = path.suffix.lower()
    if suffix == '.csv':
        with path.open(newline='', encoding='utf-8-sig') as f:
            table = [list(r) for r in csv.reader(f)]
        return _rows_from_table(table, header_row, lambda i: f'row {i}')
    if suffix in ('.xlsx', '.xlsm'):
        from openpyxl import load_workbook
        wb = load_workbook(path, read_only=True, data_only=True)
        ws = wb[sheet] if sheet else wb.worksheets[0]
        table = [list(r) for r in ws.iter_rows(values_only=True)]
        return _rows_from_table(table, header_row, lambda i: f'row {i}')
    if suffix == '.pdf':
        return _read_pdf(path)
    raise SystemExit(f'Unsupported file type {suffix}: use .pdf, .xlsx or .csv')


def keep_lines(value) -> str:
    """Like clean_cell, but keeps line breaks (a composition is one ingredient per line)."""
    if value is None:
        return ''
    return '\n'.join(l for l in (re.sub(r'\s+', ' ', x).strip() for x in str(value).splitlines()) if l)


def _rows_from_table(table, header_row, where):
    table = [[keep_lines(c) for c in r] for r in table]
    if header_row is None:  # first row with at least two filled cells
        header_row = next((i + 1 for i, r in enumerate(table) if sum(1 for c in r if c) >= 2), 1)
    header = table[header_row - 1] if table else []
    rows = []
    for i, r in enumerate(table[header_row:], start=header_row + 1):
        if not any(r) or r == header:
            continue
        rec = {header[j] or f'column {j + 1}': (r[j] if j < len(r) else '') for j in range(len(header))}
        rec['_where'] = where(i)
        rows.append(rec)
    return [h or f'column {j + 1}' for j, h in enumerate(header)], rows


def _read_pdf(path: Path):
    import pdfplumber
    header: list[str] | None = None
    rows = []
    with pdfplumber.open(path) as pdf:
        for page_no, page in enumerate(pdf.pages, start=1):
            for table in page.extract_tables():
                table = [[clean_cell(c) for c in r] for r in table]
                for row_no, r in enumerate(table, start=1):
                    if not any(r):
                        continue
                    if header is None:
                        header = [h or f'column {j + 1}' for j, h in enumerate(r)]
                        continue
                    if r == header:  # header repeated on a new page
                        continue
                    rec = {header[j]: (r[j] if j < len(r) else '') for j in range(len(header))}
                    rec['_where'] = f'page {page_no} row {row_no}'
                    rows.append(rec)
    if header is None:
        raise SystemExit(f'No tables found in {path.name}. If it is a scanned PDF, it needs OCR first.')
    return header, rows


def pick_column(columns: list[str], wanted: str | None, what: str) -> str | None:
    if not wanted:
        return None
    by_key = {squash(c): c for c in columns}
    col = by_key.get(squash(wanted))
    if not col:
        raise SystemExit(f'Column for {what} not found: "{wanted}". Columns are: {", ".join(columns)}')
    return col


# ---- building ----

def build(rows: list[dict], cols: dict, salts: list[dict], existing: list[dict], source: str, source_type: str,
          salt_mode: str = 'split'):
    """Returns (products, report). products = existing rows + new rows, IDs kept and continued."""
    if source_type not in SOURCE_TYPES:
        raise SystemExit(f'--source-type must be one of {", ".join(SOURCE_TYPES)}')
    if not source.strip():
        raise SystemExit('--source must say where the list came from')

    index = salt_index(salts)
    known = {product_key(p.get('brand', ''), p.get('strength', ''), p.get('manufacturer', '')) for p in existing}
    numbers = [int(m.group(1)) for p in existing if (m := PRODUCT_ID.match(p.get('productId', '')))]
    next_no = max(numbers, default=0) + 1

    products = list(existing)
    report = {'rows_read': len(rows), 'added': 0, 'already_there': 0, 'no_brand': 0, 'no_salt': 0,
              'no_animal': 0, 'unknown_salt_rows': 0, 'unknown_salts': Counter(), 'unknown_examples': {},
              'animals': Counter()}

    for r in rows:
        get = lambda key: clean_cell(r.get(cols[key])) if cols.get(key) else ''
        brand, salt_text = get('brand'), get('salt')
        if not brand:
            report['no_brand'] += 1
            continue
        if not salt_text:
            report['no_salt'] += 1
            continue
        animals = [x for x in get('animals').split(';') if x] if cols.get('animals') else None
        if animals is not None and not animals:  # catalogue page names no farm animal (pets, fish)
            report['no_animal'] += 1
            continue
        if salt_mode == 'scan':  # free-text composition: keep its line breaks
            variants = scan_variants(str(r.get(cols['salt']) or ''), index)
        else:
            variants = [(*link_salts(salt_text, index), '')]
        salt_ids, missing, _ = variants[0]
        if missing or not salt_ids:
            report['unknown_salt_rows'] += 1
            for m in missing:
                report['unknown_salts'][m] += 1
                report['unknown_examples'].setdefault(m, f'{brand} ({r["_where"]})')
            continue

        for salt_ids, _missing, scanned_strength in variants:
            strength = get('strength') or scanned_strength or strengths_in(salt_text)
            manufacturer = get('manufacturer')
            key = product_key(brand, strength, manufacturer)
            if key in known:
                report['already_there'] += 1
                continue
            known.add(key)
            products.append({
                'productId': f'PRD-{next_no:05d}',
                'brand': brand,
                'manufacturer': manufacturer,
                'form': normalize_form(get('form') or brand + ' ' + salt_text),
                'strength': strength,
                'saltIds': salt_ids,
                'source': f'{source}, {get("url")}' if cols.get('url') else f'{source}, {r["_where"]}',
                'sourceType': source_type,
            })
            next_no += 1
            report['added'] += 1
            for x in animals or []:
                report['animals'][x] += 1
    return products, report


def write_unknown_salts(report: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(['salt as printed (cleaned)', 'rows', 'example product'])
        for salt, n in report['unknown_salts'].most_common():
            w.writerow([salt, n, report['unknown_examples'][salt]])


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('input', type=Path, help='CDSCO list or catalogue: .pdf, .xlsx or .csv')
    ap.add_argument('--list-columns', action='store_true', help='only print the columns and 3 sample rows')
    ap.add_argument('--brand'), ap.add_argument('--salt'), ap.add_argument('--strength')
    ap.add_argument('--form'), ap.add_argument('--manufacturer')
    ap.add_argument('--source', default='', help='e.g. "CDSCO approved veterinary list 2025"')
    ap.add_argument('--source-type', default='', help='CDSCO or CATALOGUE')
    ap.add_argument('--sheet', help='Excel sheet name (default: first)')
    ap.add_argument('--header-row', type=int, help='row number of the column names (default: first filled row)')
    ap.add_argument('--salts', type=Path, default=REPO / 'data' / 'salts.json')
    ap.add_argument('--out', type=Path, default=REPO / 'data' / 'products.json')
    ap.add_argument('--unknown-out', type=Path, default=REPO / 'tools' / 'out' / 'unknown_salts.csv')
    ap.add_argument('--dry-run', action='store_true', help='report only, do not write products.json')
    ap.add_argument('--catalogue', action='store_true',
                    help='input is tools/out/catalogue_products.csv from scrape_catalogues.py')
    a = ap.parse_args(argv)

    columns, rows = read_rows(a.input, a.sheet, a.header_row)
    if a.list_columns:
        print(f'{len(rows)} rows. Columns:')
        for c in columns:
            print(f'  - {c}')
        for r in rows[:3]:
            print({k: v for k, v in r.items()})
        return 0
    salts = json.loads(a.salts.read_text(encoding='utf-8'))
    existing = json.loads(a.out.read_text(encoding='utf-8')) if a.out.exists() else []
    if a.catalogue:
        cols = {'brand': 'brand', 'salt': 'composition', 'form': 'form_text', 'manufacturer': 'manufacturer',
                'animals': 'animals', 'url': 'url'}
        for c in cols.values():
            pick_column(columns, c, c)
        products, report = build(rows, cols, salts, existing, a.source or 'Company product page',
                                 a.source_type or 'CATALOGUE', salt_mode='scan')
    else:
        if not a.brand or not a.salt:
            raise SystemExit('Give --brand and --salt column names (run with --list-columns to see them)')
        cols = {k: pick_column(columns, getattr(a, k), k) for k in ('brand', 'salt', 'strength', 'form', 'manufacturer')}
        products, report = build(rows, cols, salts, existing, a.source, a.source_type)

    print(f'Rows read:                {report["rows_read"]}')
    print(f'Added:                    {report["added"]}')
    print(f'Already in products.json: {report["already_there"]}')
    print(f'Skipped, no brand / salt: {report["no_brand"]} / {report["no_salt"]}')
    print(f'Skipped, unknown salt:    {report["unknown_salt_rows"]} rows, {len(report["unknown_salts"])} different salts')
    if a.catalogue:
        print(f'Skipped, no farm animal:  {report["no_animal"]}')
        print('New products per animal:  ' + ', '.join(f'{k} {report["animals"][k]}' for k in
                                                     ('cattle', 'buffalo', 'goat', 'sheep', 'pig', 'poultry')))
    print(f'Total products now:       {len(products)}')
    if report['unknown_salts']:
        write_unknown_salts(report, a.unknown_out)
        print(f'Unknown salts listed in {a.unknown_out} (ask B to add them to salts.json, then run again)')
    if a.dry_run:
        print('Dry run: products.json not written')
        return 0
    a.out.write_text(json.dumps(products, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(f'Wrote {a.out}. Now check it: cd server && npm run validate:products')
    return 0


if __name__ == '__main__':
    sys.exit(main())
