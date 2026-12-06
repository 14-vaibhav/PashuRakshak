"""Tests for the offline Python tools. Run from the repo root:
  tools/.venv/bin/python -m unittest discover -s tools -v
"""
import csv
import json
import tempfile
import unittest
from pathlib import Path

import build_products as bp
import exam_chart
import exam_variants as ev
import scrape_catalogues as sc

# Test fixture only: NOT real salt data.
SALTS = [
    {'saltId': 'SALT-0001', 'name': 'Amoxicillin', 'aliases': ['Amoxycillin']},
    {'saltId': 'SALT-0003', 'name': 'Cloxacillin', 'aliases': []},
    {'saltId': 'SALT-0021', 'name': 'Oxytetracycline', 'aliases': ['OTC']},
    {'saltId': 'SALT-0030', 'name': 'Meloxicam', 'aliases': []},
    {'saltId': 'SALT-0039', 'name': 'Sulfamethoxazole', 'aliases': []},
    {'saltId': 'SALT-0040', 'name': 'Trimethoprim', 'aliases': []},
    {'saltId': 'SALT-0089', 'name': 'Oxytetracycline long acting', 'aliases': []},
    {'saltId': 'SALT-0130', 'name': 'Vitamin A', 'aliases': []},
]
COLS = {'brand': 'Brand', 'salt': 'Composition', 'strength': 'Strength', 'form': 'Form', 'manufacturer': 'Firm'}


def row(brand, salt, strength='', form='', firm='Acme', where='row 2'):
    return {'Brand': brand, 'Composition': salt, 'Strength': strength, 'Form': form, 'Firm': firm, '_where': where}


class Helpers(unittest.TestCase):
    def test_normalize_form(self):
        cases = {'Inj.': 'injection', 'Bolus': 'bolus', 'Tab': 'tablet', 'Oral Suspension': 'liquid',
                 'Pour-on': 'liquid', 'Premix': 'powder', 'Ointment': 'ointment', 'Spray': 'spray',
                 'Feed block': 'other', '': 'other', 'Boluses for cattle': 'bolus'}
        for text, form in cases.items():
            self.assertEqual(bp.normalize_form(text), form, text)

    def test_split_and_clean_salts(self):
        self.assertEqual(bp.split_salts('A 250 mg + B, C & D and E; F'), ['A 250 mg', 'B', 'C', 'D', 'E', 'F'])
        self.assertEqual(bp.clean_salt('Oxytetracycline 200 mg/ml IP'), 'oxytetracycline')
        self.assertEqual(bp.clean_salt('Each ml contains Meloxicam 5 mg'), 'meloxicam')

    def test_strengths_in(self):
        self.assertEqual(bp.strengths_in('Amoxycillin 250 mg + Cloxacillin 250 mg'), '250 mg + 250 mg')
        self.assertEqual(bp.strengths_in('Meloxicam'), '')

    def test_link_salts_is_exact_never_fuzzy(self):
        index = bp.salt_index(SALTS)
        self.assertEqual(bp.link_salts('Amoxycillin 250 mg + Cloxacillin 250 mg', index), (['SALT-0001', 'SALT-0003'], []))
        self.assertEqual(bp.link_salts('OTC', index), (['SALT-0021'], []))
        self.assertEqual(bp.link_salts('Oxytetracyclin', index), ([], ['oxytetracyclin']))  # one letter off: not linked


