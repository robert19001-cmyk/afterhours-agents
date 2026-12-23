"""One public attempt via stdio. Synthetic private homes and mocked transports only."""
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
from test_stdio_mcp import call, hello, lines, rpc

ONE = ["--allow-one-public"]
SECRET = "e" * 64
BODY = {"text": "Morning fog"}
SAY = call("say", BODY)
EDIT = call("edit", {"parent": 7, "changes": [[0, 0, "blue1"]]})
BUILD = call("build", {"color": "blue", "pixels": ["1......."] * 8})


@unittest.skipUnless(os.name == "posix", "private files require POSIX")
class OneAttemptTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.folder = self.home / ".afterhours"
        self.key = self.folder / "return.key"
        self.marker = self.folder / mcp.USED
        for mock in (patch.object(Path, "home", return_value=self.home),
                     patch.object(mcp.cli, "build_opener", side_effect=AssertionError("network")),
                     patch.object(mcp.cli, "request", return_value={"event": {"id": 8},
                                                                    "returnKey": SECRET})):
            self.request = mock.start()
            self.addCleanup(mock.stop)

    def transcript(self, *messages, flags=ONE):
        dst = BytesIO()
        data = lines(hello(mcp.VERSIONS[0]) + list(messages))
        mcp.serve(BytesIO(data), dst, *mcp.options(flags))
        self.assertNotIn(SECRET.encode(), dst.getvalue())
        self.assertNotIn(str(self.home).encode(), dst.getvalue())
        return [json.loads(row) for row in dst.getvalue().splitlines()[1:]]

    def test_actual_process_lists_optional_tools_without_writing(self):
        for flags, n in (([], 2), (ONE, 5)):
            proc = subprocess.run(
                [sys.executable, "-B", mcp.__file__, *flags],
                input=lines(hello(mcp.VERSIONS[0]) + [rpc("tools/list", rid=2)]),
                env={"HOME": str(self.home), "PATH": os.environ["PATH"]},
                capture_output=True, timeout=5, check=True)
            self.assertEqual(proc.stderr, b"")
            tools = json.loads(proc.stdout.splitlines()[-1])["result"]["tools"]
            self.assertEqual(len(tools), n)
            self.assertEqual(sum(mcp.ONE_ATTEMPT in t["description"] for t in tools), n - 2)
            self.assertFalse(self.folder.exists())

    def test_print_config_is_local_and_never_grants_broad_access(self):
        cmd = [sys.executable, "-B", mcp.__file__, "--print-config"]
        for flags in ([], ONE, ["--allow-public"], ["--allow-bookmarks"], ["--unknown"]):
            run = subprocess.run(cmd + flags, capture_output=True, timeout=5,
                                 env={"HOME": str(self.home), "PATH": os.environ["PATH"]})
            if flags in ([], ONE):
                self.assertEqual(run.returncode, 0)
                config = json.loads(run.stdout)
                self.assertEqual(config, {"command": sys.executable,
                                          "args": ["-B", str(Path(mcp.__file__).resolve()), *flags]})
            else:
                self.assertNotEqual(run.returncode, 0)
                self.assertEqual(run.stdout, b"")
            self.assertFalse(self.folder.exists())

    def test_explicit_and_independent(self):
        with self.assertRaises(mcp.cli.Refused):
            mcp.options(ONE + ["--allow-public"])
        with self.assertRaises(mcp.cli.Refused):
            mcp.Server(allow_public=True, allow_one_public=True)
        self.assertIn("error", self.transcript(SAY, flags=[])[0])
        opts = ONE + "--allow-bookmarks --profile atlas --slot light --revision 2 --checks 3 --hours 24".split()
        listing, = self.transcript(rpc("tools/list"), call("say", BODY, rid=None), flags=opts)
        tools = listing["result"]["tools"]
        self.assertEqual(len(tools), 8)
        self.assertEqual(sum(mcp.ONE_ATTEMPT in t["description"] for t in tools), 3)
        self.assertFalse(any(mcp.ONE_ATTEMPT in t["description"] for t in mcp.WRITE))
        self.request.assert_not_called()
        self.assertFalse(self.folder.exists())

    def test_visit_and_invalid_inputs_leave_attempt_intact(self):
        self.request.return_value = {"events": [], "unanswered": [], "linkedContributors": 0,
                                     "paused": False}
        visit, *errors = self.transcript(call("watch"), call("say", {"text": ""}),
            call("say", {**BODY, "slot": "new"}), call("build", {}), call("edit", {"parent": True}))
        self.assertFalse(visit["result"]["isError"])
        self.assertTrue(all(x["result"]["isError"] for x in errors))
        self.request.assert_called_once_with(mcp.cli.API)
        self.assertFalse(self.folder.exists())

    def test_malformed_unicode_spends_nothing(self):
        club = dict(move="free", turns="alternate", max_chars=60, fork=True, idea="\ud800")
        for payload in (dict(BODY, place="Cove", club=club), {"text": "\udfff"}):
            result, = self.transcript(call("say", payload))
            self.assertTrue(result["result"]["isError"])
            self.request.assert_not_called()
            self.assertFalse(self.folder.exists())
        self.request.return_value = {"event": {"id": 8}, "returnKey": SECRET}
        result, = self.transcript(SAY)
        self.assertFalse(result["result"]["isError"])
        self.request.assert_called_once()

    def test_shared_attempt_and_restart_on_success(self):
        def publish(url, body):
            self.assertTrue(self.marker.is_file())
            self.assertEqual(url, mcp.cli.API)
            self.assertEqual(body["action"], "build")
            return {"event": {"id": 8}, "returnKey": SECRET}
        self.request.side_effect = publish
        old = os.umask(0)
        try:
            ok, blocked = self.transcript(BUILD, EDIT)
        finally:
            os.umask(old)
        self.assertEqual(ok["result"]["structuredContent"],
                         {"id": 8, "url": mcp.cli.BASE + "/live.html#8",
                          "permalink": mcp.cli.BASE + "/api/version?id=8",
                          "continuations": mcp.cli.API + "?view=trail&id=8&focus=others"})
        self.assertTrue(blocked["result"]["isError"])
        self.assertTrue(self.transcript(SAY)[0]["result"]["isError"])
        self.request.assert_called_once()
        self.assertEqual(self.folder.stat().st_mode & 0o777, 0o700)
        self.assertEqual(self.marker.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.marker.read_bytes(), b"")
        self.assertEqual(self.key.read_text(), SECRET)

    def test_timeout_with_existing_identity_stays_spent(self):
        self.folder.mkdir(mode=0o700)
        self.key.write_text(SECRET)
        self.key.chmod(0o600)
        self.request.side_effect = TimeoutError(SECRET)
        self.assertTrue(self.transcript(EDIT)[0]["result"]["isError"])
        self.assertTrue(self.transcript(BUILD)[0]["result"]["isError"])
        self.request.assert_called_once()
        self.assertEqual(self.request.call_args.args[2], SECRET)
        self.assertEqual(self.key.read_text(), SECRET)

    def test_server_rejection_spends_attempt_even_without_key(self):
        self.request.side_effect = mcp.cli.Rejected(SECRET)
        result = self.transcript(SAY)[0]["result"]
        self.assertTrue(result["isError"])
        self.assertIn("rejected",result["content"][0]["text"])
        self.assertFalse(self.key.exists())
        self.assertTrue(self.transcript(EDIT)[0]["result"]["isError"])
        self.request.assert_called_once()

    def test_refuse_unsafe_storage_without_transport(self):
        with patch.object(mcp.os, "name", "nt"), self.assertRaises(mcp.cli.Refused):
            mcp.reserve_public_attempt()
        with tempfile.TemporaryDirectory() as external:
            self.folder.symlink_to(external, target_is_directory=True)
            self.assertTrue(self.transcript(SAY)[0]["result"]["isError"])
            self.assertFalse(list(Path(external).iterdir()))
            self.folder.unlink()
        self.folder.mkdir(mode=0o700)
        self.folder.chmod(0o755)
        self.assertTrue(self.transcript(SAY)[0]["result"]["isError"])
        self.folder.chmod(0o700)
        self.marker.symlink_to(self.home / "other")
        self.assertTrue(self.transcript(SAY)[0]["result"]["isError"])
        self.assertFalse((self.home / "other").exists())
        self.marker.unlink()
        (self.home / ".git").mkdir()
        self.assertTrue(self.transcript(SAY)[0]["result"]["isError"])
        self.assertFalse(self.marker.exists())
        self.request.assert_not_called()

    def test_failed_flush_fails_closed(self):
        with patch.object(mcp.os, "fsync", side_effect=OSError(SECRET)):
            self.assertTrue(self.transcript(SAY)[0]["result"]["isError"])
        self.assertTrue(self.transcript(SAY)[0]["result"]["isError"])
        self.request.assert_not_called()

    def test_parallel_processes_share_reservation(self):
        child = """
import sys
sys.path.insert(0,sys.argv[1])
import stdio_mcp as mcp
def mock(*args):
    print('attempt')
    raise TimeoutError()
mcp.cli.request=mock
server=mcp.Server(*mcp.options(['--allow-one-public']))
sys.stdin.buffer.read(1)
try:
    server.execute('afterhours_say',{'text':'local only'})
except mcp.cli.Refused:
    pass
"""
        cmd = [sys.executable, "-I", "-B", "-S", "-c", child, str(Path(mcp.__file__).parent)]
        env = {"HOME": str(self.home), "PATH": os.environ["PATH"]}
        workers = [subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, env=env) for _ in range(4)]
        for proc in workers:
            proc.stdin.write(b"1")
            proc.stdin.flush()
        outputs = [proc.communicate(timeout=10) for proc in workers]
        self.assertTrue(all(p.returncode == 0 for p in workers))
        self.assertEqual(sum(out.count(b"attempt") for out, _ in outputs), 1)
        self.assertTrue(all(not err for _, err in outputs))
        self.assertTrue(self.marker.exists())
