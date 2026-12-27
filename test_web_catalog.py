"""The Web section (issue #103): the seed check and the seed against the
built files. Run: python3 -m unittest test_web_catalog.py
"""
import copy
import html
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SEED = json.loads((ROOT / 'data/web-seed.json').read_text(encoding='utf-8'))


def slug(package):
    import re
    return re.sub(r'[^a-z0-9]+', '-', package.lower()).strip('-')


class BuiltFilesMatchSeed(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        apps = json.loads((ROOT / 'data/apps.json').read_text(encoding='utf-8'))
        cls.apps = apps
        cls.web = {a['package']: a for a in apps if a.get('platform') == 'web'}
        cls.sitemap = (ROOT / 'sitemap.xml').read_text(encoding='utf-8')

    def page(self, record):
        path = ROOT / 'app' / f"{slug(record['package'])}.html"
        self.assertTrue(path.exists(), f"no page for {record['package']}")
        return path.read_text(encoding='utf-8')

    def test_the_web_listings_are_exactly_the_seed(self):
        self.assertEqual(sorted(self.web), sorted(r['package'] for r in SEED))
        for r in SEED:
            a = self.web[r['package']]
            for key in ('name', 'category', 'subcategory', 'description',
                        'vibe', 'models', 'needs'):
                self.assertEqual(a[key], r[key], f"{r['package']}: {key}")
            self.assertEqual(a['downloads']['official'], r['official_url'])

    def test_every_record_has_a_page_and_a_sitemap_entry(self):
        for r in SEED:
            page = self.page(r)
            self.assertIn(
                f'<a class="dl-official" href="{html.escape(r["official_url"])}" '
                'target="_blank" rel="noopener">Open the app</a>', page, r['package'])
            self.assertIn(
                f"<loc>https://actually-free.com/app/{slug(r['package'])}</loc>",
                self.sitemap)
            self.assertNotIn('for Web', page, r['package'])

    def test_pages_carry_the_tags(self):
        line = 'Vibe-coded: built with AI. Anything might happen.'
        for r in SEED:
            page = self.page(r)
            self.assertEqual(line in page, r['vibe'], r['package'])
            tags = ((['vibe'] if r['vibe'] else [])
                    + [f'needs {n}' for n in r['needs']] + r['models'])
            for tag in tags:
                self.assertIn(f'<span class="web-tag">{html.escape(tag)}</span>',
                              page, r['package'])

    def test_icons_are_used_when_present(self):
        for r in SEED:
            icon = f"assets/icons/{r['package']}.png"
            want = icon if (ROOT / icon).exists() else None
            self.assertEqual(self.web[r['package']]['icon'], want, r['package'])

    def test_siblings_link_both_ways(self):
        by_slug = {a['slug']: a for a in self.apps}
        for r in SEED:
            if not r.get('sibling'):
                continue
            a = self.web[r['package']]
            linked = [by_slug[s['slug']] for s in a['siblings']]
            self.assertIn(r['sibling'], [b['package'] for b in linked])
            for b in linked:
                self.assertIn(a['slug'], [s['slug'] for s in b['siblings']])


class SeedCheck(unittest.TestCase):
    PLACES = {('Games', 'Puzzle')}
    OTHERS = {'other.app'}

    def record(self, **changes):
        r = {'name': 'Sample', 'package': 'sample.web', 'platform': 'web',
             'category': 'Games', 'subcategory': 'Puzzle',
             'description': 'A puzzle from 1984 for ages 8 and up.',
             'official_url': 'https://example.com/', 'alt_downloads': [],
             'status': 'include', 'vibe': False, 'models': [], 'needs': []}
        r.update(changes)
        return r

    def validate(self, *records):
        from web_catalog import validate_web
        validate_web(list(records), self.OTHERS, self.PLACES)

    def refused(self, message, *records):
        with self.assertRaisesRegex(ValueError, message):
            self.validate(*records)

    def test_seed(self):
        import subprocess
        import sys
        run = subprocess.run([sys.executable, 'tools/check-web.py'], cwd=ROOT,
                             capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)

    def test_a_good_record_passes(self):
        self.validate(self.record(sibling='other.app'))

    def test_refusals(self):
        self.refused('https address', self.record(official_url=None))
        self.refused('https address',
                     self.record(official_url='http://example.com/'))
        self.refused('duplicate', self.record(), self.record())
        self.refused('already used', self.record(package='other.app'))
        self.refused('sibling', self.record(sibling='nobody.app'))
        self.refused('category', self.record(category='Toys'))
        self.refused('category', self.record(subcategory='Chess'))

    def test_counts_of_contents(self):
        for text in ('Holds 500 levels.', '386 classic meme templates.',
                     'Over 1,200 puzzles.', 'More than 40+ tools.'):
            self.refused('count', self.record(description=text))
        for text in ('A 900-year-old manual.', 'A 90 second runner.',
                     'Demos from 1997 machines.', 'Write 8-bit music.'):
            self.validate(copy.deepcopy(self.record(description=text)))


if __name__ == '__main__':
    unittest.main()