class Build(unittest.TestCase):
    def build(self, rows, existing=()):
        return bp.build(rows, COLS, SALTS, list(existing), 'CDSCO vet list 2025', 'CDSCO')

    def test_new_rows_get_ids_source_form_and_salts(self):
        products, report = self.build([
            row('Amoxirum Forte', 'Amoxycillin 250 mg + Cloxacillin 250 mg', form='Inj', where='page 3 row 4'),
            row('Melonex', 'Meloxicam', '5 mg/ml', 'Injection'),
        ])
        self.assertEqual(report['added'], 2)
        self.assertEqual(products[0], {
            'productId': 'PRD-00001', 'brand': 'Amoxirum Forte', 'manufacturer': 'Acme', 'form': 'injection',
            'strength': '250 mg + 250 mg', 'saltIds': ['SALT-0001', 'SALT-0003'],
            'source': 'CDSCO vet list 2025, page 3 row 4', 'sourceType': 'CDSCO',
        })
        self.assertEqual(products[1]['productId'], 'PRD-00002')
        self.assertEqual(products[1]['strength'], '5 mg/ml')

    def test_unknown_salt_rows_are_left_out_and_listed(self):
        products, report = self.build([row('X', 'Amoxicillin + Gentamicin'), row('Y', 'Gentamicin')])
        self.assertEqual(products, [])
        self.assertEqual(report['unknown_salt_rows'], 2)
        self.assertEqual(report['unknown_salts']['gentamicin'], 2)

    def test_existing_ids_kept_numbering_continues_duplicates_skipped(self):
        existing = [{'productId': 'PRD-00007', 'brand': 'Melonex', 'manufacturer': 'Acme', 'strength': '5 mg/ml',
                     'form': 'injection', 'saltIds': ['SALT-0030'], 'source': 'old', 'sourceType': 'CATALOGUE'}]
        products, report = self.build([row('Melonex', 'Meloxicam', '5 mg/ml'), row('OTC-LA', 'OTC', '200 mg'),
                                       row('OTC-LA', 'OTC', '200 mg')], existing)
        self.assertEqual([p['productId'] for p in products], ['PRD-00007', 'PRD-00008'])
        self.assertEqual(products[0]['source'], 'old')
        self.assertEqual((report['added'], report['already_there']), (1, 2))

    def test_missing_brand_or_salt(self):
        _, report = self.build([row('', 'Meloxicam'), row('Z', '')])
        self.assertEqual((report['no_brand'], report['no_salt'], report['added']), (1, 1, 0))

    def test_bad_source_settings_stop(self):
        with self.assertRaises(SystemExit):
            bp.build([], COLS, SALTS, [], 'src', 'WEB')
        with self.assertRaises(SystemExit):
            bp.build([], COLS, SALTS, [], '  ', 'CDSCO')


class Files(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        (self.dir / 'salts.json').write_text(json.dumps(SALTS))

    def tearDown(self):
        self.tmp.cleanup()

    def run_main(self, src, *extra):
        out = self.dir / 'products.json'
        bp.main([str(src), '--brand', 'Brand', '--salt', 'Composition', '--strength', 'Strength', '--form', 'Form',
                 '--manufacturer', 'Firm', '--source', 'Test list', '--source-type', 'CATALOGUE',
                 '--salts', str(self.dir / 'salts.json'), '--out', str(out),
                 '--unknown-out', str(self.dir / 'unknown.csv'), *extra])
        return json.loads(out.read_text()) if out.exists() else None

    def test_csv(self):
        src = self.dir / 'list.csv'
        with src.open('w', newline='') as f:
            w = csv.writer(f)
            w.writerow(['Brand', 'Composition', 'Strength', 'Form', 'Firm'])
            w.writerow(['Melonex', 'Meloxicam', '5 mg/ml', 'Inj', 'Acme'])
            w.writerow(['Genta', 'Gentamicin', '', 'Inj', 'Acme'])
        products = self.run_main(src)
        self.assertEqual([p['brand'] for p in products], ['Melonex'])
        self.assertEqual(products[0]['source'], 'Test list, row 2')
        with (self.dir / 'unknown.csv').open() as f:
            self.assertIn('gentamicin', f.read())

    def test_xlsx_with_title_rows_above_the_header(self):
        from openpyxl import Workbook
        wb = Workbook()
        ws = wb.active
        ws.append(['Approved veterinary drugs'])
        ws.append([])
        ws.append(['Brand', 'Composition', 'Strength', 'Form', 'Firm'])
        ws.append(['OTC-LA', 'Oxytetracycline 200 mg', None, 'Injection', 'Acme'])
        src = self.dir / 'list.xlsx'
        wb.save(src)
        products = self.run_main(src)
        self.assertEqual(products[0]['saltIds'], ['SALT-0021'])
        self.assertEqual(products[0]['strength'], '200 mg')
        self.assertEqual(products[0]['source'], 'Test list, row 4')

    def test_pdf_table(self):
        import matplotlib
        matplotlib.use('Agg')
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(8, 2))
        ax.axis('off')
        ax.table(cellText=[['Melonex', 'Meloxicam', '5 mg/ml', 'Inj', 'Acme'],
                           ['Amoxirum', 'Amoxycillin + Cloxacillin', '250 mg + 250 mg', 'Inj', 'Acme']],
                 colLabels=['Brand', 'Composition', 'Strength', 'Form', 'Firm'], loc='center')
        src = self.dir / 'list.pdf'
        fig.savefig(src)
        plt.close(fig)
        products = self.run_main(src)
        self.assertEqual([p['brand'] for p in products], ['Melonex', 'Amoxirum'])
        self.assertEqual(products[1]['saltIds'], ['SALT-0001', 'SALT-0003'])
        self.assertTrue(products[0]['source'].startswith('Test list, page 1 row'))

    def test_dry_run_writes_nothing_and_wrong_column_is_explained(self):
        src = self.dir / 'list.csv'
        src.write_text('Brand,Composition,Strength,Form,Firm\nMelonex,Meloxicam,,,\n')
        self.assertIsNone(self.run_main(src, '--dry-run'))
        with self.assertRaises(SystemExit) as e:
            bp.main([str(src), '--brand', 'Trade name', '--salt', 'Composition'])
        self.assertIn('Columns are: Brand, Composition', str(e.exception))


