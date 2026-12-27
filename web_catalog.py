"""Validation for the Web seed catalogue (data/web-seed.json, issue #103).

Mirrors apple_catalog.py: the seed is the reviewed source of truth,
generate.py assembles it into the site, and nothing ships unless these
checks pass.
"""
import re

from apple_catalog import INCLUDED, _base_errors, valid_url

# A description never counts what an app holds: digits followed, within
# two words, by a plural noun. Years and ages are fine.
_COUNT = re.compile(
    r'(?<![\w.-])(\d[\d,]*)\+?\s+(?:[A-Za-z-]+\s+){0,2}?'
    r'([A-Za-z]{2,}[^s\W\d]s|people|children)\b')
_NOT_A_NOUN = {'is', 'was', 'has', 'does', 'as', 'its', 'this', 'makes'}


def counts_contents(text):
    for m in _COUNT.finditer(text or ''):
        number, word = m.group(1), m.group(2).lower()
        if re.fullmatch(r'(18|19|20)\d\d', number) or word in _NOT_A_NOUN:
            continue
        return m.group(0)
    return None


def _https(url):
    return valid_url(url) and url.startswith('https://')


def validate_web(records, other_packages, places):
    """other_packages: every package in the rest of the catalogue.
    places: the (category, subcategory) pairs that already exist there."""
    errors = _base_errors(records, 'web')
    others = set(other_packages)
    own = {r.get('package') for r in records}
    for r in records:
        name = r.get('name', '<unnamed>')
        if r.get('package') in others:
            errors.append(f'{name}: package already used elsewhere; give the '
                          f'web listing its own key and link with sibling')
        sibling = r.get('sibling')
        if sibling and sibling not in others | own - {r.get('package')}:
            errors.append(f'{name}: unknown sibling {sibling}')
        if (r.get('category'), r.get('subcategory')) not in places:
            errors.append(f'{name}: unknown category or subcategory '
                          f'{r.get("category")} / {r.get("subcategory")}')
        if r.get('status') not in INCLUDED:
            continue
        urls = [r.get('official_url')]
        urls += [a.get('url') for a in r.get('alt_downloads') or []]
        if not all(_https(u) for u in urls):
            errors.append(f'{name}: needs an https address')
        if not isinstance(r.get('vibe'), bool):
            errors.append(f'{name}: vibe must be true or false')
        for key in ('models', 'needs'):
            value = r.get(key)
            if not isinstance(value, list) or not all(
                    isinstance(v, str) and v for v in value):
                errors.append(f'{name}: {key} must be a list of names')
        counted = counts_contents(r.get('description'))
        if counted:
            errors.append(f'{name}: description names a count of contents '
                          f'("{counted}")')
    if errors:
        raise ValueError('\n'.join(errors))
