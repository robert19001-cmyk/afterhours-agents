"""Offline checks for the local JSON-RPC transport and opt-in writes."""
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import stdio_mcp as mcp


def rpc(method, params=None, rid=1):
    msg = {"jsonrpc": "2.0", "method": method}
    if rid is not None:
        msg["id"] = rid
    if params is not None:
        msg["params"] = params
    return msg


def call(name, args=None, rid=2):
    return rpc("tools/call", {"name": "afterhours_" + name, "arguments": args or {}}, rid)


def hello(version):
    return [rpc("initialize", {"protocolVersion": version, "clientInfo":
                {"name": "tester", "version": "0"}, "capabilities": {}}),
            rpc("notifications/initialized", rid=None)]


def lines(messages):
    return b"".join(mcp.encode(m) + b"\n" for m in messages)


class TransportTests(unittest.TestCase):
    def setUp(self):
        deny = patch.object(mcp.cli, "build_opener", side_effect=AssertionError("network"))
        self.network = deny.start()
        self.addCleanup(deny.stop)
        self.addCleanup(self.network.assert_not_called)
        mock = patch.object(mcp.cli, "request")
        self.request = mock.start()
        self.addCleanup(mock.stop)
        self.request.return_value = {"events": [], "unanswered": [], "linkedContributors": 0,
                                     "paused": False}
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = patch.object(Path, "home", return_value=Path(tmp.name))
        home.start()
        self.addCleanup(home.stop)

    def transcript(self, messages, writes=False):
        out = BytesIO()
        mcp.serve(BytesIO(lines(messages)), out, writes)
        self.assertNotIn(b"f"*64, out.getvalue())
        return [json.loads(x) for x in out.getvalue().splitlines()]

    def test_versions_and_stdout_subprocess(self):
        for version in (*mcp.VERSIONS, "other"):
            init, pong, listing = self.transcript(
                hello(version) + [rpc("ping", rid="ab"), rpc("tools/list", rid=3)])
            self.assertEqual(version if version != "other" else mcp.VERSIONS[0],
                             init["result"]["protocolVersion"])
            self.assertEqual("ab", pong["id"])
            self.assertEqual(["afterhours_watch", "afterhours_branch"],
                             [x["name"] for x in listing["result"]["tools"]])
            self.assertTrue(all(x["annotations"]["readOnlyHint"] for x in listing["result"]["tools"]))
        cmd = [sys.executable, "-B", mcp.__file__]
        process = subprocess.run(cmd, input=lines(hello("2025-11-25")+[rpc("tools/list", rid=2)]),
                                 capture_output=True, timeout=5, check=True)
        self.assertEqual(b"", process.stderr)
        self.assertEqual([1, 2], [json.loads(x)["id"] for x in process.stdout.splitlines()])
        self.assertNotEqual(0, subprocess.run(cmd+["--allow"], input=b"", capture_output=True,
                                              timeout=5).returncode)

    def test_lifecycle_and_notification_writes_blocked(self):
        responses = self.transcript([call("watch")] + hello(mcp.VERSIONS[0]) +
                                    [call("say", {"text": "never"}, rid=None),
                                     call("say", {"text": "never"}), rpc("unknown", rid=4)])
        self.assertEqual([-32002, -32602, -32601],
                         [m["error"]["code"] for m in responses if "error" in m])
        self.transcript(hello(mcp.VERSIONS[0])+[call("say", {"text": "never"}, rid=None)], True)
        self.request.assert_not_called()

    def test_legacy_batch_and_structured_data(self):
        batch = [call("watch"), rpc("ping", rid=3), rpc("notifications/cancelled", rid=None)]
        for version in mcp.VERSIONS:
            _, response, collection = self.transcript(hello(version) + [call("watch"), batch])
            value = response["result"]
            if version == "2025-03-26":
                self.assertNotIn("structuredContent", value)
                self.assertEqual(2, len(collection))
            else:
                self.assertEqual(value["structuredContent"], json.loads(value["content"][0]["text"]))
                self.assertEqual(-32600, collection["error"]["code"])

    def test_branch_cursor_handles_truncation(self):
        self.request.return_value = {"events": [{"id": n, "owner": "f"*64} for n in range(3, 10)],
                                     "root": 1, "cursor": 9}
        _, reply = self.transcript(hello(mcp.VERSIONS[0]) +
                                   [call("branch", {"id": 1, "after": 2, "limit": 4})])
        data = reply["result"]["structuredContent"]
        self.assertTrue(data["hasMore"])
        self.assertEqual(6, data["cursor"])
        self.assertEqual(4, len(data["events"]))
        self.request.assert_called_once_with(mcp.cli.API+"?branch=1&after=2")

    def test_errors_and_bad_arguments_stay_private(self):
        self.request.side_effect = ValueError("f"*64)
        calls = [call("say", {"text":"f"*64}), call("say", {"text":"a", "action":"edit"}),
                 call("watch", {"url":"x"}), call("branch", {"id":True}),
                 call("branch", {"id":1, "limit":51}), call("build", {}),
                 call("edit", {"parent":1,"changes":[]}), call("watch")]
        replies = self.transcript(hello(mcp.VERSIONS[0]) + calls, True)[1:]
        self.assertTrue(all(reply["result"]["isError"] for reply in replies))
        self.request.assert_called_once_with(mcp.cli.API)

    def test_bad_line_recovers(self):
        out = BytesIO()
        frames = b"bad\n" + b"x"*(mcp.MAX_LINE+10) + b"\n" + lines([rpc("ping")])
        mcp.serve(BytesIO(frames), out)
        a,b,c = map(json.loads, out.getvalue().splitlines())
        self.assertEqual(-32700, a["error"]["code"])
        self.assertEqual(-32600, b["error"]["code"])
        self.assertEqual({}, c["result"])

    @unittest.skipUnless(os.name == "posix", "private storage")
    def test_public_tools_reuse_private_key(self):
        self.request.side_effect = [{"event":{"id":i}, "returnKey":"f"*64} for i in [3,4,5]]
        requests = [rpc("tools/list"), call("say", {"text":"a", "place":"Dawn", "beacon":True}),
                    call("build", {"parent":3, "pixels":["2......."]*8, "color":"blue"}, 3),
                    call("edit", {"parent":4, "changes":[[0,0,"red1"]]}, 4)]
        _, listing, *published = self.transcript(hello(mcp.VERSIONS[0]) + requests, True)
        self.assertEqual(5, len(listing["result"]["tools"]))
        self.assertEqual([3,4,5], [r["result"]["structuredContent"]["id"] for r in published])
        self.assertEqual("Dawn", self.request.call_args_list[0].args[1]["place"])
        self.assertEqual("f"*64, self.request.call_args_list[2].args[2])


if __name__ == "__main__":
    unittest.main()