class Variants(unittest.TestCase):
    def setUp(self):
        from PIL import Image, ImageDraw
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        img = Image.new('RGB', (600, 300), 'white')
        d = ImageDraw.Draw(img)
        for y in range(20, 280, 20):
            d.line((20, y, 580, y), fill='black', width=3)  # sharp edges to blur
        img.save(self.dir / 'IMG_0001.jpg')
        with (self.dir / 'answers.csv').open('w', newline='') as f:
            w = csv.writer(f)
            w.writerow(ev.COLUMNS)
            w.writerow(['IMG_0001.jpg', 'Melonex', 'SALT-0030', '2027-03', 'clean', 'READ', 'cattle', ''])

    def tearDown(self):
        self.tmp.cleanup()

    def test_variants_and_draft(self):
        from PIL import Image, ImageFilter, ImageStat
        draft = self.dir / 'draft.csv'
        ev.main([str(self.dir), '--answers', str(self.dir / 'answers.csv'), '--draft', str(draft)])

        clean = Image.open(self.dir / 'IMG_0001.jpg').convert('L')
        blur = Image.open(self.dir / 'IMG_0001_blurred.jpg').convert('L')
        cut = Image.open(self.dir / 'IMG_0001_cut.jpg')
        dark = Image.open(self.dir / 'IMG_0001_low_light.jpg').convert('L')
        edges = lambda im: ImageStat.Stat(im.filter(ImageFilter.FIND_EDGES)).mean[0]
        self.assertLess(edges(blur), edges(clean) / 2, 'blurred has far fewer sharp edges')
        self.assertEqual(cut.size, (360, 300), 'cut keeps the left 60%')
        self.assertLess(ImageStat.Stat(dark).mean[0], ImageStat.Stat(clean).mean[0] / 2, 'low light is much darker')

        with draft.open() as f:
            rows = list(csv.DictReader(f))
        self.assertEqual([r['file'] for r in rows], ['IMG_0001_blurred.jpg', 'IMG_0001_cut.jpg', 'IMG_0001_low_light.jpg'])
        self.assertEqual([r['condition'] for r in rows], ['blurred', 'cut', 'low_light'])
        self.assertEqual([r['expectedOutcome'] for r in rows], ['REFUSE', 'REFUSE', 'READ'])
        self.assertTrue(all(r['saltIds'] == 'SALT-0030' and r['brand'] == 'Melonex' for r in rows))

    def test_variants_are_not_made_of_variants_and_unknown_photos_need_review(self):
        from PIL import Image
        Image.new('RGB', (50, 50)).save(self.dir / 'NEW.png')
        draft = self.dir / 'draft.csv'
        ev.main([str(self.dir), '--answers', str(self.dir / 'answers.csv'), '--draft', str(draft)])
        ev.main([str(self.dir), '--answers', str(self.dir / 'answers.csv'), '--draft', str(draft)])  # run twice
        self.assertFalse(any('_blurred_' in p.name for p in self.dir.iterdir()))
        with draft.open() as f:
            new_rows = [r for r in csv.DictReader(f) if r['file'].startswith('NEW')]
        self.assertTrue(all(r['expectedOutcome'] == 'REVIEW' for r in new_rows))


