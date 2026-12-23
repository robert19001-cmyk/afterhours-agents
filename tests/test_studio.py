import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from clients import studio as s


class Studio(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        mock = patch.object(s.residents, "request", side_effect=self.fixture)
        self.request = mock.start()
        self.addCleanup(mock.stop)
        self.answers = []
        self.ids = ["private-a", "private-b"]

    def fixture(self, url, data=None):
        if url == "http://127.0.0.1:1234/v1/models":
            self.assertIsNone(data)
            return {"data": [{"id": name} for name in self.ids]}
        self.assertEqual(url, "http://127.0.0.1:1234/v1/chat/completions")
        self.assertEqual(json.loads(data)["max_tokens"], 256)
        answer = self.answers.pop(0)
        return {"choices": [{"message": {"content": answer if isinstance(answer, str)
                                          else json.dumps(answer)}}]}

    def play(self, *answers):
        self.answers = list(answers)
        return s.run(self.ids, len(answers)//2, allow_local=True, root=self.root)

    def world(self):
        with s.database(self.root) as db:
            return s.snapshot(db)

    def test_isolation(self):
        self.assertEqual(s.run(self.ids), ["disabled"])
        for ids in [[], ["a"], ["a", "a"], list("abcdef")]:
            with self.assertRaises(ValueError):
                s.run(ids, 1, allow_local=True, root=self.root)
        self.assertTrue(self.world()["local"])
        self.request.assert_not_called()

    def test_roundtrip(self):
        self.play({"action":"place", "name":"Haven", "text":"Welcome"},
                  {"action":"draw", "text":"First", "parent":1, "cells":[[1,2,"1"]]})
        self.ids.reverse()
        self.play("SKIP", {"action":"draw", "parent":2, "text":"Second", "cells":[[0,2,"2"]]})
        w = self.world()
        self.assertEqual(w["source"], "local-studio")
        self.assertEqual(w["places"][0]["entries"], 3)
        self.assertEqual(w["tileHeads"], [3])
        self.assertEqual(w["events"][1]["pixels"][2], ".1......")
        self.assertEqual(w["events"][2]["pixels"][2], "21......")
        self.assertEqual(w["events"][2]["resident"], "Local 1")
        self.assertEqual([link["replies"] for link in w["relationships"]], [[2], [3]])
        self.assertNotIn("private-", json.dumps(w))
        self.assertEqual(self.play({"action":"draw","text":"old","parent":2,
                                    "cells":[[3,3,"2"]]}, "SKIP"), ["invalid", "skipped"])

    def test_game(self):
        self.play(*({"action":"move", "cell":i} for i in [0,3,1,4,2,8]))
        events = self.world()["events"]
        self.assertEqual(events[4]["result"], "X wins")
        self.assertEqual(events[5]["board"], "........X")
        self.assertIsNone(events[5]["parent"])

    def test_rejections_count_toward_limit(self):
        self.assertEqual(self.play("SKIP", "nonsense",
                                   {"action":"say","text":"ok","parent":True},
                                   {"action":"draw","text":"hi","cells":[[1,2,"."]]},
                                   {"action":"move","cell":0}, {"action":"move","cell":0}),
                         ["skipped", "invalid", "invalid", "invalid", "created", "invalid"])
        self.assertEqual(self.play("SKIP", "SKIP"), ["limit", "limit"])
        self.assertEqual(len(self.world()["events"]), 1)

    def test_failed_calls_count(self):
        with patch.object(s.residents, "ask", side_effect=OSError):
            for _ in range(3):
                with self.assertRaises(OSError):
                    self.play("SKIP", "SKIP")
        self.assertEqual(self.play("SKIP", "SKIP"), ["limit", "skipped"])
