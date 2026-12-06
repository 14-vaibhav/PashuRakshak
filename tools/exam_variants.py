#!/usr/bin/env python3
"""Make the hard versions of exam photos (PRD section 18): blurred, cut and low-light.

Offline tool for Person A. For every clean photo IMG.jpg in the folder it writes
IMG_blurred.jpg, IMG_cut.jpg and IMG_low_light.jpg next to it, and a DRAFT answer
sheet you must check by eye: a cut photo may have lost its expiry or salt, and the
answer key must describe what is still visible. Copy the checked rows into
data/exam/answers.csv yourself.

  tools/.venv/bin/python tools/exam_variants.py data/exam/photos
"""
from __future__ import annotations

import argparse
import csv
import sys
from pathlib import Path

from PIL import Image, ImageEnhance, ImageFilter, ImageOps

REPO = Path(__file__).resolve().parent.parent
COLUMNS = ['file', 'brand', 'saltIds', 'expiry', 'condition', 'expectedOutcome', 'animal', 'expectedVerdict']
VARIANTS = ('blurred', 'cut', 'low_light')
PHOTO_TYPES = ('.jpg', '.jpeg', '.png', '.webp')
# What we expect the reader to do with each variant. Only used for the "missed reads"
# number in the eval: reading a variant correctly is always fine, guessing never is.
EXPECTED = {'blurred': 'REFUSE', 'cut': 'REFUSE', 'low_light': 'READ'}


def is_variant(path: Path) -> bool:
    return any(path.stem.endswith(f'_{v}') for v in VARIANTS)


def blurred(img: Image.Image) -> Image.Image:
    """Shaky-hand blur, scaled to the photo size."""
    return img.filter(ImageFilter.GaussianBlur(radius=max(2.0, img.width / 120)))


def cut(img: Image.Image, keep: float = 0.6) -> Image.Image:
    """A strip cut through the label: keep only the left part."""
    return img.crop((0, 0, max(1, int(img.width * keep)), img.height))


def low_light(img: Image.Image) -> Image.Image:
    """A dim shed: darker, flatter, with a little sensor noise."""
    dark = ImageEnhance.Contrast(ImageEnhance.Brightness(img).enhance(0.35)).enhance(0.8)
    noise = Image.effect_noise(img.size, 40).convert('RGB')
    return Image.blend(dark, noise, 0.08)


MAKERS = {'blurred': blurred, 'cut': cut, 'low_light': low_light}


def make_variants(photo: Path) -> dict[str, Path]:
    """Writes the three variants next to the photo. Returns {variant: path}."""
    with Image.open(photo) as im:
        img = ImageOps.exif_transpose(im).convert('RGB')  # phone photos may be stored sideways
    out = {}
    for name, make in MAKERS.items():
        target = photo.with_name(f'{photo.stem}_{name}.jpg')
        make(img).save(target, 'JPEG', quality=85)
        out[name] = target
    return out


def read_answers(path: Path) -> dict[str, dict]:
    if not path.exists():
        return {}
    with path.open(newline='', encoding='utf-8-sig') as f:
        return {r['file']: r for r in csv.DictReader(f)}


def draft_rows(photo: Path, variants: dict[str, Path], answers: dict[str, dict]) -> list[dict]:
    """Draft answer rows for the variants, copied from the clean photo's row.
    Without a clean row, expectedOutcome is REVIEW so the eval rejects it until checked."""
    clean = answers.get(photo.name)
    rows = []
    for name, path in variants.items():
        row = {c: '' for c in COLUMNS}
        if clean:
            row.update({c: clean.get(c, '') for c in COLUMNS})
            row['expectedOutcome'] = EXPECTED[name]
        else:
            row['expectedOutcome'] = 'REVIEW'
        row['file'] = path.name
        row['condition'] = name
        rows.append(row)
    return rows


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('folder', type=Path, nargs='?', default=REPO / 'data' / 'exam' / 'photos')
    ap.add_argument('--answers', type=Path, default=REPO / 'data' / 'exam' / 'answers.csv')
    ap.add_argument('--draft', type=Path, default=REPO / 'tools' / 'out' / 'answers_variants_draft.csv')
    a = ap.parse_args(argv)

    if not a.folder.is_dir():
        raise SystemExit(f'Folder not found: {a.folder}')
    photos = sorted(p for p in a.folder.iterdir() if p.suffix.lower() in PHOTO_TYPES and not is_variant(p))
    if not photos:
        raise SystemExit(f'No clean photos in {a.folder}')

    answers = read_answers(a.answers)
    rows = []
    for photo in photos:
        rows += draft_rows(photo, make_variants(photo), answers)
        print(f'{photo.name}: blurred, cut, low_light')

    a.draft.parent.mkdir(parents=True, exist_ok=True)
    with a.draft.open('w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(rows)
    print(f'\n{len(photos)} photos -> {len(rows)} variants. Draft answers: {a.draft}')
    print('Open each variant, fix its row (clear the expiry or salt if it is cut off), then copy the rows into answers.csv.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