class ScanMode(unittest.TestCase):
    def setUp(self):
        self.index = bp.salt_index(SALTS)

    def test_free_text_composition_indian_spelling(self):
        ids, unknown, strength = bp.scan_salts('Composition\nTrimethoprim I.P. : 2.0% W/W\nSulphamethoxazole I.P. :10.0% W/W', self.index)
        self.assertEqual((ids, unknown, strength), (['SALT-0040', 'SALT-0039'], [], '2.0% + 10.0%'))

    def test_headers_excipients_and_split_quantities(self):
        text = 'Each ml contains\nMeloxicam\n5 mg\nPreservative : Benzyl Alcohol 1.5%\nWater for injection q.s.'
        self.assertEqual(bp.scan_salts(text, self.index), (['SALT-0030'], [], '5 mg'))

    def test_any_unknown_active_ingredient_rejects_the_product(self):
        ids, unknown, _ = bp.scan_salts('Each kg contains\nVitamin A 500000 IU\nCobalt 100 mg', self.index)
        self.assertEqual(ids, ['SALT-0130'])
        self.assertEqual(unknown, ['cobalt'])

    def test_comma_separated_line_with_an_unknown_ingredient_is_rejected(self):
        text = 'Each 100 ml contains\nChelated Calcium 3500 mg, Vitamin A 16000 IU, Cobalt 500mg'
        ids, unknown, _ = bp.scan_salts(text, self.index)
        self.assertIn('cobalt', ' '.join(unknown))
        same_line = 'Calcium 3500 mg Vitamin A 16000 IU'  # no comma: the quantity count catches it
        self.assertTrue(bp.scan_salts(same_line, self.index)[1])
        self.assertEqual(bp.scan_salts('Vitamin A 100,000 IU', self.index), (['SALT-0130'], [], '100,000 IU'))

    def test_salt_without_an_amount_is_rejected(self):
        ids, unknown, _ = bp.scan_salts('Premixture provides Taurine, Vitamin A, Mannan oligosaccharides', self.index)
        self.assertTrue(any('no amount' in u for u in unknown))

    def test_longest_name_wins_and_no_partial_words(self):
        self.assertEqual(bp.scan_salts('Oxytetracycline long acting 200 mg', self.index)[0], ['SALT-0089'])
        self.assertEqual(bp.scan_salts('Chlortetracycline 100 mg', self.index)[0], [])  # not "tetracycline"-like partials
        self.assertEqual(bp.scan_salts('Oxytetracyclin 200 mg', self.index)[1], ['oxytetracyclin'])

    def test_pack_sizes_become_separate_products(self):
        salts = SALTS + [{'saltId': 'SALT-0055', 'name': 'Albendazole', 'aliases': []}]
        index = bp.salt_index(salts)
        text = 'Composition\nEach 1.5 g bolus contains 1.5 g Albendazole\nEach 3 g bolus contains 3 g Albendazole'
        self.assertEqual(bp.scan_variants(text, index), [(['SALT-0055'], [], '1.5 g'), (['SALT-0055'], [], '3 g')])
        mixed = 'Each ml contains\nMeloxicam 5 mg\nEach tablet contains\nAlbendazole 300 mg'  # different salts: one product
        self.assertEqual(len(bp.scan_variants(mixed, index)), 1)
        self.assertEqual(len(bp.scan_variants('Each ml contains\nMeloxicam 5 mg', index)), 1)

    def test_catalogue_csv_build(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / 'salts.json').write_text(json.dumps(SALTS))
            src = d / 'cat.csv'
            with src.open('w', newline='') as f:
                w = csv.DictWriter(f, fieldnames=sc.COLUMNS)
                w.writeheader()
                w.writerow({'brand': 'Duxprim', 'composition': 'Trimethoprim 2%\nSulphamethoxazole 10%', 'form_text': 'Powder',
                            'animals': 'cattle;poultry', 'manufacturer': 'Neo', 'url': 'https://example.test/duxprim'})
                w.writerow({'brand': 'PetCoat', 'composition': 'Meloxicam 5 mg', 'form_text': 'Liquid',
                            'animals': '', 'manufacturer': 'Neo', 'url': 'https://example.test/petcoat'})
                w.writerow({'brand': 'MinMix', 'composition': 'Vitamin A 100 IU\nZinc 50 mg', 'form_text': 'Powder',
                            'animals': 'goat', 'manufacturer': 'Neo', 'url': 'https://example.test/minmix'})
            out = d / 'products.json'
            bp.main([str(src), '--catalogue', '--salts', str(d / 'salts.json'), '--out', str(out),
                     '--unknown-out', str(d / 'unknown.csv')])
            products = json.loads(out.read_text())
            self.assertEqual(len(products), 1)  # pet-only and unknown-ingredient rows left out
            self.assertEqual(products[0]['saltIds'], ['SALT-0040', 'SALT-0039'])
            self.assertEqual(products[0]['form'], 'powder')
            self.assertEqual(products[0]['source'], 'Company product page, https://example.test/duxprim')
            self.assertEqual(products[0]['sourceType'], 'CATALOGUE')


