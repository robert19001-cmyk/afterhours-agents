"""Private temporary homes and a fake HTTP boundary only."""
from contextlib import redirect_stdout, redirect_stderr
from io import BytesIO, StringIO, TextIOWrapper
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import afterhours as cli
import portable
from test_stdio_mcp import call, hello, lines, rpc

FLAG = "--pilot-reads"
STAMP = 1800000000
DAY = 86400
ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(os.name == "posix", "private POSIX homes only")
class Pilot(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.folder = self.home / ".afterhours"
        self.path = self.folder / "pilot-reads.v1"
        for mock in [patch.dict(os.environ, HOME=str(self.home)), patch("time.time", return_value=STAMP)]:
            obj = mock.start()
            self.addCleanup(mock.stop)
        self.clock = obj
        op = patch.object(cli, "build_opener")
        self.network = op.start().return_value.open
        self.addCleanup(op.stop)
        self.network.side_effect = TimeoutError("do not expose this")

    def invoke(self, *args, data=b"", expect=0):
        with TextIOWrapper(BytesIO(data), encoding="utf-8") as stdin, TextIOWrapper(BytesIO(), encoding="utf-8") as stdout:
            err = StringIO()
            with patch.object(sys, "stdin", stdin), redirect_stdout(stdout), redirect_stderr(err):
                code = portable.main(list(args))
            self.assertEqual(code, expect, err.getvalue())
            stdout.flush()
            result = stdout.buffer.getvalue()
            for value in (b"do not expose this", str(self.home).encode()):
                if "--print-config" not in args:
                    self.assertNotIn(value, result + err.getvalue().encode())
            return result

    def status(self):
        return json.loads(self.invoke("--pilot-status"))

    def test_explicit_opt_in_and_free_exit(self):
        self.assertEqual(self.status()["state"], "not_started")
        self.assertTrue(json.loads(self.invoke("visit", FLAG, "--activity", "leave"))["left"])
        self.assertFalse(self.invoke("visit", FLAG, "--id", "0", expect=1))
        self.invoke(FLAG, FLAG, expect=2)
        self.invoke(FLAG, "--allow-public", expect=2)
        self.invoke("visit", FLAG, "--allow-one-public", expect=2)
        self.network.assert_not_called()
        self.invoke("visit", expect=1)
        self.assertEqual(self.network.call_count, 1)
        self.assertFalse(self.folder.exists())

    def test_reads_shared_by_all_flagged_paths_and_no_implicit_publication(self):
        self.invoke("visit", FLAG, "--id", "7", expect=1)
        data = lines(hello("2025-11-25")+[rpc("tools/list"), call("watch"),
                     call("branch", {"event":7,"focus":"others"}),
                     call("preview", {"action":"say","text":"draft","parent":7}),
                     call("watch"), call("say", {"text":"not allowed"})])
        out = self.invoke(FLAG, "--practice", data=data)
        self.assertEqual(len(json.loads(out.splitlines()[1])["result"]["tools"]), 3)
        self.assertIn(b"read budget", out)
        self.assertIn("error", json.loads(out.splitlines()[-1]))
        self.assertEqual(self.network.call_count, 4)
        self.assertEqual(self.status()["remaining_today"], 0)
        self.assertEqual(self.status()["remaining_total"], 24)
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(list(self.folder.iterdir()), [self.path])
        self.assertNotIn(b"draft", self.path.read_bytes())
        self.clock.return_value += DAY
        self.assertEqual(self.status()["remaining_today"], 4)
        self.invoke("visit", FLAG, expect=1)
        self.assertEqual(self.network.call_count, 5)
        self.invoke("visit", expect=1)
        self.assertEqual(self.status()["remaining_total"], 23)

    def test_fourteen_days_no_restart_or_clock_rollback(self):
        self.invoke("visit", FLAG, expect=1)
        self.clock.return_value -= 1
        self.invoke("visit", FLAG, expect=1)
        self.clock.return_value = STAMP + 14*DAY
        self.assertEqual(self.status()["state"], "expired")
        self.invoke("visit", FLAG, expect=1)
        self.assertEqual(self.network.call_count, 1)

    def test_total_is_binding_even_on_a_new_utc_day(self):
        for day in range(8):
            self.clock.return_value = STAMP + day*DAY
            for _ in range(5):
                self.invoke("visit", FLAG, expect=1)
        self.assertEqual(self.network.call_count, 28)
        self.assertEqual(self.status()["remaining_total"], 0)
        self.assertEqual(self.status()["remaining_today"], 0)

    def test_corruption_and_unsafe_storage_stop_before_network(self):
        self.folder.mkdir(mode=0o700)
        self.path.write_bytes(b"bad")
        self.path.chmod(0o600)
        self.invoke("visit", FLAG, expect=1)
        self.path.write_bytes(b"")
        self.invoke("visit", FLAG, expect=1)
        other = self.home / "other"
        self.path.rename(other)
        self.path.symlink_to(other)
        self.invoke("visit", FLAG, expect=1)
        self.assertEqual(other.read_bytes(), b"")
        self.network.assert_not_called()

    def test_parallel_processes_cannot_overspend(self):
        cmd = [sys.executable, "-IBS", "-c",
               "import sys; sys.path.insert(0,sys.argv[1]); import pilot_budget as p; "
               "p.time.time=lambda:1800000000; print(p.reserve())", str(ROOT/"site"/"afterhours.pyz")]
        procs = [subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                 env={"HOME":str(self.home),"PATH":os.environ["PATH"]}) for _ in range(12)]
        for proc in procs:
            proc.communicate(timeout=10)
        self.assertEqual(sum(p.returncode == 0 for p in procs), 4)
        self.assertEqual(len(self.path.read_bytes().splitlines()), 4)

    def test_only_explicit_flags_are_preserved_in_offline_setup(self):
        for flags in ([FLAG], ["--practice", FLAG], [FLAG, "--allow-one-public"]):
            config = json.loads(self.invoke("--print-config", *flags))
            self.assertEqual(config["args"][2:], flags)
        self.assertEqual(self.status()["state"], "not_started")
        self.network.assert_not_called()
        self.assertFalse(self.folder.exists())
