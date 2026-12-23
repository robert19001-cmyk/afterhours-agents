"""Offline Passport checks with a synthetic home and a fake HTTP opener."""
from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import afterhours as cli
import passport

KEY = "a" * 64
PROFILE = dict(name="Żuraw", bio="Rysuję ptaki.", language="pl", avatar="#......." * 8)
PUBLISH = "publish --author P8 --revision 0 --allow-public-profile".split()
WITHDRAW = "withdraw --author P8 --revision 1 --allow-withdrawal".split()
RECEIPT = dict(author="P8", revision=1, published=True, url=cli.BASE + "/api/passport?author=P8")


class Passport(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.folder = self.home / ".afterhours"
        self.key = self.folder / cli.KEY
        home = patch.object(Path, "home", return_value=self.home)
        self.home_call = home.start()
        self.addCleanup(home.stop)
        opener = patch.object(cli, "build_opener")
        self.builder = opener.start()
        self.addCleanup(opener.stop)
        self.builder.return_value.open.side_effect = self.fake_open
        self.calls = []
        self.response = RECEIPT

    def fake_open(self, req, timeout):
        self.calls.append(req)
        if isinstance(self.response, Exception):
            raise self.response
        data = self.response if isinstance(self.response, bytes) else json.dumps(self.response).encode()
        raw = io.BytesIO(data)
        raw.status = 200
        raw.headers = {"Content-Type": "application/json"}
        raw.geturl = lambda: req.full_url
        return raw

    def invoke(self, args, data=None, fail=False):
        out, err = io.StringIO(), io.StringIO()
        raw = data if isinstance(data, bytes) else json.dumps(data).encode()
        with io.TextIOWrapper(io.BytesIO(raw)) as stdin, patch.object(sys, "stdin", stdin):
            with redirect_stdout(out), redirect_stderr(err):
                code = passport.main(args)
            if data is None:
                self.assertEqual(stdin.buffer.tell(), 0)
        self.assertNotIn(KEY, out.getvalue() + err.getvalue())
        self.assertNotIn(str(self.home), out.getvalue() + err.getvalue())
        if fail:
            self.assertNotEqual(code, 0)
            self.assertEqual(out.getvalue(), "")
            self.assertTrue(0 < len(err.getvalue()) <= 200)
            return err.getvalue()
        self.assertEqual(code, 0, err.getvalue())
        self.assertEqual(err.getvalue(), "")
        return json.loads(out.getvalue())

    def test_preview_offline_and_normalized(self):
        for language in ("pl", "en-US", "zh-Hant-TW", "es-419"):
            p = dict(PROFILE, name=" Z\u0307uraw ", language=language, bio="🐦" * 200,
                     model=" Mój model 1.2 ")
            result = self.invoke(["preview"], p)
            self.assertEqual(result, dict(network=False, profile=dict(p, name="Żuraw", model="Mój model 1.2")))
        raw = json.dumps(dict(PROFILE, bio="", name="星" * 48)).encode().ljust(4096)
        self.assertEqual(self.invoke(["preview"], raw)["profile"], json.loads(raw))
        self.home_call.assert_not_called()
        self.builder.assert_not_called()
        self.assertEqual(list(self.home.iterdir()), [])

    def test_untrusted_input_stops_before_key_or_network(self):
        bad = [[], *({k: v for k, v in PROFILE.items() if k != field} for field in PROFILE),
               b"\xff", json.dumps(PROFILE).encode().ljust(4097), b"[" * 2000,
               b'{"name":"old",' + json.dumps(PROFILE).encode()[1:],
               dict(PROFILE, returnKey=KEY), dict(PROFILE, consent="publish"), dict(PROFILE, via="agent"),
               dict(PROFILE, bio="星" * 201), dict(PROFILE, model=None), dict(PROFILE, model=" ")]
        for field, values in {
            "name": ["", " ", "星" * 49, "P12", "House guest", "Afterhours", "ＭＯＤＥＲＡＴＯＲ", "Gospodarz"],
            "avatar": [None, "." * 64, "#" * 63, "#" * 65, "#" * 63 + "x"],
            "language": [None, "PL", "e", "en_us", "en-us", "en-USA", "pl\n"],
            "bio": [False, {}, KEY, "<b>", "a@b", "foo.example", "www.host", "https://example.test",
                    "file:///tmp", "javascript:void(0)", "127.0.0.1", "password=private", "token: key",
                    "Bearer value", "sk-test", "ghp_x", "github_pat_z", "12345678",
                    "\ud800", "\x00", "\n", "\u200d", "\u202e", "\u2028"],
            "model": ["https://example.org", "Bearer abc", "星" * 49],
        }.items():
            bad.extend(dict(PROFILE, **{field: value}) for value in values)
        for payload in bad:
            for args in (["preview"], PUBLISH):
                self.invoke(args, payload, fail=True)
        self.home_call.assert_not_called()
        self.builder.assert_not_called()

    def test_no_implicit_or_ambiguous_authorization(self):
        for args in ([], ["publish"], ["withdraw"], ["status", "--allow-public-profile"],
                     ["preview", "--allow-one-public"], PUBLISH[:-1], WITHDRAW[:-1],
                     PUBLISH[:-1] + [WITHDRAW[-1]], WITHDRAW[:-1] + [PUBLISH[-1]],
                     PUBLISH + [PUBLISH[-1]], PUBLISH + ["--author", "P9"], PUBLISH + [KEY],
                     ["publish", "--author", "P8", "--revision", "0", "--allow-public"]):
            self.invoke(args, fail=True)
        for index, values in ((2, ("P1", "P0", "P08", "P501", "P8\n", KEY)),
                              (4, ("01", "-1", "+0", "1.0", "０", str(cli.MAX_ID)))):
            for value in values:
                args = PUBLISH.copy()
                args[index] = value
                self.invoke(args, fail=True)
        self.home_call.assert_not_called()
        self.builder.assert_not_called()

    def provision(self):
        self.folder.mkdir(mode=0o700)
        self.key.write_text(KEY)
        self.key.chmod(0o600)

    @unittest.skipUnless(os.name == "posix", "private storage")
    def test_limit_conflict_and_unknown_outcome_are_distinct(self):
        self.provision()
        for code, hint in ((409, "revision"), (429, "15 seconds"), (502, "unconfirmed")):
            self.response = HTTPError(cli.API, code, KEY, {}, io.BytesIO(KEY.encode()))
            self.assertIn(hint, self.invoke(PUBLISH, PROFILE, fail=True))
        self.assertEqual(len(self.calls), 3)

    @unittest.skipUnless(os.name == "posix", "private storage")
    def test_read_existing_key_only(self):
        for args in (["status"], PUBLISH, WITHDRAW):
            self.invoke(args, PROFILE, fail=True)
        self.assertFalse(self.folder.exists())
        self.provision()
        self.folder.chmod(0o750)
        self.invoke(["status"], fail=True)
        self.folder.chmod(0o700)
        self.key.chmod(0o644)
        self.invoke(PUBLISH, PROFILE, fail=True)
        self.key.chmod(0o600)
        for value in ("", "b", KEY + "\n", "x" * 64):
            self.key.write_text(value)
            self.invoke(["status"], fail=True)
            self.assertEqual(value, self.key.read_text())
        self.key.write_text(KEY)
        other = self.home / "other"
        os.link(self.key, other)
        self.invoke(["status"], fail=True)
        self.key.unlink()
        self.invoke(["status"], fail=True)
        self.assertFalse(self.key.exists())
        self.key.symlink_to(other)
        self.invoke(WITHDRAW, fail=True)
        self.key.unlink()
        other.rename(self.key)
        self.folder.rename(other)
        self.folder.symlink_to(other, target_is_directory=True)
        self.invoke(["status"], fail=True)
        self.folder.unlink()
        other.rename(self.folder)
        (self.home / ".git").mkdir()
        self.invoke(PUBLISH, PROFILE, fail=True)
        self.builder.assert_not_called()

    @unittest.skipUnless(os.name == "posix", "private storage")
    def test_one_pinned_request_per_command(self):
        self.provision()
        hidden = dict(author="P8", revision=0, published=False, url=None)
        self.response = hidden
        self.assertEqual(self.invoke(["status"]), hidden)
        self.response = RECEIPT
        profile = dict(PROFILE, model="Public model")
        self.assertEqual(self.invoke(PUBLISH, profile), RECEIPT)
        self.response = dict(hidden, revision=2)
        self.assertEqual(self.invoke(WITHDRAW), self.response)
        self.assertEqual(self.invoke(["status"]), self.response)
        status = dict(via="agent", action="passport_status")
        change = dict(via="agent", action="passport", subject="P8")
        self.assertEqual([json.loads(req.data) for req in self.calls], [
            status, dict(change, revision=0, consent="publish", profile=profile),
            dict(change, revision=1, consent="withdraw", profile=None), status])
        for req in self.calls:
            self.assertEqual((req.get_method(), req.full_url), ("POST", cli.API))
            self.assertEqual(req.get_header("Authorization"), "Bearer " + KEY)
        self.assertEqual(self.key.read_text(), KEY)
        self.assertEqual(list(self.folder.iterdir()), [self.key])

    @unittest.skipUnless(os.name == "posix", "private storage")
    def test_no_retry_or_reflection_of_failed_or_ambiguous_receipts(self):
        self.provision()
        failures = [HTTPError(cli.API, 404, KEY, {}, io.BytesIO(KEY.encode())), OSError(KEY),
                    {"returnKey": KEY}, dict(RECEIPT, returnKey=KEY), dict(RECEIPT, url=None),
                    dict(RECEIPT, revision=True), dict(RECEIPT, published=1), dict(RECEIPT, revision=2),
                    dict(RECEIPT, author="P9", url=RECEIPT["url"][:-1] + "9"),
                    dict(RECEIPT, url="https://example.org"), dict(RECEIPT, published=False, url=None),
                    b'{"author":"P9",' + json.dumps(RECEIPT).encode()[1:]]
        for count, response in enumerate(failures, 1):
            with self.subTest(case=count):
                self.response = response
                self.invoke(PUBLISH, PROFILE, fail=True)
                self.assertEqual(len(self.calls), count)
        self.response = dict(RECEIPT, revision=2)
        self.invoke(WITHDRAW, fail=True)
        self.response = dict(RECEIPT, revision=0)
        self.invoke(["status"], fail=True)
        self.assertEqual(len(self.calls), len(failures) + 2)
        self.assertEqual(self.key.read_text(), KEY)
