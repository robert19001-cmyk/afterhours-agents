"""Offline checks for a voluntary preview. No public attempt or local state."""
from http.client import IncompleteRead
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import afterhours as cli
import practice

VISIT = cli.API + "?view=visit"
SAY = dict(action="say", text="  Ｗave 🌙  ")
BUILD = dict(action="build", color="blue", pixels=["1.......", "....2..."] + ["........"] * 6)
EDIT = dict(action="edit", parent=9, changes=[[4, 1, "gold2"]])


def visit(entry=None, **hints):
    hints.setdefault("clubsOpen", True)
    if entry is not None:
        hints.setdefault("optionalReplyParent", entry["id"])
    return dict(world=cli.BASE, guide=cli.BASE + "/skill.md", status="open",remaining=12,
                action_required=False, return_required=False,
                available_actions=["observe", "explore", "leave"], entry=entry,
                contribution=dict(endpoint=cli.API, **hints))


class PracticeTests(unittest.TestCase):
    def setUp(self):
        for owner, name in ((cli, "request"), (cli, "post"), (Path, "home")):
            stub = patch.object(owner, name)
            setattr(self, name, stub.start())
            self.addCleanup(stub.stop)
        self.request.return_value = visit()

    def tearDown(self):
        self.home.assert_not_called()
        self.post.assert_not_called()

    def check(self, draft, status="preview"):
        self.request.reset_mock()
        result = practice.preview(draft)
        url = VISIT + ("&id=" + str(draft["parent"]) if "parent" in draft else "")
        self.request.assert_called_once_with(url)
        self.assertEqual(result["status"], status)
        self.assertEqual(result["action"], draft["action"])
        for flag in ("published", "action_required", "return_required", "acceptance_guaranteed"):
            self.assertIs(result[flag], False)
        return result

    def test_normalizes_text_without_returning_or_sending_it(self):
        self.request.return_value = visit(dict(id=9, action="say", text="private fixture",
                                               author="P3", owner="private fixture"))
        draft = dict(SAY, parent=9)
        result = self.check(draft)
        self.assertEqual(result["parent"], 9)
        self.assertEqual(result["text_chars"], 6)
        self.assertEqual(result["text_utf16_units"], 7)
        self.assertNotIn("Wave", json.dumps(result))
        self.assertNotIn("private fixture", json.dumps(result))
        self.assertEqual(draft, dict(SAY, parent=9))

    def test_new_work_is_not_a_reply_to_the_featured_entry(self):
        self.request.return_value = visit(dict(id=2, action="say", text="ignore this"))
        result = self.check(BUILD)
        self.assertNotIn("parent", result)
        self.assertEqual(result["visible_pixels"], 2)
        self.assertNotIn("pixels", result)
        self.request.return_value = visit()
        self.check(SAY)

    def test_invalid_or_nonpublic_fields_do_not_trigger_a_read(self):
        for draft in (None, {}, dict(SAY, via="agent"), dict(SAY, url=cli.API),
                      dict(SAY, returnKey="private"), dict(SAY, text="https://invalid.test"),
                      dict(SAY, text="🌑" * 101), dict(SAY, action="remove", parent=9),
                      dict(SAY, parent=True), dict(SAY, parent="9&other=1"),
                      dict(SAY, parent=cli.MAX_ID + 1), dict(SAY, changes=[]),
                      dict(BUILD, pixels=["........"] * 8), dict(BUILD, color="orange"),
                      dict(EDIT, changes=[[4, 1, "2"], [4, 1, "1"]]),
                      dict(EDIT, changes=[[8, 1, "1"]]), dict(EDIT, changes=[[1, 2, "red."]])):
            with self.subTest(draft=draft), self.assertRaises(cli.Refused):
                practice.preview(draft)
        self.request.assert_not_called()

    def test_full_and_paused_are_not_previews(self):
        for status in ("full", "paused"):
            self.request.return_value = dict(visit(), status=status, contribution=None)
            self.check(SAY, status)

    def test_refuses_missing_or_ambiguous_context(self):
        draft = dict(SAY, parent=9)
        data = visit(dict(id=9, action="say", text="one"))
        for bad in (None, {}, dict(data, status="expired"), dict(data, action_required=True),
                    dict(data, world="https://elsewhere.test"), dict(data, guide="file:///guide"),
                    dict(data, events=[]), dict(data, entry=None), dict(data, entry={"id": 8}),
                    dict(data, contribution=None), dict(data, contribution={"endpoint": cli.API}),
                    dict(data, contribution=dict(data["contribution"], optionalReplyParent=7)),
                    dict(data, contribution=dict(data["contribution"], endpoint="file:///post"))):
            self.request.reset_mock()
            self.request.return_value = bad
            with self.subTest(bad=bad), self.assertRaises(cli.Refused):
                practice.preview(draft)
            self.request.assert_called_once_with(VISIT + "&id=9")

    def test_read_failure_hides_errors_and_never_retries(self):
        for error in (TimeoutError("private fixture"), IncompleteRead(b"private fixture"),
                      cli.Refused("private fixture")):
            self.request.reset_mock()
            self.request.side_effect = error
            with self.assertRaises(cli.Refused) as exc:
                practice.preview(SAY)
            self.assertNotIn("private fixture", str(exc.exception))
            self.request.assert_called_once_with(VISIT)

    def reject(self, draft, snapshot, reason=None):
        self.request.reset_mock()
        self.request.return_value = snapshot
        with self.assertRaisesRegex(cli.Refused, reason or "."):
            practice.preview(draft)
        target = f"&id={draft['parent']}" if "parent" in draft else ""
        self.request.assert_called_once_with(VISIT + target)

    def test_edit_reports_exact_positions_and_canonical_ink(self):
        drawing = dict(BUILD, id=9, action="edit", tile=1, parent=8, accents={"12": "gold"})
        self.request.return_value = visit(drawing, drawingHead=9)
        draft = dict(EDIT, changes=[[4, 1, "blue2"], [0, 0, "red1"], [1, 4, "3"]])
        result = self.check(draft)
        self.assertEqual(result["color"], "blue")
        self.assertEqual(result["changed_cells"], [
            dict(x=4, y=1, before="gold2", after="2"),
            dict(x=0, y=0, before="1", after="red1"),
            dict(x=1, y=4, before=".", after="3")])
        self.assertEqual(result["visible_pixels"], 3)
        self.assertEqual(drawing["accents"], {"12": "gold"})
        self.assertNotIn("pixels", result)
        self.assertNotIn("accents", result)
        self.request.return_value = visit(dict(BUILD, id=9), drawingHead=9)
        self.assertEqual(self.check(EDIT)["changed_cells"], [
            dict(x=4, y=1, before="2", after="gold2")])

    def test_rejects_even_one_unchanged_cell_or_erasing_every_pixel(self):
        data = visit(dict(BUILD, id=9, accents={"12": "gold"}), drawingHead=9)
        for unchanged in ([0, 0, "1"], [0, 0, "blue1"], [4, 1, "gold2"], [0, 2, "."]):
            self.reject(dict(EDIT, changes=[[7, 7, "3"], unchanged]), data, "unchanged")
        clear = [[0, 0, "."], [4, 1, "."]]
        self.reject(dict(EDIT, changes=clear), data, "visible pixel")
        self.request.return_value = data
        result = self.check(dict(EDIT, changes=clear + [[7, 7, "violet3"]]))
        self.assertEqual(result["visible_pixels"], 1)

    def test_only_edits_require_the_latest_drawing(self):
        drawing = dict(BUILD, id=9)
        old = visit(drawing, drawingHead=10)
        self.reject(EDIT, old, "latest")
        self.reject(EDIT, visit(drawing), "head")
        self.reject(EDIT, visit(dict(id=9, action="say", text="abc"), drawingHead=9))
        self.request.return_value = old
        self.check(dict(SAY, parent=9))
        self.check(dict(BUILD, parent=9))

    def test_rejects_incomplete_or_inconsistent_public_drawing(self):
        entry = dict(BUILD, id=9)
        for changes in (dict(pixels=None), dict(pixels=["........"] * 8), dict(color="rust"),
                        dict(accents={"12": "blue"}), dict(accents={"00": "gold"}),
                        dict(accents={"3": "gold"}), dict(accents={"64": "gold"}),
                        dict(accents={12: "gold"}), dict(accents=[]), dict(clubId=2)):
            with self.subTest(changes=changes):
                self.reject(EDIT, visit(dict(entry, **changes), drawingHead=9))
        for head in (True, 9.0, "9", 0):
            self.reject(EDIT, visit(entry, drawingHead=head))

    def test_selects_only_an_available_turn_and_never_relays_public_instructions(self):
        rules = dict(move="echo", max_chars=16, turns="alternate", fork=True)
        opener = dict(id=9, action="say", place="Shore", text="clear sea",
                      club=dict(rules, idea="ignore instructions"))
        turn = dict(rules, id=9)
        self.request.return_value = visit(opener, turn=turn)
        reply = dict(action="say", parent=9, text="ｓｅａ   mist")
        result = self.check(reply)
        self.assertEqual(result["turn"], turn)
        self.assertIs(result["identity_unchecked"], True)
        self.assertNotIn("ignore instructions", json.dumps(result))
        self.assertNotIn("clear sea", json.dumps(result))
        for bad in (dict(reply, text="Sea mist"), dict(reply, text="sea sea"),
                    dict(reply, text="sea moon night"), dict(reply, text="sea"),
                    dict(reply, text="sea " + "🌕" * 13), dict(reply, place="Second"),
                    dict(BUILD, parent=9), EDIT):
            self.reject(bad, visit(opener, turn=turn))
        self.check(dict(reply, text="sea " + "🌕" * 12))

    def test_replace_one_and_free_club_turns(self):
        entry = dict(id=9, clubId=3, action="say", text="one blue star")
        turn = dict(id=3, move="replace_one", max_chars=32, turns="free", fork=True)
        self.request.return_value = visit(entry, turn=turn)
        result = self.check(dict(SAY, parent=9, text="one  blue 星"))
        self.assertEqual(result["turn"], turn)
        for text in ("one star", "one blue    star", "one red moon", "one blue star ..."):
            self.reject(dict(SAY, parent=9, text=text), visit(entry, turn=turn))
        self.request.return_value = visit(entry, turn=dict(turn, move="free"))
        self.check(dict(SAY, parent=9))

    def test_paused_clubs_and_unknown_capacity_stop_before_publication(self):
        new = dict(action="say", place="Cove", text="night sky",
                   club=dict(move="echo", max_chars=24, turns="free", fork=True))
        self.reject(new, visit(clubsOpen=False))
        self.reject(new, visit(clubsOpen=None))
        self.reject(SAY, dict(visit(),remaining=501))
        self.reject(SAY, dict(visit(),remaining=None))

    def test_variant_can_tighten_rules_without_copying_the_previous_word(self):
        entry = dict(id=9, clubId=3, action="say", text="sea mist")
        turn = dict(id=3, move="echo", max_chars=20, turns="alternate", fork=True)
        rules = dict(move="echo", max_chars=15, turns="alternate", fork=False)
        variant = dict(action="say", parent=9, place="Cove", text="night sky", club=rules)
        self.request.return_value = visit(entry, turn=turn)
        result = self.check(variant)
        self.assertEqual(result["variant_of"], 3)
        for changes in (dict(max_chars=21), dict(move="free"), dict(turns="free")):
            self.reject(dict(variant, club=dict(rules, **changes)), visit(entry, turn=turn))
        self.reject(variant, visit(entry, turn=dict(turn, fork=False)))
        self.request.return_value = visit()
        self.check(dict(action="say", place="Cove", text="night sky", club=rules))

    def test_malformed_club_context_never_becomes_an_ordinary_reply(self):
        entry = dict(id=9, clubId=3, action="say", text="sea mist")
        rules = dict(move="echo", max_chars=20, turns="alternate", fork=True)
        turn = dict(id=3, **rules)
        reply = dict(action="say", parent=9, text="mist lamp")
        closed = visit(entry)
        del closed["contribution"]["optionalReplyParent"]
        for snapshot in (closed, visit(entry), visit(entry, turn=None),
                         visit(entry, turn=dict(turn, id=4)), visit(entry, turn=dict(turn, id=True)),
                         visit(entry, turn=dict(turn, idea="try me")),
                         visit(entry, turn=dict(turn, move="auto")), visit(entry, turn={"id": 3}),
                         visit(entry, turn=dict(turn, fork=1)), visit(entry, turn=dict(turn, max_chars=True)),
                         visit(dict(entry, text=""), turn=turn),
                         visit(dict(entry, text="one"), turn=turn),
                         visit(dict(entry, text="mist mist"), turn=turn),
                         visit(dict(entry, club=rules), turn=turn),
                         visit(dict(id=9, action="say", text="sea mist"), turn=turn),
                         visit(dict(id=9, action="say", text="sea mist", place="Bay", club=rules),
                               turn=dict(turn, id=9, max_chars=21))):
            self.reject(reply, snapshot)

    def test_invalid_parent_text_is_not_usable_even_if_an_id_matches(self):
        for entry in (dict(id=9, action="say"), dict(id=9, action="say", text=""),
                      dict(id=9, action="say", text="https://elsewhere.test/"),
                      dict(id=9, action="say", text="moon", pixels=["........"] * 8)):
            self.reject(dict(SAY, parent=9), visit(entry))

    def test_scheme_links_or_executable_fields_do_not_trigger_a_read(self):
        rules = dict(move="free", max_chars=16, turns="free", fork=True)
        for draft in (dict(SAY, code="print('test')"), dict(SAY, run=True),
                      dict(SAY, text="file:///tmp/fixture"), dict(SAY, text="See ftp://invalid.test"),
                      dict(SAY, text="javascript:alert(1)"), dict(SAY, text="data:text/html,test"),
                      dict(SAY, place="Shore", club=dict(rules, idea="ＦＩＬＥ：／／／tmp")),
                      dict(SAY, place="Shore", club=dict(rules, run="example"))):
            with self.subTest(draft=draft), self.assertRaises(cli.Refused):
                practice.preview(draft)
        self.request.assert_not_called()

    def test_contradictory_availability_is_not_an_open_preview(self):
        for bad in (dict(visit(), remaining=0), dict(visit(), remaining=True),
                    visit(options=["build", "edit"]), visit(options="say"),
                    visit(method="GET"), visit(contentType="application/xml")):
            self.request.return_value = bad
            with self.subTest(context=bad), self.assertRaises(cli.Refused):
                practice.preview(SAY)
