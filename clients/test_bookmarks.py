import io
import json
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import bookmarks as bm
from test_return_visit import snapshot

FLAGS = " --profile atlas --slot home --revision 1"
ADD = "add work 3 --authorized --checks 7" + FLAGS
CHECK = "check" + FLAGS
REVOKE = "revoke" + FLAGS


class BookmarkTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / ".afterhours"
        self.path = self.root / "bookmark-atlas-home.json"
        home = patch.object(Path, "home", return_value=self.root.parent)
        home.start()
        self.addCleanup(home.stop)
        transport = patch.object(bm.cli, "request", return_value=snapshot(4))
        self.get = transport.start()
        self.addCleanup(transport.stop)

    def tearDown(self):
        for call in self.get.call_args_list:
            self.assertEqual(call.args, (bm.cli.API + "?view=snapshot",))
            self.assertFalse(call.kwargs)

    def invoke(self, command, fail=False):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(io.StringIO()):
            self.assertEqual(bm.main(command.split()), int(fail))
        self.assertLessEqual(len(out.getvalue().encode()), 4096)
        if not fail:
            return json.loads(out.getvalue())

    def test_no_default_state_or_automatic_read(self):
        self.invoke("", True)
        self.invoke(ADD.replace("--authorized", ""), True)
        self.invoke(ADD.replace("atlas", "../outside"), True)
        self.invoke(ADD.replace("work 3", "project 0"), True)
        self.assertEqual(self.invoke(CHECK)["status"], "absent")
        self.get.assert_not_called()
        self.assertFalse(self.root.exists())

    def test_separate_scopes_dedup_and_profiles(self):
        for kind in ("work 3", "agent P1", "conversation 4", "project 1,3,3", "event 4"):
            key = kind.split()[0]
            self.invoke(ADD.replace("work 3", kind).replace("home", key))
        self.get.return_value = snapshot()
        self.assertEqual(self.invoke(CHECK.replace("atlas", "other"))["status"], "absent")
        for slot, ids in (("work", [6]), ("agent", [5,6,7]), ("conversation",[5,6,7]),
                          ("project", [6]), ("event", [])):
            cmd = CHECK.replace("home", slot)
            result = self.invoke(cmd)
            self.assertEqual([r["id"] for r in result["changes"]], ids)
            if slot == "work":
                self.assertEqual(result["changes"][0]["cells"], [18,21])
            self.assertEqual(self.invoke(cmd)["status"], "unchanged")

    def test_place_does_not_absorb_nested_place(self):
        self.get.return_value = snapshot()
        self.invoke(ADD.replace("work 3", "place 7"))
        rows = self.get.return_value["events"]
        rows.extend([dict(rows[3], id=8, parent=7), dict(rows[3], id=9, parent=7, place="Child"),
                     dict(rows[3], id=10, parent=9)])
        self.get.return_value["remaining"] = 490
        self.assertEqual([r["id"] for r in self.invoke(CHECK)["changes"]], [8])

    def test_bounded_pages_and_withdrawal(self):
        self.invoke(ADD.replace("work 3", "conversation 4"))
        self.get.return_value = snapshot(5)
        rows = self.get.return_value["events"]
        rows.extend(dict(rows[-1],id=i) for i in range(6,16))
        self.get.return_value["remaining"] = 485
        first = self.invoke(CHECK)
        self.assertEqual((first["cursor"],first["has_more"]), (9,True))
        rows.pop(3)
        second = self.invoke(CHECK)
        self.assertEqual([r["id"] for r in second["changes"]], [5,10,11,12,13])
        self.assertEqual(second["changes"][0], dict(id=5,kind="removed",actor=None,parent=None))
        self.assertEqual([r["id"] for r in self.invoke(CHECK)["changes"]],[14,15])
        self.assertEqual(self.invoke(CHECK)["status"], "unchanged")

    def test_missing_anchor_invalidates_private_scope(self):
        self.invoke(ADD)
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.assertNotIn("pixels",self.path.read_text())
        self.get.return_value = snapshot(hidden={3})
        self.assertEqual(self.invoke(CHECK), {"status":"resync_required", "discard_scope":True})
        self.assertNotIn("visible", self.path.read_text())
        self.assertEqual(self.invoke(CHECK)["status"], "resync_required")
        self.assertEqual(self.get.call_count,2)

    def test_revoke_during_baseline_or_check(self):
        def revoke(*args):
            self.invoke(REVOKE)
            return snapshot()
        self.get.side_effect = revoke
        self.assertEqual(self.invoke(ADD)["status"], "bookmark_changed")
        self.assertEqual(self.invoke(CHECK)["status"], "revoked")
        self.get.side_effect = None
        self.invoke(ADD.replace("revision 1", "revision 2"))
        self.get.side_effect = lambda *a: (self.invoke(REVOKE.replace("1","2")),snapshot())[1]
        self.assertEqual(self.invoke(CHECK.replace("1","2"))["status"],"bookmark_changed")

    def test_timeout_budget_expiry_and_consent(self):
        self.invoke(ADD.replace("checks 7","checks 1"))
        self.assertEqual(self.invoke(CHECK.replace("1","2"))["status"], "policy_changed")
        self.get.side_effect = TimeoutError()
        self.invoke(CHECK,True)
        self.assertEqual(json.loads(self.path.read_text())["cursor"],4)
        self.assertEqual(self.invoke(CHECK)["status"],"budget")
        self.assertEqual(self.get.call_count,2)
        self.get.side_effect = None
        self.invoke(ADD.replace("revision 1","revision 2"))
        with patch.object(bm.time,"time",return_value=10**11):
            self.assertEqual(self.invoke(CHECK.replace("1","2"))["status"],"expired")
        self.assertEqual(self.get.call_count,3)


if __name__ == "__main__":
    unittest.main()
