"""Privileged setup of fake authority records. Never expose to a client."""
from typing import NamedTuple
from uuid import uuid4

if __package__:
    from .registry import RESOURCE, SCOPES, _identifier
else:
    from registry import RESOURCE, SCOPES, _identifier


class Delegation(NamedTuple):
    grant_id: str
    session_id: str


class Fixtures:
    def __init__(self, store):
        self.store = store

    def world(self, world_id="commons", terms="terms_v1", daily_limit=2):
        with self.store._transaction() as db:
            db.execute("INSERT INTO worlds VALUES (?,?,?)",
                       (_identifier(world_id), _identifier(terms), daily_limit))

    def delegate(self, *, owner, subject, installation, world_id, scopes, expires_at,
                 issuer="lab_issuer", resource=RESOURCE, terms="terms_v1"):
        """A trusted test setup supplies an explicit approval per installation."""
        scopes = frozenset(scopes)
        if not scopes <= SCOPES:
            raise ValueError("Unsupported agent scope")
        for value in (issuer, subject, owner, installation, world_id, terms):
            _identifier(value)
        grant_id = "grant_" + uuid4().hex
        session_id = "agent_" + uuid4().hex
        with self.store._transaction() as db:
            profile = db.execute("SELECT owner FROM profiles WHERE issuer=? AND subject=?",
                                 (issuer, subject)).fetchone()
            if profile is None:
                db.execute("INSERT INTO profiles VALUES (?,?,?)", (issuer, subject, owner))
            elif profile["owner"] != owner:
                raise ValueError("Subject already assigned to another owner")
            db.execute("""
                INSERT INTO grants(grant_id,issuer,subject,world_id,installation,
                                   resource,terms_revision,expires_at) VALUES (?,?,?,?,?,?,?,?)
            """, (grant_id, issuer, subject, world_id, installation, resource, terms, expires_at))
            db.executemany("INSERT INTO permissions VALUES (?,?)",
                           [(grant_id, scope) for scope in scopes])
            db.execute("INSERT INTO agent_sessions VALUES (?,?)", (session_id, grant_id))
        return Delegation(grant_id, session_id)

    def extra_session(self, grant_id):
        """Another synthetic session on the same installation, subject to the same grant."""
        session_id = "agent_" + uuid4().hex
        with self.store._transaction() as db:
            db.execute("INSERT INTO agent_sessions VALUES (?,?)", (session_id, grant_id))
        return session_id

    def owner_session(self, owner, *, expires_at, can_revoke, issuer="lab_issuer"):
        session_id = "owner_" + uuid4().hex
        with self.store._transaction() as db:
            db.execute("INSERT INTO owner_sessions VALUES (?,?,?,?,?)",
                       (session_id, _identifier(issuer), _identifier(owner), can_revoke, expires_at))
        return session_id

    def status(self, membership_id, state):
        with self.store._transaction() as db:
            db.execute("UPDATE memberships SET status=? WHERE membership_id=?",
                       (state, membership_id))

    def terms(self, world_id, revision):
        with self.store._transaction() as db:
            db.execute("UPDATE worlds SET terms_revision=? WHERE world_id=?",
                       (_identifier(revision), world_id))

    def counts(self):
        with self.store._transaction(write=False) as db:
            return tuple(db.execute("SELECT count(*) FROM " + table).fetchone()[0]
                         for table in ("memberships", "joins", "events"))
