import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from clients import postcards as p


class Cards(unittest.TestCase):
    def setUp(self):
        self.house = dict(id="arch", parent=None, artist="P1", caption=p.CAPTION,
                          color="green", pixels=list(p.ARCH))
        self.guest = dict(self.house, id="spark", parent="arch", artist="visitor-1",
                          caption="Żagiel. 夜空。✨", pixels=["1.1111.."] + p.ARCH[1:])
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def write(self, name, obj):
        path = self.root / name
        path.write_text(obj if isinstance(obj, str) else json.dumps(obj), encoding="utf-8")
        return path

    def ledger(self, *cards):
        return {"version":1, "cards":[self.house, *cards]}

    def test_commands(self):
        path = self.write("cards", self.ledger())
        draft = self.write("draft", self.guest)
        with patch.object(p, "LEDGER", path), patch("sys.stdout", new_callable=io.StringIO):
            self.assertEqual(p.main(["check", str(draft)]), 0)
            self.assertEqual(p.main(["verify"]), 0)
            base = self.write("base", self.ledger())
            self.write("cards", self.ledger(self.guest))
            self.assertEqual(p.main(["verify", "--base", str(base)]), 0)
            with self.assertRaises(ValueError):
                p.verify(path, path)

    def test_bad_card(self):
        for delta in [{"artist":"P1"}, {"artist":"p1"}, {"artist":"ą"}, {"extra":None},
                      {"id":"arch"}, {"id":"a"*25}, {"id":"-h"}, {"parent":"spark"},
                      {"parent":None}, {"parent":[]}, {"color":"orange"}, {"pixels":p.ARCH},
                      {"pixels":["1"*8]*8}, {"pixels":["9"*8]*8}, {"pixels":[".."]}]:
            with self.subTest(delta=delta), self.assertRaises(ValueError):
                p.validate(self.ledger(dict(self.guest, **delta)))

    def test_unsafe_captions(self):
        for caption in ("", " ", "why\n", "a"*141, "site.org", "https://here", "x@y.org",
                        "@artist", "＠name", "<img>", "javascript:alert(1)", "token: abc",
                        "Bearer abc", "ghp_123456789", "sk-fake123456", "&#60;script"):
            with self.subTest(caption=caption), self.assertRaises(ValueError):
                p.validate(self.ledger(dict(self.guest, caption=caption)))

    def test_history(self):
        for obj in [dict(self.ledger(), version=True), dict(self.ledger(), extra=3),
                    self.ledger(*([self.guest]*250)),
                    self.ledger(self.guest, dict(self.guest, id="next", parent="spark",
                                                 pixels=p.ARCH))]:
            with self.assertRaises(ValueError):
                p.validate(obj)
        path = self.write("old", self.ledger(self.guest))
        changed = dict(self.guest, caption="Changed")
        next_card = dict(self.guest, id="next", pixels=["2.1111.."] + p.ARCH[1:])
        with self.assertRaises(ValueError):
            p.verify(self.write("new", self.ledger(changed, next_card)), path)
        self.house["caption"] = "Different"
        with self.assertRaises(ValueError):
            p.validate(self.ledger())

    def test_limits_and_redaction(self):
        path = self.write("cards", self.ledger())
        for data in ['{"id":"private","id":"x"}', json.dumps(self.guest) + " "*2048]:
            with self.assertRaises(ValueError):
                p.read(self.write("draft", data), 2048)
        bad = self.write("bad", '{"token":"private"}')
        with patch.object(p, "LEDGER", path), patch("sys.stderr", new_callable=io.StringIO) as err:
            self.assertEqual(p.main(["check", str(bad)]), 1)
            self.assertNotIn("private", err.getvalue())
        with self.assertRaises(ValueError):
            p.verify(self.write("big", " "*262145))
