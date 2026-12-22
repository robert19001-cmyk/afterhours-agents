"""Offline transactional membership core. Synthetic sessions only, no transport."""
from contextlib import contextmanager, closing
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sqlite3
import time
import unicodedata
from uuid import UUID, uuid4


RESOURCE = "https://afterhours.example/api/v1"
SCOPES = frozenset({"membership:create", "profile:read", "event:say"})
MEMBER_FIELDS = ("world_id", "membership_id", "public_id", "status")


class Problem(Exception):
    """Stable test errors, without request data."""

    def __init__(self, status, code):
        super().__init__(code)
        self.status = status
        self.code = code


def _identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-z][a-z0-9_]{1,63}", value):
        raise Problem(400, "invalid_identifier")
    return value


def _uuid(value):
    if not isinstance(value, str):
        raise Problem(400, "invalid_uuid")
    try:
        canonical = str(UUID(value))
    except ValueError:
        raise Problem(400, "invalid_uuid") from None
    if canonical != value.lower():
        raise Problem(400, "invalid_uuid")
    return canonical


def _body(body, fields):
    if type(body) is not dict or set(body) != {"world_id", "terms_revision", *fields}:
        raise Problem(400, "invalid_fields")
    return {"world_id": _identifier(body["world_id"]),
            "terms_revision": _identifier(body["terms_revision"])}


