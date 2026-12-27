#!/usr/bin/env python3
"""Validate the Web seed, including its links to the rest of the catalogue."""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from web_catalog import validate_web


def load(name):
    return json.loads((ROOT / 'data' / name).read_text(encoding='utf-8'))


def main():
    web = load('web-seed.json')
    # The built catalogue names the categories the site really has; the
    # web records are left out so a new one cannot vouch for itself.
    built = [a for a in load('apps.json') if a.get('platform') != 'web']
    others = {a['package'] for a in built}
    for name in ('apps-seed.json', 'windows-seed.json', 'macos-seed.json',
                 'ios-seed.json'):
        others |= {r['package'] for r in load(name)}
    places = {(a['category'], a['subcategory']) for a in built}
    validate_web(web, others, places)
    print(f'Validated {len(web)} web seed records')


if __name__ == '__main__':
    main()
