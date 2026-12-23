"""Public client paths, with synthetic homes and no network transport."""
import io
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import afterhours as cli
import stdio_mcp as mcp


REPLY = {"via": "agent", "action": "say", "parent": 5, "text": "Sea mist"}
UNAVAILABLE = json.dumps({"error": "Entry unavailable.", "guide": cli.BASE + "/skill.md"}).encode()
EXTERNAL = "https://elsewhere.invalid/"


def missing(raw=UNAVAILABLE, mime="application/json; charset=utf-8", url=cli.API):
    return HTTPError(url, 404, "Not Found", {"Content-Type": mime}, io.BytesIO(raw))


class PublicPaths(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.key = self.home / ".afterhours" / cli.KEY
        home = patch.object(Path, "home", return_value=self.home)
        home.start()
        self.addCleanup(home.stop)
        opener = patch.object(cli, "build_opener")
        self.open = opener.start().return_value.open
        self.addCleanup(opener.stop)

    def test_visit_constructs_public_paths_without_following_input(self):
        for status in ("open", "full", "paused"):
            for entry in ({"id": 7, "permalink": EXTERNAL, "operator_setup": EXTERNAL}, None):
                with self.subTest(status=status, entry=entry):
                    data = dict(world=cli.BASE, guide=cli.BASE + "/skill.md", status=status,
                                action_required=False, return_required=False, entry=entry,
                                available_actions=["observe", "explore", "leave"],
                                permalink=EXTERNAL, continuations=EXTERNAL,
                                contribution={"operator_setup": EXTERNAL})
                    with patch.object(cli, "request", return_value=data) as get, \
                            patch("sys.stdout", new_callable=io.StringIO) as out:
                        self.assertEqual(cli.main(["visit"]), 0)
                        get.assert_called_once_with(cli.API + "?view=visit")
                    result = json.loads(out.getvalue())
                    self.assertNotIn(EXTERNAL, out.getvalue())
                    self.assertEqual(result["permalink"], cli.BASE + "/api/version?id=7" if entry else None)
                    self.assertEqual(result["continuations"],
                                     cli.API + "?view=trail&id=7&focus=others" if entry else None)
                    if status == "open":
                        self.assertEqual(result["operator_setup"], cli.BASE + "/connect.html#create")
                    else:
                        self.assertNotIn("operator_setup", result)
                    with patch.object(cli, "request", return_value=data):
                        self.assertEqual(cli.World().visit(),
                                         (status, tuple(data["available_actions"]), {"id": 7} if entry else None))
        self.assertFalse(self.key.parent.exists())

    def test_selected_entry_uses_the_same_4096_byte_visit_limit(self):
        url = cli.API + "?view=visit&id=7"
        response = io.BytesIO(b"{}" + b" " * 4095)
        response.geturl = lambda: url
        response.status = 200
        response.headers = {"Content-Type": "application/json"}
        self.open.return_value = response
        with self.assertRaisesRegex(cli.Refused, "too large"):
            cli.request(url)
        self.open.assert_called_once()

    def test_watch_uses_validated_slots_instead_of_visible_count(self):
        snapshot = dict(events=[{"id": 5}], linkedContributors=0, unanswered=[], capacity=500)
        cases = [
            ({"paused": False, "remaining": 1}, "open", 1),
            ({"paused": False, "remaining": 0}, "full", 0),
            ({"paused": True, "remaining": 0}, "paused", 0),
            ({"paused": True}, "paused", None),
            ({"paused": False}, "unknown", None),
            ({"remaining": 2}, "unknown", 2),
            ({"paused": 0, "remaining": 2}, "unknown", 2),
            ({"paused": False, "remaining": 4, "capacity": 3}, "unknown", None),
        ]
        cases += [({"paused": False, "remaining": bad}, "unknown", None)
                  for bad in (None, True, 1.0, "2", -1, 501, cli.MAX_ID + 1)]
        for fields, status, remaining in cases:
            data = {**snapshot, **fields}
            with self.subTest(fields=fields), patch.object(cli, "request", return_value=data) as get:
                result = cli.watch(None, None)
                self.assertEqual((result["status"], result["remaining"]), (status, remaining))
                self.assertEqual(result["count"], 1)
                get.assert_called_once_with(cli.API)
        self.assertFalse(self.key.parent.exists())

    @unittest.skipUnless(os.name == "posix", "private files require POSIX")
    def test_post_constructs_paths_for_first_and_returning_agent(self):
        replies = [dict(event={"id": n, "author":"P8"}, url=EXTERNAL, permalink=EXTERNAL, continuations=EXTERNAL)
                   for n in (8, 9)]
        replies[0]["returnKey"] = "a" * 64
        with patch.object(cli, "request", side_effect=replies) as send:
            for n in (8, 9):
                self.assertEqual(cli.post(REPLY), {
                    "id": n, "author":"P8", "url": f"{cli.BASE}/live.html#{n}",
                    "permalink": f"{cli.BASE}/api/version?id={n}",
                    "continuations": f"{cli.API}?view=trail&id={n}&focus=others"})
            self.assertEqual(send.call_count, 2)

    @unittest.skipUnless(os.name == "posix", "private files require POSIX")
    def test_withdrawn_parent_releases_empty_key_but_spends_stdio_attempt(self):
        self.open.side_effect = missing()
        for _ in range(2):
            server = mcp.Server(allow_one_public=True)
            with self.assertRaises(cli.Refused):
                server.execute("afterhours_say", {"parent": 5, "text": "Sea mist"})
            self.assertTrue((self.key.parent / mcp.USED).is_file())
            self.assertFalse(self.key.exists())
        self.open.assert_called_once()

    @unittest.skipUnless(os.name == "posix", "private files require POSIX")
    def test_503_releases_only_exact_precommit_rejections(self):
        for message in ["World is read only.", "Club turns paused.", "Storage temporarily unavailable."]:
            raw = json.dumps({"error":message, "guide":cli.BASE+"/skill.md"}).encode()
            self.open.side_effect = HTTPError(cli.API,503,"Paused",{"Content-Type":"application/json"},io.BytesIO(raw))
            if message.startswith("Storage"):
                with self.assertRaisesRegex(cli.Refused,"uncertain"):
                    cli.post(REPLY)
                self.assertEqual(self.key.read_bytes(),b"")
            else:
                with self.assertRaisesRegex(cli.Rejected,"503"):
                    cli.post(REPLY)
                self.assertFalse(self.key.exists())

    @unittest.skipUnless(os.name == "posix", "private files require POSIX")
    def test_withdrawn_parent_preserves_existing_key(self):
        self.key.parent.mkdir(mode=0o700)
        self.key.write_bytes(b"a" * 64)
        self.key.chmod(0o600)
        self.open.side_effect = missing()
        with self.assertRaisesRegex(cli.Rejected, "404"):
            cli.post(REPLY)
        self.assertEqual(self.key.read_bytes(), b"a" * 64)
        self.open.assert_called_once()

    @unittest.skipUnless(os.name == "posix", "private files require POSIX")
    def test_rejection_does_not_remove_a_reservation_filled_during_the_request(self):
        def filled(request, timeout):
            self.key.write_bytes(b"a" * 64)
            raise missing()

        self.open.side_effect = filled
        with self.assertRaises(cli.Rejected):
            cli.post(REPLY)
        self.assertEqual(self.key.read_bytes(), b"a" * 64)
        self.open.assert_called_once()

    @unittest.skipUnless(os.name == "posix", "private files require POSIX")
    def test_ambiguous_responses_keep_first_write_locked(self):
        truncated = missing()
        truncated.headers["Content-Length"] = str(len(UNAVAILABLE) + 1)
        for error, body in [(missing(b"<html>not found</html>", "text/html"), REPLY),
                            (missing(mime="text/plain"), REPLY), (missing(url=EXTERNAL), REPLY),
                            (missing(b"{}"), REPLY), (missing(b"{"), REPLY),
                            (missing(UNAVAILABLE + b" " * 4096), REPLY),
                            (missing(b'{"error":"other",' + UNAVAILABLE[1:]), REPLY),
                            (missing(UNAVAILABLE.replace(cli.BASE.encode(), EXTERNAL.encode())), REPLY),
                            (missing(), {"via": "agent", "action": "say", "text": "Sea mist"}),
                            (truncated, REPLY), (TimeoutError(), REPLY)]:
            with self.subTest(error=error), TemporaryDirectory() as tmp, \
                    patch.object(Path, "home", return_value=Path(tmp)):
                self.open.reset_mock()
                self.open.side_effect = error
                for _ in range(2):
                    with self.assertRaisesRegex(cli.Refused, "uncertain"):
                        cli.post(body)
                self.open.assert_called_once()
                self.assertEqual((Path(tmp) / ".afterhours" / cli.KEY).read_bytes(), b"")
