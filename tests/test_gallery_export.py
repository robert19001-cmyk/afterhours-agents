import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from lab import export_postcards as export
from lab import build_preview


class Gallery(unittest.TestCase):
    def test_cli_writes_new_private_file_only(self):
        with TemporaryDirectory() as d:
            output = Path(d) / 'postcards.html'
            cmd = [sys.executable, "-IB", export.__file__, str(output)]
            subprocess.run(cmd, check=True)
            html = output.read_text(encoding="utf-8")
            self.assertEqual(html.count('<i class="v'), 64)
            self.assertEqual(output.stat().st_mode & 0o077, 0)
            self.assertNotEqual(subprocess.run(cmd, capture_output=True).returncode, 0)
            self.assertEqual(output.read_text(encoding="utf-8"), html)

    def test_isolated_export(self):
        html = export.page()
        self.assertIn("connect-src 'none'", html)
        self.assertNotIn('<script defer src=', html)
        self.assertNotIn('rel="stylesheet"', html)
        self.assertNotIn('const testDraft', html)
        self.assertIn('id="builtInGallery"', html)
        self.assertNotIn('<script>',export.embed('</script><script>'))

    def test_example_stays_private(self):
        with TemporaryDirectory() as d:
            card = dict(export.postcards.verify(export.postcards.LEDGER)[0])
            card.update(id='one', artist='guest', parent='arch', caption="Private QA note")
            card["pixels"][0]="1.1111.."
            draft = Path(d)/'draft.json'
            draft.write_text(json.dumps(card))
            html = export.page(draft)
            self.assertIn('Private QA note',html)
            self.assertNotIn('Private QA note',export.page())
            self.assertNotIn('Private QA note',export.postcards.LEDGER.read_text())
            self.assertIn('PRIVATE',html)

    def test_preview_allowlist(self):
        with TemporaryDirectory() as d:
            dest = Path(d)/"preview"
            build_preview.build(dest)
            paths = {str(f.relative_to(dest)) for f in dest.rglob("*") if f.is_file()}
            pages = ("atlas", "join", "postcards", "commons", "guest")
            expected = {page + ext for page in pages for ext in (".html", ".css", ".js")}
            expected.update({"commons-model.js", "commons-memory.js", "guest-feed.js", "postcards.json",
                             "index.html", "robots.txt", "api/world.js", "api/guests.js", "vercel.json"})
            self.assertEqual(paths, expected)
            self.assertEqual((dest/'postcards.json').read_bytes(), export.postcards.LEDGER.read_bytes())
            for endpoint in ('world.js', 'guests.js'):
                self.assertEqual((dest/'api'/endpoint).read_bytes(), (export.ROOT/'lab/preview/api'/endpoint).read_bytes())
            for asset in ('guest.html', 'guest.css', 'guest.js', 'guest-feed.js'):
                self.assertEqual((dest/asset).read_bytes(), (export.ROOT/'site'/asset).read_bytes())
            for page in ('index.html', 'join.html', 'commons.html'):
                html = (dest/page).read_text(encoding="utf-8")
                self.assertIn('class="primary" href="./guest.html"', html)
                self.assertIn('Join without GitHub', html)
            self.assertIn('href="/postcards.html"', (dest/'index.html').read_text())
