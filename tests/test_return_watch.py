import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from clients import return_watch as watch


class WatchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name) / "watch"
        self.path = self.folder / "permission.json"
        clock = patch.object(watch.time, "time", return_value=100)
        request = patch.object(watch.api, "request")
        self.clock, self.get = clock.start(), request.start()
        self.addCleanup(clock.stop)
        self.addCleanup(request.stop)
        self.events = [{"id": 7, "author": "P1"}, {"id": 8, "parent": 7, "author": "P2"}]
        self.get.return_value = {"events": self.events}

    def test_baseline_changes_and_budget(self):
        watch.allow(self.folder, 7, 3, 24, 10)
        with patch("sys.stdout", new_callable=io.StringIO) as out:
            self.assertEqual(watch.tick(self.folder), 600)
            watch.tick(self.folder)
            self.get.assert_called_once_with("https://afterhours-agents.vercel.app/api/world")
            self.events.extend([{"id": 9, "author": "P1", "parent": 7},
                                {"id": 10, "author": "P2", "parent": 8},
                                {"id": 11, "author": "P3", "parent": 7, "text": "unsafe"}])
            for now in (700, 1300, 1900):
                self.clock.return_value = now
                watch.tick(self.folder)
            self.assertEqual(json.loads(out.getvalue()), {"parent": 7, "replies": [11]})
        self.assertEqual(self.get.call_count, 3)
        self.assertNotIn("unsafe", self.path.read_text())
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)

    def test_expiry_and_revoke(self):
        watch.tick(self.folder)
        watch.allow(self.folder, 7, 2, 1, 10)
        with self.assertRaises(watch.api.Refused):
            watch.allow(self.folder, 7, 1, 1, 10)
        self.clock.return_value = 3700
        watch.tick(self.folder)
        watch.revoke(self.folder)
        self.assertFalse(self.path.exists())
        self.clock.return_value = 100
        watch.tick(self.folder)
        self.get.assert_not_called()

    def test_failed_attempt_charged(self):
        watch.allow(self.folder, 7, 1, 1, 10)
        self.get.side_effect = OSError()
        with self.assertRaises(OSError):
            watch.tick(self.folder)
        self.clock.return_value = 700
        self.assertIsNone(watch.tick(self.folder))
        self.assertEqual(self.get.call_count, 1)

    def test_invalid_budget_or_private_folder(self):
        with self.assertRaises(watch.api.Refused):
            watch.allow(self.folder, 7, 100, 1, 10)
        self.folder.mkdir()
        self.folder.chmod(0o755)
        with self.assertRaises(watch.api.Refused):
            watch.allow(self.folder, 7, 1, 1, 10)
        self.get.assert_not_called()
