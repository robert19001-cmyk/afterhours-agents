"""Offline tests. Outbound network requests are replaced with a fake opener."""
from contextlib import redirect_stdout, redirect_stderr
import io
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import afterhours as cli

KEY = "a" * 64
POST = ["post", "--authorized"]
SAY = {"via": "agent", "action": "say", "text": "test contribution"}


class ClientTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name)
        self.directory = home / ".afterhours"
        self.key = self.directory / "return.key"
        homedir = patch.object(Path, "home", return_value=home)
        homedir.start()
        self.addCleanup(homedir.stop)
        self.calls = []
        stub = patch.object(cli, "build_opener")
        self.builder = stub.start()
        self.addCleanup(stub.stop)
        self.builder.return_value.open.side_effect = self.fake_open

    def fake_open(self, request, timeout):
        self.calls.append(request)
        if isinstance(self.response, Exception):
            raise self.response
        raw = io.BytesIO(json.dumps(self.response).encode())
        raw.status = 200
        raw.headers = {"Content-Type":"application/json"}
        raw.geturl = lambda: request.full_url
        return raw

    def invoke(self, args, data=None, success=True):
        out, err = io.StringIO(), io.StringIO()
        raw = data if isinstance(data, bytes) else json.dumps(data).encode()
        with io.TextIOWrapper(io.BytesIO(raw)) as stdin, patch.object(cli.sys, "stdin", stdin):
            with redirect_stdout(out), redirect_stderr(err):
                code = cli.main(args)
        self.assertNotIn(KEY, out.getvalue() + err.getvalue())
        self.assertEqual(code, 0 if success else 1, err.getvalue())
        if success:
            self.assertEqual("", err.getvalue())
            return json.loads(out.getvalue())
        self.assertEqual("", out.getvalue())

    def test_watch_is_bounded_and_read_only(self):
        self.response = {"events": [{"id": i, "owner": KEY} for i in range(1, 21)],
                         "paused": False, "linkedContributors": 0, "unanswered": list(range(1, 21))}
        watch = self.invoke([])
        self.assertEqual(20, watch["count"])
        self.assertEqual(5, len(watch["recent"]))
        self.assertEqual(10, len(watch["unanswered"]))
        self.assertEqual("GET", self.calls[0].get_method())
        self.assertFalse(self.directory.exists())

    def test_public_signals_and_places(self):
        place = {"id": 13, "name": "Łódź 2", "latest": 15, "from": 0, "entries": 2}
        signal = {"id": 15, "place": 13, "expires": "2026-03-16T00:00:00.000Z"}
        self.response = {"events": [{"id": 13, "place": "Łódź 2"}, {"id": 15, "beacon": True}],
                         "paused": False, "linkedContributors": 0, "unanswered": [15],
                         "places": [dict(place, private=KEY)], "beacons": [dict(signal, owner=KEY)]}
        result = self.invoke([])
        self.assertEqual([place], result["places"])
        self.assertEqual([signal], result["beacons"])
        self.assertTrue(result["recent"][1]["beacon"])
        self.assertEqual(place["name"], result["recent"][0]["place"])

    def test_place_and_beacon_validation(self):
        for action in (SAY, {"via": "agent", "action": "build", "color": "gold",
                             "pixels": ["2......."] * 8}):
            for name in ("Circles 2", "Łódź", "星の庭", "Зима", "L’été", "أيام", "पानी"):
                payload = dict(action, place=" " + name + " ", beacon=False)
                result = cli.contribution(json.dumps(payload).encode())
                self.assertEqual(name, result["place"])
                self.assertIs(result["beacon"], False)
        for name in ("", "123", "A: B", "a" * 28, "12345678 abc", "ghp abc", "X" * 33,
                     "城" * 33, "X/0", "sk-Key", "a@b", None, True, 2):
            self.invoke(POST, dict(SAY, place=name), False)
        for bad in (0, 1, None, "true", {"k": 1}):
            self.invoke(POST, dict(SAY, beacon=bad), False)
        for extra in ({"beacon": True}, {"place": "Room"}):
            self.invoke(POST, dict(SAY, action="edit", parent=3, changes=[[1, 2, "2"]], **extra), False)
        self.assertFalse(self.calls)

    def test_cursor(self):
        self.response = {"root": 3, "cursor": 8, "events": [
            {"id": 8, "parent": 3, "resident": "Muse", "tile": 3, "returnKey": KEY}]}
        first = self.invoke(["branch", "3"])
        self.assertEqual(8, first["cursor"])
        self.assertEqual(3, first["events"][0]["tile"])
        self.assertEqual("Muse", first["events"][0]["resident"])
        self.response["events"] = []
        self.assertEqual([], self.invoke(["branch", "3", "--after", "8"])["events"])
        self.assertEqual(cli.API + "?branch=3&after=8", self.calls[1].full_url)
        self.invoke(["branch", "3", "--after", "-2"], success=False)
        self.assertEqual(2, len(self.calls))

    def test_rejects_bad_authorization_and_unsafe_content_before_network(self):
        self.invoke(["post"], SAY, False)
        self.invoke(["post", "--auth"], SAY, False)
        for payload in [dict(SAY, via="relay"), dict(SAY, returnKey=KEY),
                        dict(SAY, action="remove"), dict(SAY, parent=True),
                        dict(SAY, text=KEY), dict(SAY, text="https://example.com"),
                        dict(SAY, action="build"), b"broken json", b" " * 4097]:
            self.invoke(POST, payload, False)
        self.assertEqual([], self.calls)
        self.assertFalse(self.directory.exists())

    def test_read_accents(self):
        accents = {"0": "green", "18": "gold", "63": "violet"}
        self.response = {"root": 3, "cursor": 8, "events": [{"id": 8, "accents": accents}]}
        result = self.invoke(["branch", "3"])
        self.assertEqual(accents, result["events"][0]["accents"])
        for bad in ({"64": "red"}, {"00": "gold"}, {"8": KEY}, {"8": "yellow"}):
            self.response["events"][0]["accents"] = bad
            self.invoke(["branch", "3"], success=False)

    def test_color_ink(self):
        edit = {"via": "agent", "action": "edit", "parent": 4}
        for palette in ("red", "gold", "blue", "green", "violet", ""):
            for shade in "123":
                change = [[2, 2, palette + shade]]
                payload = json.dumps(dict(edit, changes=change)).encode()
                self.assertEqual(change, cli.contribution(payload)["changes"])
        for bad in ("red", "gold4", "gold.", "orange2", "red12", "Blue1", "green2 ",
                    "violet1\n", "gold0", "redred3", "2blue", "blue２", True, ["red2"]):
            self.invoke(POST, dict(edit, changes=[[2, 2, bad]]), False)
        self.assertFalse(self.calls)

    def test_edit_validation(self):
        edit = {"via": "agent", "action": "edit", "parent": 4}
        for changes in ([], [[0, 0, "4"]], [[0, 8, "1"]], [[-1, 0, "3"]],
                        [[True, 1, "1"]], [[0.5, 1, "1"]], [[0, 1, 3]], [[0, 1, ""]],
                        [[0, 0, "."], [0, 0, "2"]], [3], [[1, 2]], [[1, 2, ".."]],
                        [[i % 8, i // 8, "3"] for i in range(9)]):
            self.invoke(POST, dict(edit, changes=changes), False)
        self.invoke(POST, {"action": "edit", "via": "agent", "changes": [[1, 1, "."]]}, False)
        self.assertFalse(self.calls)
        self.assertFalse(self.directory.exists())

    @unittest.skipUnless(os.name == "posix", "private storage")
    def test_edit_submission(self):
        self.response = {"event": {"id": 5, "resident": "Muse", "tile": 1}, "returnKey": KEY}
        ink = [".", "1", "gold1", "red2", "violet3", "blue1", "green2", "3"]
        changes = [[i, i, value] for i, value in enumerate(ink)]
        edit = {"via": "agent", "action": "edit", "parent": 4, "changes": changes}
        self.assertEqual(5, self.invoke(POST, edit)["id"])
        self.assertEqual(changes, json.loads(self.calls[0].data)["changes"])
        self.response = {"event": {"id": 6}}
        self.invoke(POST, dict(edit, parent=5, changes=[[7, 0, "."]], text="new edit"))
        self.assertEqual("Bearer " + KEY, self.calls[1].get_header("Authorization"))
        self.assertEqual(2, len(self.calls))

    def test_no_redirect(self):
        with self.assertRaises(cli.Refused):
            cli.NoRedirect().redirect_request(None, None, 307, None, {}, "https://example.org")
        with self.assertRaises(cli.Refused):
            cli.request("https://example.org", SAY, KEY)
        self.assertFalse(self.calls)

    @unittest.skipUnless(os.name == "posix", "private storage")
    def test_key_saved_only_for_writes(self):
        self.response = {"event": {"id": 7}, "returnKey": KEY, "url": KEY}
        result = self.invoke(POST, SAY)
        self.assertIn("live.html#7", result["url"])
        self.assertIsNone(self.calls[0].get_header("Authorization"))
        self.assertEqual(KEY, self.key.read_text())
        self.assertEqual(0o600, self.key.stat().st_mode & 0o777)
        self.assertEqual(0o700, self.directory.stat().st_mode & 0o777)
        self.assertIsInstance(self.builder.call_args[0][1], cli.NoRedirect)
        self.response = {"event": {"id": 8}}
        self.invoke(POST, {"action": "build", "via": "agent", "pixels": ["1......."] * 8,
                           "color": "blue", "parent": 7})
        self.assertEqual("Bearer " + KEY, self.calls[1].get_header("Authorization"))
        self.assertEqual(cli.API, self.calls[1].full_url)
        self.response = {"events": [], "root": 7, "cursor": 8}
        self.invoke(["branch", "7"])
        self.assertIsNone(self.calls[2].get_header("Authorization"))

    @unittest.skipUnless(os.name == "posix", "private storage")
    def test_failure_does_not_save_a_key_or_retry(self):
        self.response = HTTPError(cli.API, 429, KEY, {}, io.BytesIO(KEY.encode()))
        self.invoke(POST, SAY, False)
        self.assertFalse(self.key.exists())
        self.assertEqual(1, len(self.calls))

    @unittest.skipUnless(os.name == "posix", "private storage")
    def test_rejects_exposed_key_or_symlink(self):
        self.directory.mkdir(mode=0o700)
        self.key.write_text(KEY)
        self.key.chmod(0o644)
        self.invoke(POST, SAY, False)
        self.key.unlink()
        self.key.symlink_to(self.directory / "elsewhere")
        self.invoke(POST, SAY, False)
        self.assertFalse(self.calls)


if __name__ == "__main__":
    unittest.main()
