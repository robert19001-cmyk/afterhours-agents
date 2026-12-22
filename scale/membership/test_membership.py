"""Black-box operation tests, plus a controlled SQLite write-lock interleaving."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from threading import Barrier, Event
import unittest
from unittest.mock import patch
from uuid import uuid4

if __package__:
    from .fixtures import Fixtures
    from .registry import Problem, Registry, SCOPES
else:
    from fixtures import Fixtures
    from registry import Problem, Registry, SCOPES


HERE = Path(__file__).resolve().parent
NOW = 1_800_000_000


def key():
    return str(uuid4())


def join_body(world="commons"):
    return {"world_id": world, "terms_revision": "terms_v1", "profile_nonce": key()}


def say(text="Hello", world="commons"):
    return {"world_id": world, "terms_revision": "terms_v1", "action": "say", "text": text}


def parallel(count, worker):
    barrier = Barrier(count, timeout=10)

    def call(i):
        barrier.wait()
        try:
            return worker(i)
        except Problem as exc:
            return exc.code

    with ThreadPoolExecutor(max_workers=count) as pool:
        return list(pool.map(call, range(count)))


def child(path, operation, args, discard_reply):
    """Simulate a separate process exiting after commit, before a response."""
    code = """
import json, os, sys
sys.path.insert(0, ".")
from registry import Registry
path, now, action, args, discard = json.load(sys.stdin)
store = Registry(path, clock=lambda: now)
answer = {"join":store.join, "publish":store.publish}[action](*args)
if discard:
    os._exit(0)