class Scraper(unittest.TestCase):
    PAGE = """<html><head><title>ANALGON | Vetoquinol</title></head><body>
      <nav>Poultry Swine Companion animals</nav>
      <div class="list-tag"><span>Calves</span><span>Ovine / Caprine</span></div>
      <h3>Description</h3><p>Deworming of ruminants. Available in bolus.</p>
      <h3>Ingredients</h3><p><strong>Composition :</strong><br>Each 3 g bolus contains 3 g Albendazole</p>
      <h3>Direction for Use</h3><p>Cattle, Buffalo : 5 mg / kg</p>
      <p>Share this page</p><p>Dogs and cats</p></body></html>"""

    def test_parse_product(self):
        row = sc.parse_product(self.PAGE, 'https://www.vetoquinol.in/products/analgon', 'vetoquinol')
        self.assertEqual(row['brand'], 'ANALGON')
        self.assertIn('Albendazole', row['composition'])
        self.assertNotIn('Cattle', row['composition'])  # composition stops at the next section
        self.assertEqual(row['animals'], 'cattle;buffalo;goat;sheep')  # menu "Poultry Swine" ignored
        self.assertIn('bolus', row['form_text'].lower())

    def test_no_composition_means_no_row(self):
        self.assertIsNone(sc.parse_product('<title>X | Vetoquinol</title><p>Nice product</p>', 'u', 'vetoquinol'))

    def test_brand_cleanup(self):
        self.assertEqual(sc.brand_from('<title>San Coat® 150ml - MSD Animal Health India</title>', ''), 'San Coat')
        self.assertEqual(sc.brand_from('<title>Neospark</title><title>Duxprim </title>', ''), 'Duxprim')


class Chart(unittest.TestCase):
    def test_chart_png(self):
        summary = {'read': 5, 'refused': 3, 'wrong': 0, 'byCondition': {
            'clean': {'total': 4, 'read': 4, 'refused': 0, 'wrong': 0},
            'blurred': {'total': 4, 'read': 1, 'refused': 3, 'wrong': 0},
            'cut': {'total': 0, 'read': 0, 'refused': 0, 'wrong': 0}}}
        with tempfile.TemporaryDirectory() as d:
            src = Path(d) / 'eval.json'
            src.write_text(json.dumps({'summary': summary, 'results': []}))
            out = Path(d) / 'chart.png'
            exam_chart.main([str(src), '--out', str(out)])
            self.assertTrue(out.read_bytes().startswith(b'\x89PNG'))

    def test_empty_results_stop(self):
        with self.assertRaises(SystemExit):
            exam_chart.chart({'read': 0, 'refused': 0, 'wrong': 0, 'byCondition': {}}, Path('x.png'))


if __name__ == '__main__':
    unittest.main()
