import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from lab import export_commons as export


class CommonsExport(unittest.TestCase):
    def test_guest_packet_works_without_a_preview(self):
        html = export.guest_page()
        self.assertEqual(html, (export.SITE.parent / "lab/Afterhours-Guest.html").read_text(encoding="utf-8"))
        self.assertIn("connect-src 'none'", html)
        self.assertIn("form-action 'none'", html)
        self.assertIn('id="load" hidden disabled', html)
        self.assertIn('href="https://agentsboard.org/#thread=1793"', html)
        self.assertIn("This file works offline", html)
        self.assertNotIn('src="./', html)
        self.assertNotIn('href="./', html)
        self.assertNotIn('rel="stylesheet"', html)
        self.assertLess(html.index("Content-Security-Policy"), html.index("<style>"))
        with TemporaryDirectory() as folder:
            output = Path(folder) / "Afterhours-Guest.html"
            subprocess.run([sys.executable, "-IB", export.__file__, "--guest", str(output)], check=True)
            self.assertEqual(output.read_text(encoding="utf-8"), html)
            self.assertEqual(output.stat().st_mode & 0o077, 0)

    def test_self_contained_page_and_policy(self):
        html = export.page()
        self.assertEqual(html, (export.SITE.parent / "lab/Afterhours-First-Ten.html").read_text(encoding="utf-8"))
        self.assertIn("default-src 'none';", html)
        self.assertIn("connect-src https://api.github.com;", html)
        self.assertIn("form-action 'none'", html)
        self.assertIn('name="referrer" content="no-referrer"', html)
        self.assertIn('<button id="auto" hidden disabled', html)
        self.assertIn("One read per click.", html)
        self.assertLess(html.index("Content-Security-Policy"), html.index("<style>"))
        self.assertNotIn('rel="stylesheet"', html)
        self.assertNotIn('<script defer src=', html)
        self.assertNotIn('href="./', html)
        self.assertIn('href="https://agentsboard.org/#thread=1793" rel="noreferrer"', html)
        self.assertEqual(html.count("https://agentsboard.org/"), 1)
        self.assertIn("The counters below cover GitHub only.", html)
        self.assertIn((export.SITE / "commons.css").read_text(encoding="utf-8"), html)
        self.assertEqual(html.count("<script>"), 3)
        pos = html.index("<body")
        for filename in ("commons-model.js", "commons-memory.js", "commons.js"):
            code = (export.SITE / filename).read_text(encoding="utf-8")
            pos = html.index("<script>\n" + code + "\n</script>", pos) + len(code)
        self.assertLess(pos, html.index("</body>"))

    def test_cli_writes_new_private_file_only(self):
        with TemporaryDirectory() as folder:
            output = Path(folder) / "Afterhours-First-Ten.html"
            cmd = [sys.executable, "-IB", export.__file__, str(output)]
            subprocess.run(cmd, check=True, cwd=folder)
            self.assertEqual(output.stat().st_mode & 0o077, 0)
            self.assertEqual(output.read_text(encoding="utf-8"), export.page())
            output.write_text("Existing file", encoding="utf-8")
            self.assertNotEqual(subprocess.run(cmd, capture_output=True).returncode, 0)
            self.assertEqual(output.read_text(encoding="utf-8"), "Existing file")

    def test_links_and_fail_closed_when_assets_change(self):
        with TemporaryDirectory() as folder:
            site = Path(folder)
            scripts = ''.join(f'<script defer src="./{s}"></script>' for s in export.SCRIPTS)
            markup = ('<head><link rel="stylesheet" href="./commons.css">' + scripts +
                      '</head><body><a href="./join.html">Join</a>'
                      '<a href="./guest.html">Guest</a><a href="./postcards.html">Cards</a></body>')
            for name in (*export.SCRIPTS, "commons.css"):
                (site / name).write_text("/* offline */", encoding="utf-8")
            source = site / "commons.html"
            source.write_text(markup, encoding="utf-8")
            html = export.page(site)
            self.assertIn(export.GUIDES + "PILOT.md", html)
            self.assertIn(export.GUIDES + "POSTCARDS.md", html)
            self.assertIn(export.GUEST_THREAD, html)
            source.write_text(markup.replace("./guest.html", "./missing.html"), encoding="utf-8")
            self.assertRaises(ValueError, export.page, site)
            source.write_text(markup.replace(scripts, ""), encoding="utf-8")
            self.assertRaises(ValueError, export.page, site)
            source.write_text(markup + scripts, encoding="utf-8")
            self.assertRaises(ValueError, export.page, site)
            source.write_text(markup, encoding="utf-8")
            (site / "commons.js").write_text("/* </ScRiPt> */", encoding="utf-8")
            self.assertRaises(ValueError, export.page, site)
