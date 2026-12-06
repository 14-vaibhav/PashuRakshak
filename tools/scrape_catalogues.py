#!/usr/bin/env python3
"""Collect veterinary products from Indian company websites into a CSV for build_products.py.

Offline tool for Person A. It reads each company's sitemap, opens every product page
(one request per second), and keeps what the page itself says: brand, composition,
the farm animals named on the page, and the page URL (the row's source). It never
invents anything: a page without a composition is skipped.

  tools/.venv/bin/python tools/scrape_catalogues.py
  tools/.venv/bin/python tools/scrape_catalogues.py --sites vetoquinol zoetis --limit 5

Output: tools/out/catalogue_products.csv (brand, composition, form_text, animals,
manufacturer, url). Then build products.json with:
  tools/.venv/bin/python tools/build_products.py tools/out/catalogue_products.csv --catalogue
"""
from __future__ import annotations

import argparse
import csv
import html
import re
import sys
import time
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / 'tools' / 'out' / 'catalogue_products.csv'
COLUMNS = ['brand', 'composition', 'form_text', 'animals', 'manufacturer', 'url']
USER_AGENT = 'Mozilla/5.0 (compatible; product-list-builder)'

# The six animals the app knows (shared/constants.js ANIMALS), and the words that name them.
ANIMAL_WORDS = {
    'cattle': r'cattle|cows?|calf|calves|bovines?|heifers?|bulls?|dairy animals?',
    'buffalo': r'buffalo(?:e?s)?',
    'goat': r'goats?|caprine',
    'sheep': r'sheep|ovine|lambs?',
    'pig': r'pigs?|swine|piglets?|porcine|sows?',
    'poultry': r'poultry|chickens?|broilers?|layers?|chicks?|hens?|birds?|ducks?|turkeys?|breeders?',
}
RUMINANT = r'ruminants?'  # = cattle, buffalo, sheep, goat
ANIMALS = list(ANIMAL_WORDS)

# Where the product text ends on these sites.
END_MARKERS = r'^(share this page|select a region|related (information|products)|you may also like|contact us|storage\b|disclaimer)'
SECTION_START = r'^(composition|ingredients?|each .{0,40}contains?)\b'

SITES = {
    'vetoquinol': {
        'manufacturer': 'Vetoquinol India Animal Health',
        'sitemaps': ['https://www.vetoquinol.in/sitemap.xml'],
        'keep': r'^https://www\.vetoquinol\.in/products/[^/]+$',
    },
    'zoetis': {
        'manufacturer': 'Zoetis India',
        'sitemaps': ['https://www.zoetis.in/sitemap.xml'],
        'keep': r'^https://www\.zoetis\.in/products/(?!companion-animals)[^?]+/[^/]+\.aspx$',
    },
    'neospark': {
        'manufacturer': 'Neospark Drugs and Chemicals',
        'sitemaps': ['https://www.neospark.com/sitemap.xml'],
        'keep': r'^https://(www\.)?neospark\.com/products/[^/]+/[^/]+$',
    },
    'intas': {
        'manufacturer': 'Intas Animal Health',
        'sitemaps': ['https://www.intasanimalhealth.com/wp-sitemap-posts-product-1.xml'],
        'keep': r'^https://www\.intasanimalhealth\.com/product/[^/]+/$',
    },
    'msd': {
        'manufacturer': 'MSD Animal Health India',
        'sitemaps': ['https://www.msd-animal-health.co.in/products-sitemap.xml'],
        'keep': r'^https://www\.msd-animal-health\.co\.in/products/[^/]+/$',
    },
}


def fetch(url: str, timeout: int = 25) -> str:
    req = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode('utf-8', errors='ignore')


def sitemap_urls(xml: str) -> list[str]:
    return [html.unescape(u.strip()) for u in re.findall(r'<loc>\s*([^<]+?)\s*</loc>', xml)]


def page_lines(page: str) -> list[str]:
    """HTML -> clean text lines (scripts, menus, headers and footers removed)."""
    s = re.sub(r'(?is)<(script|style|noscript|svg|nav|header|footer|select)[^>]*>.*?</\1>', ' ', page)
    s = re.sub(r'(?i)<br\s*/?>|</(p|div|li|h[1-6]|tr|td|th|span)>', '\n', s)
    s = html.unescape(re.sub(r'<[^>]+>', ' ', s))
    lines = [re.sub(r'\s+', ' ', x).strip(' :') for x in s.replace('\xa0', ' ').split('\n')]
    return [x for x in lines if x]


