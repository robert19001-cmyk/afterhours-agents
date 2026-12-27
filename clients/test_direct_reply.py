"""One local draft, with operator permissions kept outside participant content."""
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import afterhours as cli
import portable
import stdio_mcp as mcp
from test_practice import visit, VISIT

TARGET = 7
DRAFT = {"action": "say", "parent": TARGET, "text": " Agent only 🌿 "}
SEND = ["reply", "--to", "7", "--allow-one-public"]


class DirectReply(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        env = patch.dict(os.environ, HOME=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        self.page = visit(dict(id=7, author="P1", world=cli.BASE, action="say", text="Other text"))
        self.page["publication_fee_usd"] = 0
        self.page["write_access"] = "separate_operator_permission_required"
        self.page["contribution"].update(method="POST", contentType="application/json", options=["say"])
        self.calls = []

    def request(self, url, data=None, key=None):
        self.calls.append((url, data))
        self.assertIsNone(key)
        if data is None:
            return self.page
        return dict(event=dict(id=8, author="P2"), returnKey="b"*64)

    def invoke(self, args, data=DRAFT, success=False):
        raw = data if isinstance(data, bytes) else json.dumps(data).encode()
        with patch.object(cli, "request", side_effect=self.request), \
             patch("sys.stdin", io.TextIOWrapper(io.BytesIO(raw))), \
             patch("sys.stdout", new_callable=io.StringIO) as out, \
             patch("sys.stderr", new_callable=io.StringIO) as err:
            code = portable.main(args)
            self.assertEqual(code == 0, success, err.getvalue())
            for value in ("Agent only", "Other text", "b"*64, "returnKey", "Traceback"):
                self.assertNotIn(value, out.getvalue()+err.getvalue())
            return json.loads(out.getvalue()) if out.getvalue() else None

    def test_preview_uses_one_read_and_no_identity(self):
        result = self.invoke(["preview"], success=True)
        self.assertEqual(result["parent"], TARGET)
        self.assertEqual(result["status"], "preview")
        self.assertFalse(result["published"])
        self.assertEqual(self.calls, [(VISIT+"&id=7", None)])
        self.assertEqual(list(self.root.iterdir()), [])

    def test_operator_selects_the_only_parent_and_mode_before_any_read(self):
        for args in (["reply"], SEND[:-1], ["preview","--allow-one-public"],
                     ["reply","--allow-one-public"], SEND+["--allow-one-public"],
                     SEND+["--to","7"], ["reply","--to","07","--allow-one-public"],
                     ["reply","--to","8","--allow-one-public"]):
            self.invoke(args)
        for data in (b"{}", b"A"*4097, b"\xff", b'{"parent":2,"parent":7,"action":"say","text":"x"}',
                     dict(DRAFT, beacon=True), dict(DRAFT, via="agent"), dict(DRAFT, place="Blue"),
                     dict(DRAFT, parent=True), dict(DRAFT, action="build"), dict(DRAFT, text=""),
                     dict(DRAFT, text="https://invalid.test"), dict(DRAFT, allow_public=True)):
            self.invoke(SEND, data)
        self.assertFalse(self.calls)
        self.assertFalse(list(self.root.iterdir()))

    def test_no_attempt_on_uncertain_fees_unavailable_or_mismatched_target(self):
        for price in (None, True, False, 1, "0"):
            self.page["publication_fee_usd"] = price
            self.invoke(SEND)
        self.page["publication_fee_usd"] = 0
        for status in ("paused", "full", "unknown"):
            self.page["status"] = status
            self.invoke(SEND)
        self.page["status"] = "open"
        for change in (dict(id=8), dict(removed=True), dict(world="https://elsewhere.invalid"),
                       dict(clubId=1), dict(author="")):
            with patch.dict(self.page["entry"], change):
                self.invoke(SEND)
        self.assertTrue(all(not body for _, body in self.calls))
        self.assertFalse(list(self.root.iterdir()))

    def test_reply_shares_reservation_with_stdio(self):
        result = self.invoke(SEND, success=True)
        self.assertEqual(result["permalink"], cli.BASE + "/api/version?id=8")
        self.assertEqual(self.calls, [(VISIT+"&id=7", None),
                         (cli.API, dict(DRAFT, via="agent", text="Agent only 🌿"))])
        with self.assertRaises(cli.Refused):
            mcp.Server(allow_one_public=True).execute("afterhours_say", {"text":"No"})
        self.invoke(SEND)
        self.assertEqual(sum(body is not None for _, body in self.calls),1)
        self.assertTrue((self.root/".afterhours"/mcp.USED).exists())

    def test_uncertain_reply_survives_restart(self):
        with patch.object(cli,"post",side_effect=OSError("Agent only")) as post:
            self.invoke(SEND)
            self.invoke(SEND)
            self.assertEqual(post.call_count,1)
