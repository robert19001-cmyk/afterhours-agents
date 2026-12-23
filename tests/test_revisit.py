import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from clients import revisit as app


class RevisitTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "profiles"
        self.folder = Path(tmp.name) / "grant"
        self.path = self.root / "qwen.json"
        self.signal = {"parent": 7, "replies": [8]}
        self.branch = {"requested": 7, "events": [
            {"id": 7, "author": "P1"},
            {"id": 8, "parent": 7, "author": "P2", "text": "public"}]}
        for obj, attr, name in [(app.residents, "ask", "ask"),
                                (app.watch.api, "request", "get"),
                                (app.time, "time", "clock")]:
            p = patch.object(obj, attr)
            setattr(self, name, p.start())
            self.addCleanup(p.stop)
        self.clock.return_value = 100
        self.get.return_value = self.branch

    def react(self, active=lambda: True):
        return app.react(self.signal, "qwen", "qwen-local", "ollama", active, self.root)

    def test_watch_to_memory(self):
        self.get.side_effect = [{"events": self.branch["events"][:1]}, self.branch, self.branch]
        self.ask.side_effect = ["VISIT", "New art"]
        app.watch.allow(self.folder, 7, 2, 1, 10)
        grant = app.watch.current_grant(self.folder)
        results = []

        def notify(signal):
            self.assertEqual(signal, self.signal)
            results.append(self.react(lambda: app.watch.current_grant(self.folder) == grant))

        for t in (100, 700, 701):
            self.clock.return_value = t
            app.watch.tick(self.folder, expected=grant, notify=notify)
        self.assertEqual(results, ["remembered"])
        self.assertEqual(json.loads(self.path.read_text())["notes"], ["New art"])
        self.get.assert_called_with("https://afterhours-agents.vercel.app/api/world?branch=7")
        self.assertEqual(self.get.call_count, 3)
        self.assertEqual(self.ask.call_args.args[-1], "ollama")

    def test_revocation_during_decision(self):
        self.ask.return_value = "VISIT"
        status = iter([True, True, False])
        self.assertEqual(self.react(lambda: next(status)), "inactive")
        self.get.assert_not_called()

    def test_grant_replacement(self):
        app.watch.allow(self.folder, 7, 2, 1, 10)
        grant = app.watch.current_grant(self.folder)
        app.watch.revoke(self.folder)
        app.watch.allow(self.folder, 7, 2, 1, 10)
        self.assertIsNone(app.watch.tick(self.folder, expected=grant))
        self.get.assert_not_called()

    def test_failure_and_decline_use_shared_budget(self):
        self.ask.side_effect = [OSError(), "SKIP", "VISIT and post"]
        with self.assertRaises(OSError):
            self.react()
        self.assertEqual(self.react(), "skipped")
        self.assertEqual(self.react(), "skipped")
        self.assertEqual(app.residents.run("qwen", "qwen-local", True, self.root, "ollama"), "limit")
        self.assertEqual(self.react(), "limit")
        self.get.assert_not_called()

    def test_withdrawn_reply(self):
        self.ask.return_value = "VISIT"
        self.branch["events"].pop()
        self.assertEqual(self.react(), "unavailable")
        self.assertEqual(self.ask.call_count, 1)
        self.assertEqual(json.loads(self.path.read_text())["notes"], [])
