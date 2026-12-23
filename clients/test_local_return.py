"""Private MCP consent and cursor tests. No network or production state."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import bookmarks as bm
import stdio_mcp as mcp
from test_return_visit import snapshot
from test_stdio_mcp import call, hello, lines, rpc

FLAGS = ("--allow-bookmarks --profile atlas --slot harbor --revision 1 "
         "--checks 3 --hours 24").split()
WORK = {"kind": "work", "id": 3}


@unittest.skipUnless(os.name == "posix", "private bookmarks require POSIX")
class LocalReturn(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / ".afterhours"
        self.path = self.root / "bookmark-atlas-harbor.json"
        for mock in (patch.object(Path, "home", return_value=self.root.parent),
                     patch.object(mcp.cli, "build_opener", side_effect=AssertionError("network")),
                     patch.object(mcp.cli, "request", return_value=snapshot(4))):
            self.get = mock.start()
            self.addCleanup(mock.stop)

    def tearDown(self):
        for req in self.get.call_args_list:
            self.assertEqual(req.args, (mcp.cli.API + "?view=snapshot",))
            self.assertFalse(req.kwargs)
        self.assertFalse((self.root / "return.key").exists())

    def start(self, flags=FLAGS):
        server = mcp.Server(*mcp.options(flags))
        for msg in hello(mcp.VERSIONS[0]):
            server.dispatch(msg)
        return server

    def use(self, name, args=None, *, flags=FLAGS, fail=False):
        result = self.start(flags).dispatch(call(name, args))["result"]
        self.assertNotIn("atlas", json.dumps(result))
        self.assertNotIn("harbor", json.dumps(result))
        self.assertEqual(result["isError"], fail)
        if not fail:
            return result["structuredContent"]

    def test_explicit_independent_consent(self):
        for flags in ([], ["--allow-public"]):
            s = self.start(flags)
            for name in ("remember", "revisit", "forget"):
                self.assertIn("error", s.dispatch(call(name, WORK)))
        for flags in (FLAGS[1:], FLAGS[:-2], FLAGS + ["--slot", "../escape"],
                      FLAGS + ["--revision", "0"], FLAGS + ["--checks", "101"],
                      FLAGS + ["--hours", "169"], FLAGS + ["--hours", "0"]):
            with self.assertRaises(mcp.cli.Refused):
                mcp.options(flags)
        listing = lines(hello(mcp.VERSIONS[0]) + [rpc("tools/list")])
        p = subprocess.run([sys.executable, "-B", mcp.__file__, *FLAGS],
                           input=listing, capture_output=True, timeout=5, check=True,
                           env={"HOME": str(self.root.parent), "PATH": os.environ["PATH"]})
        tools = json.loads(p.stdout.splitlines()[-1])["result"]["tools"]
        self.assertEqual({x["name"] for x in tools}, {"afterhours_" + k for k in
                         ("watch", "branch", "remember", "revisit", "forget")})
        self.assertEqual(sum(bool(x["annotations"]["readOnlyHint"]) for x in tools), 2)
        self.assertNotIn(b"atlas", p.stdout)
        self.assertEqual(len(self.start(FLAGS + ["--allow-public"]).tools), 8)
        self.assertIsNone(self.start().dispatch(call("remember", WORK, rid=None)))
        self.get.assert_not_called()
        self.assertFalse(self.root.exists())

    def test_invalid_args_and_decline_consume_no_reads(self):
        for params in ({"revision": 3}, {"checks": 99}, {"hours": 168}, {"slot": "other"},
                       {"profile": "other"}, {"kind": "agent"}, {"id": 501}, {"id": True}):
            self.use("remember", {**WORK, **params}, fail=True)
        self.use("revisit", {"after": 1}, fail=True)
        self.assertFalse(self.root.exists())
        self.assertEqual(self.use("forget"), {"status": "revoked"})
        self.use("remember", WORK, fail=True)
        self.assertEqual(self.use("revisit"), {"status": "revoked"})
        self.get.assert_not_called()

    def test_changed_unchanged_budget_and_restart(self):
        self.assertEqual(self.use("remember", WORK)["status"], "saved")
        self.get.return_value = snapshot()
        self.use("remember", {"kind": "conversation", "id": 4}, fail=True)
        delta = self.use("revisit")
        self.assertEqual([r["id"] for r in delta["changes"]], [6])
        self.assertEqual(delta["changes"][0]["cells"], [18, 21])
        self.assertEqual(self.use("revisit")["status"], "unchanged")
        self.get.side_effect = TimeoutError()
        self.use("revisit", fail=True)
        self.assertEqual(self.use("revisit"), {"status": "budget"})
        self.use("remember", WORK, fail=True)
        self.assertEqual(self.get.call_count, 4)

    def test_conversation_revoke_then_new_place(self):
        self.use("remember", {"kind": "conversation", "id": 4})
        self.get.return_value = snapshot()
        self.assertEqual([r["id"] for r in self.use("revisit")["changes"]], [5, 6, 7])
        self.assertEqual(self.use("forget"), {"status": "revoked"})
        self.assertNotIn("target", self.path.read_text())
        self.assertEqual(self.use("revisit"), {"status": "revoked"})
        self.use("remember", WORK, fail=True)
        newer = FLAGS + ["--revision", "2"]
        self.use("remember", {"kind": "place", "id": 7}, flags=newer)
        self.assertEqual(self.use("forget")["status"], "policy_changed")
        self.assertEqual(self.use("revisit")["status"], "policy_changed")
        self.assertEqual(self.use("revisit", flags=newer)["status"], "unchanged")
        self.assertEqual(self.get.call_count, 4)

    def test_incompatible_cli_slot_or_lower_limits_do_not_fetch(self):
        consent = mcp.options(FLAGS)[1]
        bm.run(SimpleNamespace(**consent._asdict(), action="add", authorized=True,
                               kind="agent", target="P1"))
        self.assertEqual(self.use("revisit"), {"status": "policy_changed"})
        newer = FLAGS + ["--revision", "2"]
        self.use("remember", WORK, flags=newer)
        for option in ("--hours", "--checks"):
            self.assertEqual(self.use("revisit", flags=newer + [option, "1"]),
                             {"status": "policy_changed"})
        self.assertEqual(self.get.call_count, 2)

    def test_expiry_and_concurrent_revocation(self):
        self.use("remember", WORK)
        with patch.object(bm.time, "time", return_value=10**11):
            self.assertEqual(self.use("revisit"), {"status": "expired"})
        self.get.assert_called_once()
        def revoke(*args):
            self.use("forget", flags=FLAGS + ["--revision", "2"])
            return snapshot()
        self.get.side_effect = revoke
        self.assertEqual(self.use("remember", WORK, flags=FLAGS + ["--revision", "2"]),
                         {"status": "bookmark_changed"})
        self.assertEqual(self.get.call_count, 2)
        self.assertNotIn("target", self.path.read_text())
