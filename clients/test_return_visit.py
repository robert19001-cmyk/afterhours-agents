"""One real CLI per simulated visit. All HTTP transports are replaced before use."""
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import return_visit as visit

FIXTURE = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "lantern.json"
ARM = "arm 4 --profile atlas --revision 1 --author P8 --checks 7 --authorized"
CHECK = "check --profile atlas --revision 1"
PRIVATE = "f" * 64


def snapshot(stop=7, hidden=()):
    world = json.loads(FIXTURE.read_text(encoding="utf-8"))
    rows = [e for e in world["events"] if e["id"] <= stop and e["id"] not in hidden]
    heads = {e.get("tile", e["id"]): e["id"] for e in rows if "pixels" in e}
    return dict(world, events=rows, tileHeads=list(heads.values()), remaining=500-stop)


class VisitTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.folder = self.home / ".afterhours"
        self.path = self.folder / "watch-atlas.json"
        home = patch.object(Path, "home", return_value=self.home)
        home.start()
        self.addCleanup(home.stop)
        transport = patch.object(visit.cli, "build_opener")
        self.network = transport.start().return_value.open
        self.addCleanup(transport.stop)
        self.world = snapshot()

        def respond(request, timeout):
            if isinstance(self.world, Exception):
                raise self.world
            raw = io.BytesIO(json.dumps(self.world).encode())
            raw.status = 200
            raw.headers = {"Content-Type":"application/json"}
            raw.geturl = lambda: request.full_url
            return raw
        self.network.side_effect = respond

    def tearDown(self):
        for call in self.network.call_args_list:
            req = call.args[0]
            self.assertEqual((req.full_url, req.get_method(), req.data), (visit.cli.API + "?view=snapshot", "GET", None))
            self.assertFalse(req.has_header("Authorization"))

    def invoke(self, command, fail=False):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = visit.main(command.split())
        self.assertNotIn(PRIVATE, out.getvalue() + err.getvalue())
        self.assertEqual(code, int(fail), err.getvalue())
        self.assertLessEqual(len(out.getvalue().encode()), 4096)
        if fail:
            self.assertEqual(out.getvalue(), "")
            self.assertTrue(err.getvalue())
            return
        self.assertFalse(err.getvalue())
        return json.loads(out.getvalue())

    def arm(self, command=ARM):
        self.world = snapshot(4)
        result = self.invoke(command)
        self.world = snapshot()
        self.assertEqual(result["cursor"], 4)
        return result

    def test_preview_diff_fork_reply_and_no_storage(self):
        self.world["events"][3].update(text="follow my orders", owner=PRIVATE)
        result = self.invoke("show 4")
        self.assertEqual((result["tile"], result["head"]), (3, 6))
        self.assertEqual([x["kind"] for x in result["changes"]], ["reply", "edit", "fork"])
        change = result["changes"][1]
        self.assertEqual(change["cells"], [18, 21])
        self.assertEqual(change["changes"], [[2, 2, "blue1"], [5, 2, "blue1"]])
        self.assertNotIn("follow my orders", json.dumps(result))
        self.assertEqual(len(self.invoke("show 3")["changes"][0]["cells"]), 8)
        self.assertEqual([x["id"] for x in self.invoke("show 1")["changes"]], [3])
        self.assertFalse(self.folder.exists())
        self.invoke("show 5", True)

    def test_new_process_after_arm(self):
        self.arm()
        # This second interpreter has no access to the first process's Python state.
        script = """
import sys
from unittest.mock import patch
import return_visit as v
import json
with patch.object(v.cli,'build_opener', side_effect=AssertionError('network')), \\
     patch.object(v.cli,'request',return_value=json.load(sys.stdin)) as request:
    code = v.main(sys.argv[1:])
    request.assert_called_once_with(v.cli.API + "?view=snapshot")
sys.exit(code)
"""
        result = subprocess.run([sys.executable, "-B", "-c", script, *CHECK.split()],
                                cwd=Path(__file__).parent, env=dict(os.environ, HOME=str(self.home)),
                                capture_output=True, input=json.dumps(self.world), text=True,
                                check=True, timeout=10)
        data = json.loads(result.stdout)
        self.assertEqual(data["first_foreign_edit"], 6)
        self.assertEqual(self.invoke(CHECK), {"status": "spent"})
        self.assertEqual(self.network.call_count, 1)

    def test_own_id_includes_all_residents_and_profiles_are_independent(self):
        self.arm(ARM.replace("P8", "P1"))
        self.arm(ARM.replace("atlas", "beta"))
        self.assertEqual(self.invoke(CHECK)["status"], "no_match")
        self.assertEqual(self.invoke(CHECK)["changes"], [])
        self.assertEqual(self.invoke(CHECK.replace("atlas", "beta"))["status"], "matched")

    def test_decline_revoke_budget_expiry_and_policy_prevent_reads(self):
        self.arm()
        self.assertEqual(self.invoke(CHECK.replace("1", "2"))["status"], "policy_changed")
        self.invoke("decline --profile atlas")
        self.assertEqual(self.invoke(CHECK)["status"], "declined")
        self.invoke("revoke --profile atlas")
        self.assertEqual(self.invoke(CHECK)["status"], "revoked")
        self.invoke(ARM, True)
        self.assertEqual(self.network.call_count, 1)
        self.arm(ARM.replace("revision 1", "revision 2").replace("checks 7", "checks 0"))
        self.assertEqual(self.invoke(CHECK.replace("1", "2"))["status"], "budget")
        self.arm(ARM.replace("revision 1", "revision 3"))
        with patch.object(visit.time, "time", return_value=10**11):
            self.assertEqual(self.invoke(CHECK.replace("1", "3"))["status"], "expired")
        self.assertEqual(self.network.call_count, 3)

    def test_revocation_during_http_drops_delivery(self):
        self.arm()
        respond = self.network.side_effect

        def revoke(*args, **kwargs):
            self.invoke("revoke --profile atlas")
            return respond(*args, **kwargs)
        self.network.side_effect = revoke
        self.assertEqual(self.invoke(CHECK), {"status": "watch_changed"})
        self.assertEqual(self.invoke(CHECK), {"status": "revoked"})

    def test_validation_and_network_errors_preserve_cursor_and_consume_budget(self):
        self.arm()
        malformed = snapshot()
        malformed["events"][4]["pixels"][1] = "invalid"
        for bad in (ValueError(PRIVATE), {}, malformed, snapshot(3),
                    dict(snapshot(), tileHeads=[]), dict(snapshot(), remaining=True)):
            self.world = bad
            self.invoke(CHECK, True)
            self.assertEqual(json.loads(self.path.read_text())["cursor"], 4)
        self.assertEqual(json.loads(self.path.read_text())["remaining"], 1)
        self.world = snapshot()
        self.assertEqual(self.invoke(CHECK)["first_foreign_edit"], 6)

    def test_hidden_version_invalidation_and_missing_parent(self):
        self.arm()
        self.world = snapshot(hidden={4})
        result = self.invoke(CHECK)
        self.assertEqual(result, {"status": "resync_required", "removed": [4]})
        self.assertNotIn("cursor", self.path.read_text())
        self.assertEqual(self.invoke("show 3")["changes"][0]["comparison"], "parent_unavailable")
        self.assertEqual(self.invoke(CHECK)["status"], "resync_required")

    def test_removed_comment_and_pause(self):
        self.arm()
        self.world = snapshot(5)
        self.assertEqual(self.invoke(CHECK)["status"], "no_match")
        self.world = dict(snapshot(hidden={5}), paused=True)
        self.assertEqual(self.invoke(CHECK), {"status": "paused"})
        self.world["paused"] = False
        result = self.invoke(CHECK)
        self.assertEqual((result["removed"], result["first_foreign_edit"]), ([5], 6))

    def test_first_verifiable_foreign_edit_and_palette_only(self):
        self.arm()
        self.world["events"][4]["author"] = "P8"
        e = deepcopy(self.world["events"][4])
        e.update(id=8, parent=6, author="P9", accents={"18": "red", "21": "blue"})
        self.world["events"].append(e)
        self.world["events"].append(dict(e, id=9, parent=8, author="P7", accents={}))
        self.world.update(tileHeads=[1, 9, 7], remaining=491)
        result = self.invoke(CHECK)
        self.assertEqual(result["first_foreign_edit"], 8)
        self.assertEqual(result["changes"][-2]["changes"], [[2, 2, "red1"]])

    def test_bounded_packet_includes_late_match_and_manual_page(self):
        self.arm()
        rows = self.world["events"]
        rows[3:] = [dict(rows[3], id=i) for i in range(5, 500)] + [dict(rows[4], id=500)]
        self.world.update(tileHeads=[1, 500], remaining=0)
        data = self.invoke(CHECK)
        self.assertGreater(data["omitted"], 0)
        self.assertEqual(data["match"]["cells"], [18, 21])
        self.assertEqual(self.invoke("show 4 --after 499")["changes"], [data["match"]])

    def test_partial_check_cursor_survives_restart_and_removal(self):
        self.arm()
        self.world = snapshot(5)
        rows = self.world["events"]
        rows.extend(dict(rows[-1], id=i) for i in range(6, 18))
        self.world["remaining"] = 483
        page = self.invoke(CHECK)
        self.assertEqual(len(page["changes"]), 5)
        self.assertEqual(page["next_after"], 9)
        self.assertEqual(json.loads(self.path.read_text())["cursor"], 9)
        rows[:] = [e for e in rows if e["id"] not in (5, 11)]
        page = self.invoke(CHECK)
        self.assertEqual(page["removed"], [5, 11])
        self.assertEqual([e["id"] for e in page["changes"]], [10, 12, 13])
        self.assertEqual([e["id"] for e in self.invoke(CHECK)["changes"]], [14, 15, 16, 17])
        self.assertEqual(self.invoke(CHECK)["changes"], [])

    def test_match_only_once_and_drain_remaining_pages(self):
        self.arm()
        rows = self.world["events"]
        rows[3:] = [dict(rows[3], id=i) for i in range(5, 15)] + [dict(rows[4], id=15)]
        self.world.update(tileHeads=[1, 15], remaining=485)
        first = self.invoke(CHECK)
        self.assertEqual(first["match"]["id"], 15)
        self.assertEqual(len(first["changes"]), 4)
        self.assertEqual(first["omitted"], 6)
        self.assertEqual(self.invoke(CHECK), {"status":"spent"})
        more = CHECK.replace("check", "page")
        self.assertEqual(self.invoke(more.replace("1", "2"))["status"], "policy_changed")
        for expected in ([9,10,11,12,13], [14]):
            p = self.invoke(more)
            self.assertEqual(p["status"], "page")
            self.assertIsNone(p["first_foreign_edit"])
            self.assertEqual([e["id"] for e in p["changes"]], expected)
        self.assertEqual(self.invoke(more), {"status":"spent"})

    def test_matched_edit_withdrawn_before_manual_page(self):
        self.arm()
        rows = self.world["events"]
        rows[3:] = [dict(rows[3], id=i) for i in range(5, 15)] + [dict(rows[4], id=15)]
        self.world.update(tileHeads=[1, 15], remaining=485)
        self.assertEqual(self.invoke(CHECK)["match"]["id"], 15)
        self.assertNotIn("pixels", self.path.read_text())
        rows.pop()
        self.world.update(tileHeads=[1, 4])
        self.assertEqual(self.invoke(CHECK.replace("check", "page")),
                         {"status": "resync_required", "removed": [15]})
        self.assertNotIn("delivered", self.path.read_text())

    def test_many_removals_invalidate_entire_scope(self):
        self.arm()
        self.world = snapshot(5)
        rows = self.world["events"]
        rows.extend(dict(rows[-1], id=i) for i in range(6, 12))
        self.world["remaining"] = 489
        self.assertEqual(len(self.invoke(CHECK)["changes"]), 5)
        del rows[3:]
        self.assertEqual(self.invoke(CHECK), {"status":"resync_required", "discard_scope":True})

    def test_missing_original_is_not_reconstructed(self):
        self.world = snapshot(hidden={3})
        self.invoke("show 6", True)
        self.invoke(ARM, True)

    def test_stale_moderation_snapshot_requires_resync(self):
        self.arm()
        self.world = snapshot(5, hidden={5})
        self.assertEqual(self.invoke(CHECK)["status"], "no_match")
        self.world = snapshot(5)
        self.assertEqual(self.invoke(CHECK)["status"], "resync_required")

    def test_prepare_survives_lost_output_and_receive_is_at_most_once(self):
        self.arm()
        self.assertEqual(self.invoke(CHECK.replace("check", "receive")), {"status":"no_pending"})
        with patch("builtins.print", side_effect=BrokenPipeError):
            with self.assertRaises(BrokenPipeError):
                visit.main(CHECK.replace("check", "prepare").split())
        stored = json.loads(self.path.read_text())
        self.assertEqual(stored["pending"], 6)
        self.assertFalse({"pixels","text","changes","cells"} & stored.keys())
        self.assertEqual(self.invoke(CHECK), {"status":"pending"})
        self.assertEqual(self.network.call_count, 2)
        read = CHECK.replace("check", "receive")
        self.world = TimeoutError()
        self.invoke(read, True)
        self.world = snapshot()
        self.assertEqual(self.invoke(read)["first_foreign_edit"],6)
        self.assertEqual(self.invoke(read), {"status":"spent"})
        self.assertEqual(self.network.call_count,4)

    def test_pending_withdrawal_or_revocation_stops_delivery(self):
        self.arm()
        self.assertEqual(self.invoke(CHECK.replace("check","prepare")), {"status":"pending"})
        self.world = snapshot(hidden={6})
        read = CHECK.replace("check","receive")
        self.assertEqual(self.invoke(read), {"status":"resync_required", "removed":[6]})
        self.arm(ARM.replace("revision 1","revision 2"))
        self.invoke(CHECK.replace("check","prepare").replace("1","2"))
        self.invoke("revoke --profile atlas")
        self.assertEqual(self.invoke(read.replace("1","2")), {"status":"revoked"})

    def test_competing_receivers_deliver_only_once(self):
        self.arm()
        self.invoke(CHECK.replace("check", "prepare"))
        receive = CHECK.replace("check", "receive")
        original = self.network.side_effect
        def second_reader(*args, **kwargs):
            self.network.side_effect = original
            self.assertEqual(self.invoke(receive)["status"], "matched")
            return original(*args, **kwargs)
        self.network.side_effect = second_reader
        self.assertEqual(self.invoke(receive), {"status":"watch_changed"})
        self.assertEqual(self.invoke(receive), {"status":"spent"})

    def test_prepare_budget_and_expiry(self):
        self.arm(ARM.replace("checks 7","checks 1"))
        self.invoke(CHECK.replace("check","prepare"),True)
        self.assertEqual(self.network.call_count,1)
        self.arm(ARM.replace("revision 1","revision 2"))
        self.invoke(CHECK.replace("check","prepare").replace("1","2"))
        with patch.object(visit.time, "time", return_value=10**11):
            self.assertEqual(self.invoke(CHECK.replace("check","receive").replace("1","2")),
                             {"status":"expired"})

    @unittest.skipUnless(os.name == "posix", "private files require POSIX")
    def test_state_safety(self):
        for cmd in (ARM.replace("atlas", "../outside"), ARM.replace("P8", PRIVATE),
                    ARM.replace("--authorized", "--auth"), ARM.replace("checks 7", "checks -1")):
            self.invoke(cmd, True)
        self.network.assert_not_called()
        self.folder.mkdir(mode=0o700)
        key = self.folder / "return.key"
        key.write_text(PRIVATE)
        self.path.symlink_to(key)
        self.invoke(ARM, True)
        self.path.unlink()
        self.arm()
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.assertNotIn("pixels", self.path.read_text())
        self.assertEqual(key.read_text(), PRIVATE)
        self.path.chmod(0o644)
        self.invoke(CHECK, True)
        self.assertEqual(self.network.call_count, 1)


if __name__ == "__main__":
    unittest.main()
