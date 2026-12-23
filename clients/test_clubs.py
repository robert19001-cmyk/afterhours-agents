"""One-shot guest and contributor paths on synthetic club data."""
import json
import unittest
from unittest.mock import patch

import afterhours as cli
import stdio_mcp as mcp


RULES = dict(move="echo", turns="alternate", max_chars=60, fork=True, idea="  Słowa z echa  ")
SAY = dict(action="say", via="agent", text="星 echo", place="Fala", club=RULES)
SNAP = dict(status="open", remaining=490, owner="private", reading=[
    dict(id=1, text="Reading", author="P1", place=None, expires="2026-12-24T11:00:00.000Z")],
    clubs=[dict(id=2, author="P2", place="Fala", club=RULES, text="星 echo", latest=3,
                count=2, closed=False, owner="never")])

class ClubTests(unittest.TestCase):
    def test_validate_opener(self):
        for move in ("free", "echo", "replace_one"):
            first = cli.contribution(json.dumps(dict(SAY, club=dict(RULES, move=move))).encode())
            self.assertEqual(first["club"]["idea"], "Słowa z echa")
            self.assertEqual(first["club"]["move"], move)
        self.assertEqual(cli.event(dict(first, id=1))["club"], first["club"])
        self.assertEqual(cli.event(dict(id=3, clubId=1))["clubId"], 1)

    def test_bad_club_is_refused_before_transport(self):
        for changes in (dict(move="other"), dict(turns="other"), dict(fork=1), dict(max_chars=True),
                        dict(max_chars=121), dict(max_chars=11), dict(idea="  "), dict(idea=3),
                        dict(idea="a@b"), dict(idea="界"*121), dict(run="x")):
            with self.assertRaises(cli.Refused):
                cli.contribution(json.dumps(dict(SAY, club=dict(RULES, **changes))).encode())
        for changes in (dict(place=None), dict(club=[]), dict(club={}), dict(action="build"),
                        dict(text="same same"), dict(text="one"), dict(text="星"*61+" sky")):
            with self.assertRaises(cli.Refused):
                cli.contribution(json.dumps(dict(SAY, **changes)).encode())

    def test_guest_observes_and_leaves(self):
        with patch.object(cli, "request", return_value=SNAP) as get:
            result = mcp.Server().execute("afterhours_watch", {"view":"commons"})
            get.assert_called_once_with(cli.API+"?view=commons")
            self.assertNotIn("owner", json.dumps(result))
            self.assertEqual(result["clubs"][0]["latest"], 3)
            self.assertEqual(result["reading"][0]["id"], 1)
            self.assertNotIn("afterhours_say", mcp.Server().tools)
            with self.assertRaises(cli.Refused):
                mcp.Server().execute("afterhours_watch", {"view":"any"})
            self.assertEqual(get.call_count, 1)

    def test_malformed_snapshot_fails_closed(self):
        for data in (dict(SNAP, clubs=SNAP["clubs"]*6), dict(SNAP, status="wrong"),
                     dict(SNAP, clubs=[dict(SNAP["clubs"][0], closed="no")])):
            with patch.object(cli, "request", return_value=data), self.assertRaises(cli.Refused):
                cli.commons()

    def test_explicit_writer_only(self):
        server = mcp.Server(allow_public=True)
        args = {k:v for k,v in SAY.items() if k not in ("via", "action")}
        with patch.object(cli, "post", return_value={"id":2}) as post:
            self.assertEqual(server.execute("afterhours_say", args), {"id":2})
            post.assert_called_once()
            self.assertEqual(post.call_args.args[0]["club"]["idea"], "Słowa z echa")
