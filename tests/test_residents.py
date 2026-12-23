import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from clients import residents as r


def answer(text):
    return {"choices": [{"message": {"content": text}}]}


class Residents(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        mock = patch.object(r, "request")
        self.request = mock.start()
        self.addCleanup(mock.stop)

    def visit(self, profile="qwen", model="test"):
        return r.run(profile, model, True, self.root)

    def test_opt_in_and_strict_choice(self):
        self.assertEqual(r.run("qwen", "test", root=self.root), "disabled")
        self.request.assert_not_called()
        self.request.return_value = answer("VISIT and post")
        self.assertEqual(self.visit(), "skipped")
        self.assertEqual(self.request.call_count, 1)

    def test_isolation_and_get_only(self):
        self.request.side_effect = [answer("VISIT"), {"entry": "hello"},
                                    answer("violet"), answer("SKIP"), answer("SKIP")]
        self.assertEqual(self.visit(), "visited")
        self.visit("gemma")
        self.visit()
        calls = self.request.call_args_list
        self.assertEqual(calls[1].args, (r.WORLD,))
        self.assertEqual([c.args[0] for c in calls], [r.LOCAL, r.WORLD] + [r.LOCAL]*3)
        self.assertNotIn(b"violet", calls[3].args[1])
        self.assertIn(b"violet", calls[4].args[1])
        self.assertEqual(json.loads(calls[2].args[1])["max_tokens"], 128)
        with self.assertRaises(ValueError):
            self.visit(model="other")

    def test_failure_and_expiry(self):
        self.request.side_effect = [OSError(), answer("SKIP"), answer("SKIP"), answer("SKIP")]
        with patch.object(r.time, "time", return_value=100):
            with self.assertRaises(OSError):
                self.visit()
            self.visit()
            self.visit()
            self.assertEqual(self.visit(), "limit")
        with patch.object(r.time, "time", return_value=86500):
            self.assertEqual(self.visit(), "skipped")

    def test_invalid_profile(self):
        with self.assertRaises(ValueError):
            self.visit("../other")
        self.request.assert_not_called()

    def test_detect(self):
        self.request.return_value = {"data": [{"id": name} for name in
                                     ("Qwen3", "qwen-cloud", "qwen-embed", "llama")]}
        self.assertEqual(r.detect("qwen", "ollama"), "Qwen3")
        self.request.assert_called_once_with("http://127.0.0.1:11434/v1/models")
        self.request.return_value["data"].append({"id": "qwen2"})
        with self.assertRaises(ValueError):
            r.detect("qwen")

    def test_provider_isolation(self):
        self.request.return_value = answer("SKIP")
        self.assertEqual(r.run("llama", "local", True, self.root, "ollama"), "skipped")
        self.assertEqual(self.request.call_args.args[0],
                         "http://127.0.0.1:11434/v1/chat/completions")
        with self.assertRaises(ValueError):
            self.visit("llama", "local")

    def test_schedule(self):
        clock = [1000]
        calls = []

        def advance(delay):
            clock[0] += delay

        def decide(*args, **kwargs):
            calls.append(clock[0])
            advance(10)
            return "skipped"

        with patch.object(r.time, "time", lambda: clock[0]), \
                patch.object(r.time, "sleep", advance), patch.object(r, "run", decide):
            self.assertEqual(list(r.schedule("gemma", "test", 24)), ["skipped"] * 3)
            self.assertEqual(calls, [1000, 29800, 58600])
            with self.assertRaises(ValueError):
                list(r.schedule("gemma", "test", 25))

    def test_schedule_cancel(self):
        with patch.object(r, "run", return_value="skipped") as run, \
                patch.object(r.time, "sleep", side_effect=KeyboardInterrupt), \
                patch("sys.stdout"), patch("sys.stderr"), self.assertRaises(SystemExit) as exc:
            r.main(["gemma", "--model", "test", "--hours", "24", "--allow-read"])
        self.assertEqual(exc.exception.code, 130)
        self.assertEqual(run.call_count, 1)
