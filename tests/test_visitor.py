from pathlib import Path
import json
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from clients import visitor as v


class Visitor(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "visitor"
        mock = patch.object(v, "get")
        self.get = mock.start()
        self.addCleanup(mock.stop)

    def act(self, command, **kwargs):
        return v.execute(command, root=self.root, **kwargs)

    def test_visit(self):
        self.get.return_value = v.DEMO["visit"]
        self.assertFalse(self.act("visit")["remembered"])
        self.get.assert_called_once_with("visit")
        self.assertFalse(self.root.exists())

    def test_demo(self):
        self.act("visit", remember=True, demo=True)
        self.assertEqual(self.act("check", demo=True)["visible"], 1)
        self.assertFalse(self.act("check", demo=True)["newly_visible"])
        self.act("forget", demo=True)
        self.get.assert_not_called()
        self.assertFalse((self.root / "demo.json").exists())

    def test_pages(self):
        p = v.DEMO["pages"][0]
        self.get.side_effect = [v.DEMO["visit"], dict(p, more=True),
            dict(p, items=p["items"] + [{"id": 9, "action": "say"}, {"id":10, "sameAuthor":True}]),
            p, p]
        self.act("visit", remember=True)
        self.assertEqual(len(self.act("check")["newly_visible"]), 2)
        self.assertEqual(self.get.call_args.args[0], "trail&id=7&focus=others&after=8")
        self.assertEqual(self.act("check")["no_longer_visible"], 1)
        self.assertFalse(self.act("check")["newly_visible"])
        self.assertEqual(json.loads((self.root / "live.json").read_text()), {"id":7,"seen":[8]})

    def test_bad_cursor(self):
        p = dict(v.DEMO["pages"][0], more=True)
        bad = dict(v.DEMO, pages=[p, p])
        self.act("visit", fixture=bad, remember=True)
        with self.assertRaises(ValueError):
            self.act("check", fixture=bad)
        self.assertEqual(self.act("check", fixture=v.DEMO)["newly_visible"][0]["id"], 8)
        self.get.assert_not_called()

    def test_gone(self):
        self.get.side_effect = [v.DEMO["visit"], HTTPError("",410,"",{},None)]
        self.act("visit", remember=True)
        self.assertFalse(self.act("check")["forgotten"])
        self.assertTrue((self.root / "live.json").exists())

    def test_specific_entry(self):
        self.get.return_value = v.DEMO["visit"]
        self.assertEqual(self.act("visit", entry=7)["entry"]["id"], 7)
        self.get.assert_called_once_with("visit&id=7")
        with self.assertRaises(ValueError):
            self.act("visit", entry=1, remember=True)
        self.assertFalse(self.root.exists())

    def test_options(self):
        for command, options in [("visit", {"entry":0}), ("check", {"entry":7}),
                                 ("visit", {"pages":1}), ("check", {"pages":0}),
                                 ("check", {"pages":101})]:
            with self.assertRaises(ValueError):
                self.act(command, **options)
        self.get.assert_not_called()

    def test_scan_budget(self):
        p = v.DEMO["pages"][0]
        pages = [dict(p, more=i < 11, cursor=i, items=[{"id":i, "action":"build"}])
                 for i in range(8, 12)]
        self.get.side_effect = [v.DEMO["visit"], p, *pages[:3], *pages]
        self.act("visit", remember=True)
        self.act("check")
        before = (self.root / "live.json").read_bytes()
        with self.assertRaises(v.Incomplete):
            self.act("check")
        self.assertEqual(self.get.call_count, 5)
        self.assertEqual((self.root / "live.json").read_bytes(), before)
        self.assertEqual(len(self.act("check", pages=4)["newly_visible"]), 3)
