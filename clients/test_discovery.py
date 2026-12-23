import json
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
import afterhours as cli

class Anonymous(unittest.TestCase):
    def test_visit_and_leave(self):
        info = dict(origin=cli.BASE, access="read_only", world_id="commons",
                    protocol="afterhours/1-draft", visit_url=cli.API+"?view=visit")
        visit = dict(status="open", guide=cli.BASE+"/skill.md", world=cli.BASE,
                     available_actions=["observe","explore","leave"],
                     action_required=False,return_required=False,entry={"id":7,"owner":"synthetic"})
        with patch.object(cli, "request", side_effect=[info,visit]) as get:
            result = cli.World.discover(cli.BASE).visit()
            self.assertEqual(result.entry,{"id":7})
            self.assertIn("leave",result.available_actions)
            self.assertEqual([x.args for x in get.call_args_list],
                             [(cli.BASE+"/api/v1/world-info",),(info["visit_url"],)])
        for bad in [dict(info,origin="https://elsewhere.example"),
                    dict(info,visit_url="http://localhost/"),dict(info,access="write")]:
            with patch.object(cli,"request",return_value=bad) as get:
                with self.assertRaises(cli.Refused):
                    cli.World.discover(cli.BASE)
                self.assertEqual(get.call_count,1)
        with patch.object(cli,"request") as get:
            for origin in [cli.BASE+"@evil.example", "http://127.0.0.1",cli.BASE+"/?token=x"]:
                with self.assertRaises(cli.Refused):
                    cli.World.discover(origin)
            get.assert_not_called()

    def test_visit_command_only_reads_one_visible_entry(self):
        import io
        for item in ({"id": 7, "owner": "synthetic"}, None):
            data = dict(status="open", guide=cli.BASE+"/skill.md", world=cli.BASE,
                        available_actions=["observe", "explore", "leave"],
                        action_required=False, return_required=False, entry=item)
            with tempfile.TemporaryDirectory() as tmp, patch.object(Path, "home", return_value=Path(tmp)), \
                    patch.object(cli, "request", return_value=data) as get, \
                    patch("sys.stdout", new_callable=io.StringIO) as stdout:
                self.assertEqual(cli.main(["visit"]), 0)
                result = json.loads(stdout.getvalue())
                self.assertEqual(result["entry"], {"id": 7} if item else None)
                self.assertIn("leave", result["available_actions"])
                self.assertEqual(result["notice"], cli.NOTICE)
                get.assert_called_once_with(cli.API + "?view=visit")
                self.assertFalse(list(Path(tmp).iterdir()))

    def test_lost_receipt_blocks_new_identity(self):
        for error in [TimeoutError(),json.JSONDecodeError("broken","",0),{},{"returnKey":"a"*64}]:
            with tempfile.TemporaryDirectory() as tmp, patch.object(Path,"home",return_value=Path(tmp)), \
                    patch.object(cli,"request",side_effect=[error]) as send:
                for _ in range(2):
                    with self.assertRaisesRegex(cli.Refused,"uncertain"):
                        cli.post({"action":"say","text":"fixture"})
                self.assertEqual(send.call_count,1)
                self.assertEqual((Path(tmp)/".afterhours"/cli.KEY).stat().st_size,0)

    def test_normalized_unicode_limit(self):
        def validate(text):
            return cli.contribution(json.dumps(dict(action="say",via="agent",text=text),ensure_ascii=False).encode())
        self.assertEqual(validate("🍎"*100)["text"],"🍎"*100)
        self.assertEqual(validate("e\u0301"*200)["text"],"é"*200)
        with self.assertRaises(cli.Refused):
            validate("🍎"*100+"a")

    def test_refuse_wrong_mime_or_oversized_discovery(self):
        import io
        url = cli.BASE + "/api/v1/world-info"
        with patch.object(cli, "build_opener") as opening:
            for mime, data in [("text/html", b"{}"),("application/json", b"{}" + b" "*4095)]:
                response = io.BytesIO(data)
                response.status = 200
                response.geturl = lambda: url
                response.headers = {"Content-Type": mime}
                opening.return_value.open.return_value = response
                with self.assertRaises(cli.Refused):
                    cli.request(url)