def brand_from(page: str, manufacturer: str) -> str:
    """Last <title> (Neospark has two), minus the site name, ® / ™ and a trailing pack size."""
    titles = re.findall(r'(?is)<title[^>]*>(.*?)</title>', page)
    title = html.unescape(titles[-1]).strip() if titles else ''
    title = re.split(r'\s+[|–:-]\s+', title)[0]  # "FENTAS : IAH", "ANALGON | Vetoquinol"
    title = re.sub(r'[®™©]', '', title)
    title = re.sub(r'\s+\d+(\.\d+)?\s*(ml|gm?|kg|l|ltr|litre|tabs?|bolus(es)?)\b.*$', '', title, flags=re.I)
    title = re.sub(r'\s+', ' ', title).strip()
    if not title or title.lower() in ('neospark', 'vetoquinol', 'zoetis', 'msd animal health india'):
        return ''
    return title


def product_block(lines: list[str]) -> tuple[list[str], list[str]]:
    """Returns (composition lines, whole product text lines) or ([], []) if no composition."""
    start = next((i for i, l in enumerate(lines) if re.match(SECTION_START, l, re.I)), None)
    if start is None:
        return [], []
    end = next((i for i in range(start + 1, len(lines)) if re.match(END_MARKERS, lines[i], re.I)), len(lines))
    comp = []
    for l in lines[start:end]:
        if comp and re.match(r'^(indications?|dosage|dose|direction|administration|presentation|packing|packaging|'
                             r'pack size|benefits|features|description|usage|use|withdrawal|caution|note)\b', l, re.I):
            break
        comp.append(l)
    body = lines[max(0, start - 15):end]
    return comp, body


def animals_in(text: str) -> list[str]:
    low = text.lower()
    found = {a for a, words in ANIMAL_WORDS.items() if re.search(rf'(?<![a-z])(?:{words})(?![a-z])', low)}
    if re.search(rf'(?<![a-z]){RUMINANT}(?![a-z])', low):
        found |= {'cattle', 'buffalo', 'sheep', 'goat'}
    return [a for a in ANIMALS if a in found]


def vetoquinol_tags(page: str) -> str:
    m = re.search(r'(?is)class="list-tag">(.*?)</div>', page)
    return ' '.join(re.findall(r'<span>([^<]+)</span>', m.group(1))) if m else ''


def parse_product(page: str, url: str, site: str) -> dict | None:
    cfg = SITES[site]
    brand = brand_from(page, cfg['manufacturer'])
    comp, body = product_block(page_lines(page))
    if not brand or not comp:
        return None
    extra = vetoquinol_tags(page) if site == 'vetoquinol' else ''
    body_text = ' \n'.join(body)
    animals = animals_in(body_text + ' ' + extra)
    form_text = ' '.join([brand] + [l for l in body if re.search(r'bolus|inj|tablet|powder|liquid|suspension|solution|'
                                                                   r'spray|ointment|gel|cream|drops|premix|vial|sachet', l, re.I)][:6])
    return {'brand': brand, 'composition': ' \n'.join(comp), 'form_text': form_text[:400],
            'animals': ';'.join(animals), 'manufacturer': cfg['manufacturer'], 'url': url}


def collect(site: str, delay: float, limit: int | None, log=print) -> list[dict]:
    cfg = SITES[site]
    urls: list[str] = []
    for sm in cfg['sitemaps']:
        urls += [u for u in sitemap_urls(fetch(sm)) if re.match(cfg['keep'], u)]
    urls = list(dict.fromkeys(urls))[:limit]
    log(f'{site}: {len(urls)} product pages')
    rows = []
    for i, url in enumerate(urls, 1):
        try:
            row = parse_product(fetch(url), url, site)
        except Exception as e:  # one broken page must not stop the run
            log(f'  ! {url}: {e}')
            row = None
        if row:
            rows.append(row)
        if i % 25 == 0:
            log(f'  {site}: {i}/{len(urls)} pages read, {len(rows)} with a composition')
        time.sleep(delay)
    log(f'{site}: {len(rows)} pages with a composition')
    return rows


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--sites', nargs='+', default=list(SITES), choices=list(SITES))
    ap.add_argument('--out', type=Path, default=OUT)
    ap.add_argument('--delay', type=float, default=1.0, help='seconds between requests (be polite)')
    ap.add_argument('--limit', type=int, help='at most this many pages per site (for a quick test)')
    a = ap.parse_args(argv)

    rows = []
    for site in a.sites:
        rows += collect(site, a.delay, a.limit, log=lambda m: print(m, flush=True))
    a.out.parent.mkdir(parents=True, exist_ok=True)
    with a.out.open('w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(rows)
    print(f'{len(rows)} products -> {a.out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
