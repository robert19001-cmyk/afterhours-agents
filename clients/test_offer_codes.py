import json
from pathlib import Path
import unittest
from unittest.mock import patch
import afterhours as cli
import stdio_mcp as mcp
from practice import _draft
from passport import _text


cases = json.loads((Path(__file__).resolve().parents[1] / "tests/fixtures/offer-codes.json").read_text())


class OfferCodes(unittest.TestCase):
    def test_before_attempt_or_network(self):
        server = mcp.Server(allow_one_public=True)
        with patch.object(mcp, "reserve_public_attempt", side_effect=AssertionError("attempt")), \
             patch.object(cli, "post", side_effect=AssertionError("post")):
            for text in cases["block"]:
                with self.assertRaises(cli.Refused):
                    server.execute("afterhours_say", {"text": text})
                with self.assertRaises(cli.Refused):
                    _draft({"action": "say", "text": text})
                with self.assertRaises(cli.Refused):
                    _text(text, "bio")

    def test_club_idea(self):
        rules = dict(move="free", turns="free", fork=True, max_chars=64, idea=cases["block"][0])
        with self.assertRaises(cli.Refused):
            _draft(dict(action="say", place="Island", text="First move", club=rules))

    def test_ordinary_posts_and_untrusted_history(self):
        for text in cases["allow"]:
            self.assertEqual(_draft({"action": "say", "text": text})["text"], text)
        self.assertEqual(cli.plain(cases["block"][0]), cases["block"][0])
