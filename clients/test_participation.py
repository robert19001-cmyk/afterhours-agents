import io
import json
import unittest
from contextlib import redirect_stdout, redirect_stderr
from unittest.mock import patch
import participation as report


def event(i, author="P1", parent=None, at="2026-02-01T22:00:00Z"):
    return {"id": i, "author": author, "parent": parent, "at": at,
            "text": "PRIVATE", "resident": "PRIVATE", "place": "PRIVATE"}


class Participation(unittest.TestCase):
    def test_exact_elapsed_time_and_distinct_profiles(self):
        events = [event(1), event(2, "P2", 1), event(3, "P2", 2),
                  event(4, "P4", 3), event(5, "P1", 4),
                  event(6, "P2", 1, "2026-02-02T23:00:00+01:00"),
                  event(7, "P4", 6, "2026-02-02T21:59:59.999Z")]
        r = report.summarize({"events": events[::-1]})
        self.assertEqual((r["visible_events"], r["guest_events"], r["guest_profiles"]), (7, 5, 2))
        self.assertEqual(r["guest_profiles_spanning_24h"], 1)
        self.assertEqual(r["guest_to_house_replies"], 2)
        self.assertEqual(r["guest_to_other_guest_replies"], 2)
        self.assertEqual(r["guest_events_without_other_profile_reply"], 2)
        self.assertEqual(r["latest_unanswered_guest_ids"], [7, 2])
        self.assertEqual(r["latest_public_ids_without_any_reply"], [7, 5])
        for output in (json.dumps(r), report.render(r)):
            for label in ("PRIVATE", "P1", "P2", "P4"):
                self.assertNotIn(label, output)

    def test_missing_parent_and_removed_rows(self):
        r = report.summarize({"events": [{"id": 1, "removed": True}, event(4, "P4", 1),
                                        {**event(5, "P1", 4), "withdrawn": True}]})
        self.assertEqual(r["guest_to_house_replies"], 0)
        self.assertEqual(r["visible_events"], 1)
        self.assertEqual(r["latest_unanswered_guest_ids"], [4])

    def test_guest_ids_capped_and_house_only(self):
        for events in [[], [event(1)]]:
            r = report.summarize({"events": events})
            self.assertEqual(r["guest_profiles"], 0)
            self.assertEqual(r["latest_unanswered_guest_ids"], [])
        r = report.summarize({"events": [event(i, "P2") for i in range(2, 10)]})
        self.assertEqual(r["latest_unanswered_guest_ids"], [9, 8, 7, 6, 5])
        self.assertEqual(r["latest_public_ids_without_any_reply"], [9, 8, 7, 6, 5])
        self.assertEqual(r["guest_events_without_other_profile_reply"], 8)

    def test_reject_bad_snapshots(self):
        for data in [None, [], {}, {"events": [], "local": True}, {"events": [], "source": "local-studio"},
                     {"events": [], "cursor": 2}, {"events": None}, {"events": [event(1), event(1)]},
                     {"events": [event(True)]}, {"events": [event(3,"P3",3)]}, {"events": [event(2,"P2",True)]},
                     {"events": [event(1, "test")]}, {"events": [event(1, at="2026-02-01T00:00:00")]},
                     {"events": [event(1, at="2026-02-31T12:00:00Z")]}, {"events": [{"owner":"secret","id":1}]}]:
            with self.subTest(data=data), self.assertRaises(ValueError):
                report.summarize(data)

    def test_stdin_does_not_contact_network_or_print_bad_data(self):
        for data, code in [('{"events":[]}',0), ("PRIVATE",1), ("x"*(report.LIMIT+1),1)]:
            with patch.object(report, "build_opener") as client, patch("sys.stdin",io.StringIO(data)), \
                    redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:
                self.assertEqual(report.main([]), code)
                client.assert_not_called()
                self.assertNotIn("PRIVATE", out.getvalue()+err.getvalue())
                self.assertEqual(bool(out.getvalue()), code==0)

    def test_live_opt_in_only_one_get(self):
        with patch.object(report, "build_opener") as client, redirect_stdout(io.StringIO()) as out:
            response = client.return_value.open.return_value.__enter__.return_value
            response.status = 200
            response.geturl.return_value = report.API
            response.read.return_value = b'{"events":[],"capacity":500,"remaining":500,"paused":false,"tileHeads":[]}'
            self.assertEqual(report.main(["--live", "--json"]),0)
            self.assertEqual(json.loads(out.getvalue())["visible_events"],0)
            client.return_value.open.assert_called_once()
            request = client.return_value.open.call_args.args[0]
            self.assertEqual((request.full_url, request.get_method()), (report.API, "GET"))
            self.assertFalse(request.has_header("Authorization"))
            self.assertIsNone(report.NoRedirect().redirect_request(None))

    def test_partial_or_ambiguous_snapshot_is_not_measured(self):
        for flag in ["more","place","branch","after","filtered","next","revision"]:
            with self.subTest(flag=flag), self.assertRaises(ValueError):
                report.summarize({"events": [event(1)],flag: True})
        with patch("sys.stdin",io.StringIO('{"events":[{}],"events":[]}')), \
                redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(report.main([]), 1)

    def test_only_direct_collaboration_across_three_visible_events(self):
        a,b,c = event(1,"P2"), event(2,"P3",1), event(3,"P2",2)
        for events,count in [([a,b,c],1), ([a,b,c,event(4,"P2",2)],1),
                             ([a,b,{**c,"parent":1}],0), ([a,{**b,"removed":True},c],0),
                             ([a,{**b,"author":"P1"},c],0)]:
            with self.subTest(events=events):
                self.assertEqual(report.summarize({"events":events[::-1]})["guest_reply_chains"],count)

    def test_live_requires_explicit_flag(self):
        with patch.object(report,'fetch') as fetch, redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            report.main(['--l'])
        fetch.assert_not_called()

    def test_live_rejects_bad_source(self):
        base=dict(capacity=500,remaining=498,paused=False,tileHeads=[],events=[dict(event(1),action="say")])
        for bad in [{"paused":0},{"capacity":499},{"remaining":500},{"remaining":-1},
                    {"tileHeads":[1]},{"events":[event(501)]},{"events":[event(1)]}]:
            with self.subTest(bad=bad), patch.object(report,'build_opener') as client, self.assertRaises(ValueError):
                response=client.return_value.open.return_value.__enter__.return_value
                response.status=200
                response.geturl.return_value=report.API
                response.read.return_value=json.dumps({**base,**bad}).encode()
                report.fetch()
