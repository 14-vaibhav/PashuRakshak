#!/usr/bin/env python3
"""Chart of the photo exam results, for the deck.

  cd server && npm run eval -- --json ../tools/out/eval.json
  tools/.venv/bin/python tools/exam_chart.py tools/out/eval.json
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use('Agg')  # write files only, never open a window
import matplotlib.pyplot as plt  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
CONDITIONS = ['clean', 'blurred', 'cut', 'low_light']
SERIES = [('read', 'Read correctly', '#2e7d32'), ('refused', 'Refused (safe)', '#9e9e9e'), ('wrong', 'Confidently wrong', '#c62828')]


def chart(summary: dict, out: Path) -> Path:
    by = summary['byCondition']
    conds = [c for c in CONDITIONS if by.get(c, {}).get('total')]
    if not conds:
        raise SystemExit('No evaluated photos in this file')
    fig, ax = plt.subplots(figsize=(8, 0.9 * len(conds) + 1.6))
    left = [0] * len(conds)
    for key, label, colour in SERIES:
        values = [by[c][key] for c in conds]
        ax.barh(conds, values, left=left, color=colour, label=label)
        for i, v in enumerate(values):
            if v:
                ax.text(left[i] + v / 2, i, str(v), va='center', ha='center', color='white', fontsize=10)
        left = [l + v for l, v in zip(left, values)]
    ax.invert_yaxis()
    ax.set_xlabel('photos')
    ax.set_title(f'Photo exam: {summary["read"]} read, {summary["refused"]} refused, {summary["wrong"]} confidently wrong')
    ax.legend(loc='lower right', frameon=False)
    for side in ('top', 'right'):
        ax.spines[side].set_visible(False)
    fig.tight_layout()
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, dpi=200)
    plt.close(fig)
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('json_file', type=Path)
    ap.add_argument('--out', type=Path, default=REPO / 'tools' / 'out' / 'exam_chart.png')
    a = ap.parse_args(argv)
    data = json.loads(a.json_file.read_text(encoding='utf-8'))
    print(f'Saved {chart(data["summary"], a.out)}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
