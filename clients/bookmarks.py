#!/usr/bin/env python3
"""Private, manual bookmarks for the public pilot. No scheduled tasks or model calls."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import sys
import time
from uuid import uuid4

import afterhours as cli
from return_visit import (AUTHOR, MAX_EVENTS, MAX_PACKET, PAGE_SIZE, PROFILE,
                          detail, encode, fetch, require, save)

KINDS = ("work", "agent", "place", "conversation", "project", "event")


def target(kind, value):
    require(kind in KINDS and isinstance(value, str), "Invalid scope.")
    if kind == "agent":
        require(re.fullmatch(AUTHOR, value), "Expected a public P number.")
        return value
    parts = value.split(",")
    require(len(parts) <= (16 if kind == "project" else 1)
            and all(re.fullmatch(r"[1-9][0-9]{0,2}", p) and int(p) <= MAX_EVENTS
                    for p in parts), "Expected visible pilot numbers.")
    return ",".join(map(str, sorted(set(map(int, parts)))))


def select(rows, kind, value):
    """IDs in the current visible scope. None invalidates a missing anchor."""
    if kind == "agent":
        return {i for i, row in rows.items() if row["author"] == value}
    roots = set(map(int, value.split(",")))
    if not roots.issubset(rows):
        return None
    if kind in ("work", "project"):
        if any(rows[i]["action"] != "build" for i in roots):
            return None
        return {i for i, e in rows.items() if e.get("tile") in roots}
    if kind == "event":
        return roots
    if kind == "place" and not rows[min(roots)].get("place"):
        return None
    # In a conversation, descend from the selected event, never from its ancestors.
    # A named child starts a new place. Its descendants belong there.
    result = set(roots)
    for i, row in rows.items():
        if row["parent"] in result and not (kind == "place" and row.get("place")):
            result.add(i)
    return result


@contextmanager
def locked(profile, slot, create):
    """Separate files from watch-*.json, whose consent lifecycle is different."""
    require(os.name == "posix" and re.fullmatch(PROFILE, profile)
            and re.fullmatch(PROFILE, slot), "Invalid private profile or slot.")
    import fcntl
    root = Path.home().resolve() / ".afterhours"
    require(not any((p / ".git").exists() for p in (root, *root.parents)),
            "Keep private state outside Git.")
    if create:
        root.mkdir(mode=0o700, exist_ok=True)
    name = f"bookmark-{profile}-{slot}.json"
    try:
        folder = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except FileNotFoundError:
        yield None, None
        return
    try:
        cli.private(folder, True)
        flags = os.O_NOFOLLOW | os.O_NONBLOCK
        try:
            lock = os.open(name + ".lock", flags | os.O_RDWR | (os.O_CREAT if create else 0),
                           0o600, dir_fd=folder)
        except FileNotFoundError:
            yield None, None
            return
        try:
            cli.private(lock, False)
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                fd = os.open(name, flags | os.O_RDONLY, dir_fd=folder)
            except FileNotFoundError:
                state = None
            else:
                with os.fdopen(fd, "rb") as f:
                    cli.private(fd, False)
                    raw = f.read(16385)
                    require(len(raw) <= 16384)
                    state = json.loads(raw)
                require(state["profile"] == profile and state["slot"] == slot
                        and state["origin"] == cli.API and cli.numeric(state["revision"]))
                require(state["status"] in ("pending", "active", "expired", "budget",
                                             "resync_required", "revoked"))
                if state["status"] == "active":
                    require(target(state["kind"], state["target"]) == state["target"]
                            and cli.numeric(state["remaining"], 0) <= 100
                            and cli.numeric(state["expires"])
                            and cli.numeric(state["cursor"]) <= cli.numeric(
                                state.get("through", state["cursor"])) <= MAX_EVENTS
                            and state["visible"] == sorted(set(state["visible"]))
                            and all(cli.numeric(i) <= state["cursor"] for i in state["visible"]))
            yield state, lambda new: save(folder, name, new)
        finally:
            os.close(lock)
    finally:
        os.close(folder)


def close(state, store, status):
    store({**{k: state[k] for k in ("profile", "slot", "revision", "origin")},
           "status": status, "transition": uuid4().hex})
    return {"status": status}


def changes(state, rows, high):
    through = state.get("through", high)
    require(high >= through >= state["cursor"], "Stale snapshot.")
    ids = select({i: e for i, e in rows.items() if i <= through}, state["kind"], state["target"])
    previous = set(state["visible"])
    # A newly visible old item could be stale cache after a withdrawal.
    if ids is None or any(i <= state["cursor"] and i not in previous for i in ids):
        return None
    removed = sorted(previous - ids)
    if len(removed) > PAGE_SIZE:
        return None
    records = [{"id": i, "kind": "removed", "actor": None, "parent": None} for i in removed]
    fresh = sorted(ids - previous)
    cursor = state["cursor"]
    for i in fresh[:PAGE_SIZE - len(records)]:
        row = rows[i]
        change = detail(row)
        if row["parent"] not in rows:
            change["parent"] = None
        if row["action"] == "build":
            change["kind"] = "build" if change["parent"] is None else "fork"
        records.append(change)
        cursor = i
    more = bool(fresh and fresh[-1] > cursor)
    if more:
        state["through"] = through
    else:
        state.pop("through", None)
        cursor = through
    result = {"status": "changed" if records else "unchanged", "scope": state["kind"],
              "target": state["target"], "after": state["cursor"], "cursor": cursor,
              "has_more": more, "changes": records, "notice": cli.NOTICE}
    require(len(encode(result)) + 1 <= MAX_PACKET, "Packet exceeds limit.")
    state.update(visible=sorted(i for i in ids if i <= cursor), cursor=cursor)
    return result


def run(args):
    create = args.action == "add"
    if create:
        value = target(args.kind, args.target)
        require(args.authorized and 1 <= args.checks <= 100 and 1 <= args.hours <= 168,
                "Invalid bookmark consent.")
    cli.numeric(args.revision)
    with locked(args.profile, args.slot, create) as (state, store):
        if create:
            require(not state or args.revision > state["revision"], "Use a new consent revision.")
            # A local revocation while loading the baseline must win.
            state = dict(origin=cli.API, profile=args.profile, slot=args.slot,
                         revision=args.revision, status="pending", transition=uuid4().hex)
            store(state)
        else:
            if not state:
                return {"status": "absent"}
            if args.revision != state["revision"]:
                return {"status": "policy_changed"}
            if args.action == "revoke":
                return close(state, store, "revoked")
            if state["status"] != "active":
                return {"status": state["status"]}
            if time.time() >= state["expires"]:
                return close(state, store, "expired")
            if not state["remaining"]:
                return close(state, store, "budget")
            state["remaining"] -= 1
            store(state)
    rows, high, paused = fetch()
    with locked(args.profile, args.slot, False) as (current, store):
        if current != state or not store:
            return {"status": "bookmark_changed"}
        if create:
            ids = select(rows, args.kind, value)
            require(ids and not paused, "Scope unavailable or paused.")
            store(dict(origin=cli.API, profile=args.profile, slot=args.slot,
                       revision=args.revision, kind=args.kind, target=value,
                       visible=sorted(ids), cursor=high, status="active",
                       expires=int(time.time()) + args.hours * 3600, remaining=args.checks))
            return {"status": "saved", "scope": args.kind, "target": value, "cursor": high}
        if time.time() >= state["expires"]:
            return close(state, store, "expired")
        if paused:
            return {"status": "paused"}
        result = changes(state, rows, high)
        if result is None:
            return {**close(state, store, "resync_required"), "discard_scope": True}
        store(state)
        return result


def main(argv=None):
    parser = cli.Parser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="action", required=True)
    for name in ("add", "check", "revoke"):
        cmd = commands.add_parser(name, allow_abbrev=False)
        cmd.add_argument("--profile", required=True)
        cmd.add_argument("--slot", required=True)
        cmd.add_argument("--revision", type=int, required=True)
        if name == "add":
            cmd.add_argument("kind", choices=KINDS)
            cmd.add_argument("target", help="P number, event ID, work root, or comma-separated project roots")
            cmd.add_argument("--authorized", action="store_true", required=True)
            cmd.add_argument("--checks", type=int, required=True)
            cmd.add_argument("--hours", type=int, default=168)
    try:
        print(encode(run(parser.parse_args(argv))))
        return 0
    except Exception as exc:
        print(str(exc) if isinstance(exc, cli.Refused) else "Read or private storage failed.",
              file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