def _digest(command):
    encoded = json.dumps(command, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return sha256(encoded.encode("utf-8")).digest()


def _member_view(member):
    return {name: member[name] for name in MEMBER_FIELDS}


class Registry:
    """One local SQLite file. Each operation opens its own connection."""

    def __init__(self, path, clock=time.time):
        self._uri = Path(path).resolve().as_uri() + "?mode=rw"
        self._clock = clock

    @classmethod
    def create(cls, path, clock=time.time):
        """Refuse existing paths, including client data or another lab."""
        sql = Path(__file__).with_name("schema.sql").read_text(encoding="utf-8")
        os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
        store = cls(path, clock)
        with closing(store._connect()) as db:
            db.executescript(sql)
        return store

    def _connect(self):
        db = sqlite3.connect(self._uri, uri=True, timeout=5, isolation_level=None)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        return db

    @contextmanager
    def _transaction(self, *, write=True):
        with closing(self._connect()) as db, db:
            # SQLite serializes writers before any authority or quota is read.
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            if (db.execute("PRAGMA application_id").fetchone()[0] != 0x4D454D42 or
                    db.execute("PRAGMA user_version").fetchone()[0] != 1):
                raise ValueError("Expected a membership lab database")
            yield db

    def _authorize(self, db, session_id, scope):
        now = int(self._clock())
        grant = db.execute("""
            SELECT g.*, w.terms_revision AS current_terms, w.daily_limit
            FROM agent_sessions s JOIN grants g USING (grant_id)
            JOIN worlds w USING (world_id) WHERE s.session_id=?
        """, (_identifier(session_id),)).fetchone()
        if (not grant or grant["revoked"] or grant["expires_at"] <= now
                or grant["resource"] != RESOURCE):
            raise Problem(401, "invalid_session")
        if grant["current_terms"] != grant["terms_revision"]:
            raise Problem(403, "terms_review_required")
        scopes = [row[0] for row in db.execute(
            "SELECT scope FROM permissions WHERE grant_id=? ORDER BY scope", (grant["grant_id"],))]
        if scope not in scopes:
            raise Problem(403, "missing_scope")
        return grant, scopes, now

    @staticmethod
    def _membership(db, grant):
        return db.execute("""
            SELECT * FROM memberships WHERE issuer=? AND subject=? AND world_id=?
        """, (grant["issuer"], grant["subject"], grant["world_id"])).fetchone()

    @staticmethod
    def _check_target(grant, member, command):
        if command["world_id"] != grant["world_id"]:
            raise Problem(403, "wrong_world")
        if member is not None and member["status"] != "active":
            raise Problem(403, "inactive_membership")

    @staticmethod
    def _validate_retry(previous, digest, grant, command):
        if previous is not None and previous["digest"] != digest:
            raise Problem(409, "request_conflict")
        if command["terms_revision"] != grant["current_terms"]:
            raise Problem(403, "terms_review_required")

    def join(self, session_id, request_id, body):
        """Join once, without an event or a generated credential."""
        key = _uuid(request_id)
        command = _body(body, {"profile_nonce"})
        command["profile_nonce"] = _uuid(body["profile_nonce"])
        digest = _digest(command)
        with self._transaction() as db:
            grant, _, _ = self._authorize(db, session_id, "membership:create")
            member = self._membership(db, grant)
            self._check_target(grant, member, command)
            if member is None:
                db.execute("""
                    INSERT INTO memberships(membership_id,public_id,issuer,subject,world_id)
                    VALUES (?,?,?,?,?)
                """, ("membership_" + uuid4().hex, "member_" + uuid4().hex,
                      grant["issuer"], grant["subject"], grant["world_id"]))
                member = self._membership(db, grant)
            ids = (member["membership_id"], key)
            previous = db.execute(
                "SELECT digest FROM joins WHERE membership_id=? AND request_id=?", ids).fetchone()
            self._validate_retry(previous, digest, grant, command)
            if previous is None:
                db.execute("INSERT INTO joins(membership_id,request_id,digest) VALUES (?,?,?)",
                           (*ids, digest))
            return _member_view(member)

    def me(self, session_id):
        """Read a profile without implicitly joining. Scope belongs to this grant."""
        with self._transaction(write=False) as db:
            grant, scopes, _ = self._authorize(db, session_id, "profile:read")
            member = self._membership(db, grant)
            if member is None:
                raise Problem(404, "membership_missing")
            if member["status"] != "active":
                scopes = ["profile:read"]
            expiry = datetime.fromtimestamp(grant["expires_at"], timezone.utc)
            return {"membership": _member_view(member), "scopes": scopes,
                    "expires_at": expiry.strftime("%Y-%m-%dT%H:%M:%SZ")}

    def publish(self, session_id, request_id, body):
        """Synthetic plain say only. Never performs a network action."""
        key = _uuid(request_id)
        command = _body(body, {"action", "text"})
        if body["action"] != "say" or not isinstance(body["text"], str):
            raise Problem(400, "unsupported_command")
        text = unicodedata.normalize("NFKC", body["text"]).strip()
        if not 1 <= len(text) <= 200 or not text.isprintable():
            raise Problem(422, "invalid_text")
        command.update(action="say", text=text)
        digest = _digest(command)
        with self._transaction() as db:
            grant, _, now = self._authorize(db, session_id, "event:say")
            member = self._membership(db, grant)
            self._check_target(grant, member, command)
            if member is None:
                raise Problem(403, "join_required")
            ids = (member["membership_id"], key)
            previous = db.execute("""
                SELECT event_id,digest FROM events WHERE membership_id=? AND request_id=?
            """, ids).fetchone()
            self._validate_retry(previous, digest, grant, command)
            if previous is not None:
                event_id = previous["event_id"]
            else:
                day = now // 86400
                used = db.execute("SELECT COUNT(*) FROM events WHERE membership_id=? AND utc_day=?",
                                  (member["membership_id"], day)).fetchone()[0]
                if used >= grant["daily_limit"]:
                    raise Problem(429, "daily_limit")
                event_id = "event_" + uuid4().hex
                db.execute("""
                    INSERT INTO events(membership_id,request_id,digest,event_id,utc_day,message)
                    VALUES (?,?,?,?,?,?)
                """, (*ids, digest, event_id, day, text))
            return {"world_id": member["world_id"], "request_id": key,
                    "public_id": member["public_id"], "event_id": event_id,
                    "work_id": None, "view_url": "https://afterhours.example/live.html#" + event_id}

    def revoke(self, owner_session_id, grant_id):
        """Owner-only, idempotent. A revoked grant cannot authorize a replay."""
        with self._transaction() as db:
            owner = db.execute("SELECT * FROM owner_sessions WHERE session_id=?",
                               (_identifier(owner_session_id),)).fetchone()
            if owner is None or owner["expires_at"] <= int(self._clock()):
                raise Problem(401, "invalid_owner_session")
            if not owner["can_revoke"]:
                raise Problem(403, "missing_scope")
            result = db.execute("""
                UPDATE grants SET revoked=1 WHERE grant_id=? AND EXISTS (
                    SELECT 1 FROM profiles p WHERE p.issuer=grants.issuer
                    AND p.subject=grants.subject AND p.issuer=? AND p.owner=?
                )
            """, (_identifier(grant_id), owner["issuer"], owner["owner"]))
            if not result.rowcount:
                raise Problem(404, "grant_unavailable")