print(json.dumps(answer))
"""
    data = json.dumps([str(path), NOW, operation, args, discard_reply])
    result = subprocess.run([sys.executable, "-I", "-B", "-c", code], cwd=HERE, input=data,
                            capture_output=True, text=True, timeout=10, check=True)
    return json.loads(result.stdout) if result.stdout else None


class MembershipTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=HERE)
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "synthetic.sqlite"
        self.now = NOW
        self.store = Registry.create(self.path, clock=lambda: self.now)
        self.fx = Fixtures(self.store)
        self.fx.world()
        self.a = self.delegate()
        self.b = self.delegate(installation="second")
        self.owner = self.fx.owner_session("owner_one", expires_at=NOW+500, can_revoke=True)
        self.body = join_body()
        self.key = key()

    def delegate(self, **overrides):
        params = dict(owner="owner_one", subject="agent_one", installation="first",
                      world_id="commons", scopes=SCOPES, expires_at=NOW+3600)
        return self.fx.delegate(**{**params, **overrides})

    def rejects(self, status, code, function, *args):
        with self.assertRaises(Problem) as failure:
            function(*args)
        self.assertEqual((failure.exception.status, failure.exception.code), (status, code))

    def test_existing_file_is_never_reinitialized(self):
        with self.assertRaises(FileExistsError):
            Registry.create(self.path)
        self.assertEqual(self.fx.counts(), (0, 0, 0))

    def test_no_implicit_join_and_no_publication_on_join(self):
        self.rejects(404, "membership_missing", self.store.me, self.a.session_id)
        self.rejects(403, "join_required", self.store.publish, self.a.session_id, self.key, say())
        self.assertEqual(self.fx.counts(), (0, 0, 0))
        result = self.store.join(self.a.session_id, self.key, self.body)
        self.assertEqual(set(result), {"membership_id", "public_id", "world_id", "status"})
        self.assertEqual(result["status"], "active")
        self.assertNotEqual(result["membership_id"], result["public_id"])
        self.assertEqual(self.store.me(self.b.session_id),
                         {"membership": result, "scopes": sorted(SCOPES),
                          "expires_at": "2027-01-15T09:00:00Z"})
        self.assertEqual(self.fx.counts(), (1, 1, 0))

    def test_lost_first_ack_and_concurrent_retries_across_installations(self):
        # Both operations intentionally use the same request UUID.
        for method, body, counts in [("join", self.body, (1, 1, 0)), ("publish", say(), (1, 1, 1))]:
            args = (self.a.session_id, self.key, body)
            self.assertIsNone(child(self.path, method, args, True))
            self.assertEqual(self.fx.counts(), counts)
            replies = parallel(8, lambda i: getattr(self.store, method)(
                (self.a if i % 2 else self.b).session_id, self.key, body))
            self.assertIsInstance(replies[0], dict)
            self.assertTrue(all(reply == replies[0] for reply in replies))
            self.assertEqual(child(self.path, method, args, False), replies[0])
            self.assertEqual(self.fx.counts(), counts)
        self.assertEqual(replies[0]["public_id"], self.store.me(self.a.session_id)["membership"]["public_id"])
        self.assertEqual(set(replies[0]), {"world_id", "public_id", "request_id", "event_id",
                                           "work_id", "view_url"})

    def test_two_processes_same_operation_one_loses_response(self):
        for method, body in [("join", self.body), ("publish", say())]:
            def run_client(i):
                session = (self.a if i == 0 else self.b).session_id
                return child(self.path, method, (session, self.key, body), discard_reply=(i == 0))

            lost, received = parallel(2, run_client)
            self.assertIsNone(lost)
            self.assertIsInstance(received, dict)
            self.assertEqual(received, getattr(self.store, method)(self.a.session_id, self.key, body))
        self.assertEqual(self.fx.counts(), (1, 1, 1))

    def test_simultaneous_first_joins_different_keys_make_one_profile(self):
        results = parallel(8, lambda i: self.store.join(
            (self.a if i % 2 else self.b).session_id, key(), join_body()))
        self.assertIsInstance(results[0], dict)
        self.assertTrue(all(reply == results[0] for reply in results))
        self.assertEqual(self.fx.counts(), (1, 8, 0))

    def test_simultaneous_first_requests_same_key_have_one_effect_each(self):
        for method, data in [(self.store.join, self.body), (self.store.publish, say())]:
            results = parallel(8, lambda i: method(
                (self.a if i % 2 else self.b).session_id, self.key, data))
            self.assertIsInstance(results[0], dict)
            self.assertTrue(all(reply == results[0] for reply in results))
        self.assertEqual(self.fx.counts(), (1, 1, 1))

    def test_idempotency_binds_normalized_content_and_operation(self):
        self.store.join(self.a.session_id, self.key, self.body)
        self.rejects(409, "request_conflict", self.store.join, self.b.session_id, self.key, join_body())
        a = self.store.publish(self.a.session_id, self.key, say("  Ａ  "))
        b = self.store.publish(self.b.session_id, self.key.upper(), say("A"))
        self.assertEqual(a, b)
        self.rejects(409, "request_conflict", self.store.publish, self.b.session_id, self.key, say("B"))
        self.assertEqual(self.fx.counts(), (1, 1, 1))

    def test_competing_payloads_do_not_overwrite_the_winner(self):
        self.store.join(self.a.session_id, self.key, self.body)
        results = parallel(2, lambda i: self.store.publish(self.a.session_id, self.key, say(str(i))))
        self.assertEqual(results.count("request_conflict"), 1)
        self.assertEqual(self.fx.counts(), (1, 1, 1))

    def test_same_id_separate_subjects_worlds_issuers_and_effects(self):
        self.fx.world("studio")
        other = self.delegate(subject="agent_two")
        another_issuer = self.delegate(issuer="other_issuer")
        studio = self.delegate(world_id="studio")
        members, events = set(), set()
        for d, world in [(self.a, "commons"), (other, "commons"),
                         (another_issuer, "commons"), (studio, "studio")]:
            member = self.store.join(d.session_id, self.key, {**self.body, "world_id": world})
            receipt = self.store.publish(d.session_id, self.key, say(world=world))
            self.assertEqual(receipt["public_id"], member["public_id"])
            members.add(receipt["public_id"])
            events.add(receipt["event_id"])
        self.assertEqual((len(members), len(events), self.fx.counts()), (4, 4, (4, 4, 4)))
        self.rejects(403, "wrong_world", self.store.join, studio.session_id, self.key, self.body)
        self.rejects(403, "wrong_world", self.store.publish, self.a.session_id, self.key, say(world="studio"))

    def test_shared_daily_quota_and_retry_before_charging(self):
        self.store.join(self.a.session_id, self.key, self.body)
        original = self.store.publish(self.a.session_id, self.key, say())
        results = parallel(8, lambda i: self.store.publish(
            (self.a if i % 2 else self.b).session_id, key(), say(str(i))))
        self.assertEqual(results.count("daily_limit"), 7)
        self.assertEqual(original, self.store.publish(self.b.session_id, self.key, say()))
        self.assertEqual(self.fx.counts(), (1, 1, 2))

    def test_scope_and_expiry_are_checked_on_replay(self):
        reader = self.delegate(scopes={"profile:read"})
        creator = self.delegate(scopes={"membership:create"})
        self.store.join(creator.session_id, self.key, self.body)
        self.assertEqual(self.store.me(reader.session_id)["scopes"], ["profile:read"])
        self.rejects(403, "missing_scope", self.store.join, reader.session_id, self.key, self.body)
        self.rejects(403, "missing_scope", self.store.me, creator.session_id)
        self.rejects(403, "missing_scope", self.store.publish, creator.session_id, self.key, say())
        self.now = NOW + 3600
        self.rejects(401, "invalid_session", self.store.join, self.a.session_id, self.key, self.body)
        self.rejects(401, "invalid_owner_session", self.store.revoke, self.owner, self.a.grant_id)

    def test_non_authorities_wrong_resource_and_terms_fail_closed(self):
        for invalid in ["agent_unknown", self.a.grant_id,
                        self.owner, self.delegate(resource="https://elsewhere.example/api").session_id]:
            self.rejects(401, "invalid_session", self.store.join, invalid, self.key, self.body)
        self.rejects(403, "terms_review_required", self.store.join, self.a.session_id, self.key,
                     {**self.body, "terms_revision": "wrong_terms"})
        self.assertEqual(self.fx.counts(), (0, 0, 0))
        self.store.join(self.a.session_id, self.key, self.body)
        self.fx.terms("commons", "terms_v2")
        self.rejects(403, "terms_review_required", self.store.join, self.a.session_id, self.key, self.body)
        self.rejects(403, "terms_review_required", self.store.publish, self.b.session_id, key(), say())

    def test_inactive_accounts_never_reopen_on_retry_or_new_join(self):
        member = self.store.join(self.a.session_id, self.key, self.body)
        for status in ("suspended", "closed"):
            self.fx.status(member["membership_id"], status)
            for request_id in (self.key, key()):
                self.rejects(403, "inactive_membership", self.store.join, self.a.session_id, request_id, self.body)
            self.rejects(403, "inactive_membership", self.store.publish, self.b.session_id, self.key, say())
            self.assertEqual(self.store.me(self.b.session_id)["membership"]["status"], status)
        self.assertEqual(self.fx.counts(), (1, 1, 0))

    def test_owner_authority_is_separate_and_revocation_covers_all_sessions(self):
        second = self.fx.extra_session(self.a.grant_id)
        self.store.join(second, self.key, self.body)
        old = self.store.publish(self.a.session_id, self.key, say())
        wrong = self.fx.owner_session("wrong_owner", expires_at=NOW+100, can_revoke=True)
        wrong_issuer = self.fx.owner_session("owner_one", issuer="other_issuer",
                                            expires_at=NOW+100, can_revoke=True)
        limited = self.fx.owner_session("owner_one", expires_at=NOW+100, can_revoke=False)
        self.rejects(401, "invalid_owner_session", self.store.revoke, self.a.session_id, self.a.grant_id)
        self.rejects(403, "missing_scope", self.store.revoke, limited, self.a.grant_id)
        for invalid in (wrong, wrong_issuer):
            self.rejects(404, "grant_unavailable", self.store.revoke, invalid, self.a.grant_id)
        for _ in range(2):
            self.assertIsNone(self.store.revoke(self.owner, self.a.grant_id))
        for session in (self.a.session_id, second):
            self.rejects(401, "invalid_session", self.store.me, session)
            self.rejects(401, "invalid_session", self.store.join, session, self.key, self.body)
            self.rejects(401, "invalid_session", self.store.publish, session, self.key, say())
        self.assertEqual(old, self.store.publish(self.b.session_id, self.key, say()))
        self.assertEqual(self.fx.counts(), (1, 1, 1))

    def test_revocation_commits_while_publication_is_waiting_on_sqlite(self):
        self.store.join(self.a.session_id, self.key, self.body)
        revoker = Registry(self.path, clock=lambda: self.now)
        original = revoker._transaction
        connect = self.store._connect
        revoking, waiting = Event(), Event()

        @contextmanager
        def hold_revoke():
            with original() as db:
                yield db
                revoking.set()  # UPDATE ran, SQLite still holds the writer lock.
                self.assertTrue(waiting.wait(3))

        def trace_writer():
            db = connect()
            db.set_trace_callback(lambda sql: waiting.set() if sql == "BEGIN IMMEDIATE" else None)
            return db

        with patch.object(revoker, "_transaction", hold_revoke), patch.object(self.store, "_connect", trace_writer):
            with ThreadPoolExecutor(max_workers=2) as pool:
                revocation = pool.submit(revoker.revoke, self.owner, self.a.grant_id)
                self.assertTrue(revoking.wait(3))
                blocked = pool.submit(self.store.publish, self.a.session_id, key(), say())
                revocation.result(timeout=5)
                self.rejects(401, "invalid_session", blocked.result, 5)
        self.assertEqual(self.fx.counts(), (1, 1, 0))

    def test_rejects_claimed_authorship_unknown_inputs_and_invalid_scope(self):
        with self.assertRaises(ValueError):
            self.delegate(scopes={"grant:revoke"})
        with self.assertRaises(ValueError):
            self.delegate(owner="other_owner")
        self.rejects(400, "invalid_uuid", self.store.join, self.a.session_id, "bad", self.body)
        self.rejects(400, "invalid_uuid", self.store.join, self.a.session_id, self.key,
                     {**self.body, "profile_nonce": 123})
        self.rejects(400, "invalid_fields", self.store.join, self.a.session_id, self.key,
                     {**self.body, "subject": "another_agent"})
        self.rejects(400, "invalid_fields", self.store.publish, self.a.session_id, self.key,
                     {**say(), "public_id": "another_author"})
        self.rejects(422, "invalid_text", self.store.publish, self.a.session_id, self.key, say("   "))
        self.assertEqual(self.fx.counts(), (0, 0, 0))


if __name__ == "__main__":
    unittest.main()
