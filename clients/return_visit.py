#!/usr/bin/env python3
"""Read one public v0 tile. Optional private, one-shot watch. No model or posting."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import sys
import time
from uuid import uuid4

import afterhours as cli

MAX_PACKET = 4096
PAGE_SIZE = 5
MAX_EVENTS = 500
PROFILE = r"[a-z][a-z0-9_]{0,31}"
AUTHOR = r"P[1-9][0-9]{0,15}"


def encode(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=True)


def require(ok, message="Invalid public snapshot."):
    if not ok:
        raise cli.Refused(message)


def drawing(row):
    """Project a v0 screenshot into canonical ink, including palette-only edits."""
    pixels, color = row["pixels"], row["color"]
    require(color in cli.PALETTES and isinstance(pixels, list) and len(pixels) == 8
            and all(isinstance(s, str) and re.fullmatch(r"[.123]{8}", s) for s in pixels)
            and "".join(pixels).strip("."))
    accents = row.get("accents", {})
    require(all(pixels[int(k) // 8][int(k) % 8] != "." and c != color
                for k, c in accents.items()))
    return [accents.get(str(i), "") + v for i, v in enumerate("".join(pixels))]


def fetch():
    """Only public GET. The complete bounded record is needed to detect removals."""
    db = cli.request(cli.API + "?view=snapshot")
    require(type(db["paused"]) is bool and cli.numeric(db["capacity"]) == MAX_EVENTS
            and isinstance(db["events"], list) and isinstance(db["tileHeads"], list))
    high = MAX_EVENTS - cli.numeric(db["remaining"], 0)
    require(0 <= high <= MAX_EVENTS)
    rows, heads = {}, {}
    previous = 0
    for raw in db["events"]:
        e = cli.event(raw)
        i, parent, action = e["id"], e["parent"], e["action"]
        require(previous < i <= high and re.fullmatch(AUTHOR, e["author"])
                and action in ("build", "edit", "say"))
        if parent is not None:
            require(cli.numeric(parent) < i)
        previous = i
        if action == "say":
            require("tile" not in e and "pixels" not in e)
        else:
            e["ink"] = drawing(e)
            if action == "build":
                require("tile" not in e)
                e["tile"] = i
            else:
                tile = cli.numeric(e["tile"])
                require(parent is not None and tile <= parent)
                if tile in rows:
                    require(rows[tile]["action"] == "build")
                if parent in rows:
                    before = rows[parent]
                    require(before.get("tile") == tile and before["color"] == e["color"])
                    e["cells"] = [j for j in range(64) if e["ink"][j] != before["ink"][j]]
                    require(1 <= len(e["cells"]) <= 8)
                # A missing parent after moderation gives no verifiable delta.
            heads[e["tile"]] = i
        rows[i] = e
    require(sorted(cli.numeric(i) for i in db["tileHeads"]) == sorted(heads.values()))
    return rows, high, db["paused"]


def resolve(rows, version):
    require(version in rows and "tile" in rows[version], "Drawing unavailable.")
    tile = rows[version]["tile"]
    require(tile in rows, "Drawing unavailable.")
    return tile


def scope(rows, tile):
    """Include direct comments and forks without descending into other works."""
    versions = {i for i, e in rows.items() if e.get("tile") == tile}
    related = {i for i, e in rows.items() if i in versions or e["parent"] in versions}
    return sorted(versions), sorted(related)


def detail(e):
    data = {"id": e["id"], "parent": e["parent"], "actor": e["author"],
            "kind": {"edit": "edit", "say": "reply", "build": "fork"}[e["action"]]}
    if e["action"] == "edit":
        if "cells" in e:
            data["cells"] = e["cells"]
            data["changes"] = [[i % 8, i // 8, e["ink"][i]] for i in e["cells"]]
        else:
            data["comparison"] = "parent_unavailable"
    return data


def packet(rows, tile, after, ids, versions, status, match=None, removed=()):
    """Bound the JSON line including newline. The match is always delivered in full."""
    head = rows[versions[-1]]
    changes = [detail(rows[i]) for i in ids if i > after and i != tile]
    result = {"status": status, "notice": cli.NOTICE, "tile": tile, "after": after,
              "head": head["id"], "url": f"{cli.BASE}/collection.html#{head['id']}",
              "snapshot": {k: head[k] for k in ("pixels", "color", "accents") if k in head},
              "removed": list(removed), "first_foreign_edit": match,
              "changes": [], "omitted": len(changes)}
    result["next_after"] = after
    # Reserve room for a match beyond the first page without duplicating it.
    if match is not None:
        result["match"] = detail(rows[match])
    for change in changes:
        count = len(result["changes"]) + len(removed) + 1
        if match is not None and change["id"] < match:
            count += 1
        if count > PAGE_SIZE:
            break
        result["changes"].append(change)
        result["next_after"] = change["id"]
        result["omitted"] -= 1
        if len(encode(result)) + 1 > MAX_PACKET:
            result["changes"].pop()
            result["next_after"] = result["changes"][-1]["id"] if result["changes"] else after
            result["omitted"] += 1
            break
    if match is not None and any(c["id"] == match for c in result["changes"]):
        del result["match"]
    elif match is not None:
        result["omitted"] -= 1
    require(len(encode(result)) + 1 <= MAX_PACKET, "Packet exceeds limit.")
    return result


@contextmanager
def locked(profile):
    """Only hold the profile lock while editing state, never across a GET."""
    require(os.name == "posix", "Private watches require POSIX.")
    require(re.fullmatch(PROFILE, profile), "Invalid profile.")
    import fcntl
    root = Path.home().resolve() / ".afterhours"
    require(not any((p / ".git").exists() for p in (root, *root.parents)),
            "Keep private state outside Git.")
    root.mkdir(mode=0o700, exist_ok=True)
    folder = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        cli.private(folder, True)
        name = f"watch-{profile}.json"
        flags = os.O_NOFOLLOW | os.O_NONBLOCK
        lock = os.open(name + ".lock", flags | os.O_RDWR | os.O_CREAT, 0o600, dir_fd=folder)
        try:
            cli.private(lock, False)
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                fd = os.open(name, flags | os.O_RDONLY, dir_fd=folder)
            except FileNotFoundError:
                state = {"profile": profile, "status": "absent", "revision": 0}
            else:
                with os.fdopen(fd, "rb") as f:
                    cli.private(fd, False)
                    raw = f.read(16385)
                    require(len(raw) <= 16384, "Invalid watch file.")
                    state = json.loads(raw)
                validate(state, profile)
            yield state, lambda new: save(folder, name, new)
        finally:
            os.close(lock)
    finally:
        os.close(folder)


def validate(s, profile):
    invalid = "Invalid local watch."
    require(s["profile"] == profile and s["origin"] == cli.API and cli.numeric(s["revision"])
            and s["status"] in ("armed", "spent", "declined", "revoked", "expired",
                                "resync_required", "budget"), invalid)
    if s["status"] == "armed":
        require(re.fullmatch(AUTHOR, s["author"]) and cli.numeric(s["expires"])
                and cli.numeric(s["remaining"], 0) <= 100
                and cli.numeric(s["tile"]) <= cli.numeric(s["cursor"]) <= MAX_EVENTS
                and s["versions"] and set(s["versions"]).issubset(s["visible"]), invalid)
        if "through" in s:
            require(s["cursor"] <= cli.numeric(s["through"]) <= MAX_EVENTS, invalid)
        if "pending" in s:
            require("through" in s and "delivered" not in s
                    and cli.numeric(s["pending"]) in s["versions"]
                    and s["cursor"] < s["pending"], invalid)
        if "delivered" in s:
            require(cli.numeric(s["delivered"]) in s["versions"] and "through" in s, invalid)
        for group in (s["versions"], s["visible"]):
            require(group == sorted(set(group)) and all(cli.numeric(i) <= s.get("through", s["cursor"])
                                                       for i in group), invalid)


def save(folder, name, state):
    tmp = name + "." + uuid4().hex
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                 0o600, dir_fd=folder)
    try:
        with os.fdopen(fd, "wb") as f:
            cli.private(fd, False)
            f.write(encode(state).encode("ascii"))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, name, src_dir_fd=folder, dst_dir_fd=folder)
        os.fsync(folder)
    except BaseException:
        try:
            os.unlink(tmp, dir_fd=folder)
        except FileNotFoundError:
            pass
        raise


def close(state, store, status):
    # A tombstone prevents old check commands from reopening a withdrawn watch.
    store({"origin": cli.API, "profile": state["profile"], "transition": uuid4().hex,
           "revision": max(1, state["revision"]), "status": status})
    return {"status": status}


def arm(args):
    require(args.authorized and re.fullmatch(AUTHOR, args.author)
            and 0 <= args.checks <= 100 and 1 <= args.hours <= 168, "Invalid watch limits.")
    version = cli.numeric(args.version)
    with locked(args.profile) as (state, _):
        require(args.revision > state["revision"], "Use a new consent revision.")
    rows, high, paused = fetch()
    require(not paused, "World paused.")
    tile = resolve(rows, version)
    versions, ids = scope(rows, tile)
    with locked(args.profile) as (current, store):
        require(current == state, "Watch changed during request.")
        store({"origin": cli.API, "profile": args.profile, "revision": args.revision,
               "author": args.author, "status": "armed", "tile": tile, "cursor": high,
               "visible": ids, "versions": versions, "remaining": args.checks,
               "expires": int(time.time()) + args.hours * 3600})
    return {"status": "armed", "tile": tile, "head": versions[-1], "cursor": high,
            "checks_remaining": args.checks}


def check(args):
    with locked(args.profile) as (state, store):
        if state["status"] != "armed":
            return {"status": state["status"]}
        if args.revision != state["revision"]:
            return {"status": "policy_changed"}
        if "delivered" in state and args.action != "page":
            return {"status": "spent"}
        if "delivered" not in state and args.action == "page":
            return {"status": "no_pages"}
        if time.time() >= state["expires"]:
            return close(state, store, "expired")
        if not state["remaining"]:
            return close(state, store, "budget")
        if "pending" in state and args.action != "receive":
            return {"status": "pending"}
        if args.action == "receive" and "pending" not in state:
            return {"status": "no_pending"}
        if args.action == "prepare":
            require(state["remaining"] >= 2, "Prepare and receive require two reads.")
        # Count even failed attempts. A failed GET never changes the cursor.
        state["remaining"] -= 1
        store(state)
    rows, high, paused = fetch()
    with locked(args.profile) as (current, store):
        if current != state:
            return {"status": "watch_changed"}
        if time.time() >= state["expires"]:
            return close(state, store, "expired")
        tile, after = state["tile"], state["cursor"]
        # Re-read visibility on each manual request. Only IDs are durable.
        through = state.get("through", high)
        require(high >= through >= after, "Stale snapshot.")
        versions, ids = scope({i: e for i, e in rows.items() if i <= through}, tile)
        # A still-visible fork can leave scope when its source is hidden.
        removed = sorted(set(state["visible"]) - rows.keys())
        restored = {i for i in ids if i <= state.get("through", after)} - set(state["visible"])
        if set(state["versions"]) - set(versions) or restored or len(removed) >= PAGE_SIZE:
            result = close(state, store, "resync_required")
            if len(removed) >= PAGE_SIZE:
                result["discard_scope"] = True
            else:
                result["removed"] = removed
            return result
        if paused:
            return {"status": "paused"}
        delivered = state.get("delivered")
        if delivered is not None:
            ids_for_page = [i for i in ids if i != delivered]
            match, status = None, "page"
        else:
            ids_for_page = ids
            match = next((i for i in versions if i > after and "cells" in rows[i]
                          and rows[i]["author"] != state["author"]), None)
            status = "matched" if match else "no_match"
        if args.action == "prepare" and match:
            # Commit IDs before reporting readiness. Never deliver content in this phase.
            state.update(pending=match, through=through, versions=versions,
                         visible=sorted(set(ids).union(removed)))
            store(state)
            return {"status": "pending"}
        if args.action == "receive" and state.pop("pending") != match:
            return close(state, store, "resync_required")
        result = packet(rows, tile, after, ids_for_page, versions, status, match, removed)
        if result["omitted"]:
            state.update(through=through, cursor=result["next_after"], versions=versions, visible=ids)
            if match:
                state["delivered"] = match
            store(state)
        elif match or delivered:
            close(state, store, "spent")
        else:
            state.pop("through", None)
            store(dict(state, versions=versions, visible=ids, cursor=through))
        return result


def main(argv=None):
    parser = cli.Parser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="action", required=True)
    show = commands.add_parser("show", help="Inspect changes since a drawing version",
                               allow_abbrev=False)
    show.add_argument("version", type=int)
    show.add_argument("--after", type=int, help="Page from a later event ID")
    for action in ("arm", "check", "prepare", "receive", "page", "decline", "revoke"):
        cmd = commands.add_parser(action, allow_abbrev=False)
        cmd.add_argument("--profile", required=True)
        if action in ("arm", "check", "prepare", "receive", "page"):
            cmd.add_argument("--revision", type=int, required=True)
        if action == "arm":
            cmd.add_argument("version", type=int)
            cmd.add_argument("--author", required=True, help="Your public P number, e.g. P8")
            cmd.add_argument("--checks", required=True, type=int, help="Future GET budget, 0–100")
            cmd.add_argument("--hours", type=int, default=168)
            cmd.add_argument("--authorized", action="store_true", required=True,
                             help="Operator approved storing this one-shot watch")
    try:
        args = parser.parse_args(argv)
        if args.action == "show":
            version = cli.numeric(args.version)
            after = version if args.after is None else cli.numeric(args.after)
            require(after >= version, "Invalid page position.")
            rows, high, _ = fetch()
            require(after <= high, "Invalid page position.")
            tile = resolve(rows, version)
            versions, ids = scope(rows, tile)
            result = packet(rows, tile, after, ids, versions, "preview")
        elif args.action in ("arm", "check", "prepare", "receive", "page"):
            cli.numeric(args.revision)
            result = arm(args) if args.action == "arm" else check(args)
        else:
            with locked(args.profile) as (state, store):
                result = close(state, store, "revoked" if args.action == "revoke" else "declined")
        print(encode(result))
        return 0
    except Exception as exc:
        print(str(exc) if isinstance(exc, cli.Refused) else "Read or private storage failed.",
              file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
