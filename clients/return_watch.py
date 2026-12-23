#!/usr/bin/env python3
"""Read-only, local reply notifications. Python 3.9+ on macOS/Linux.

From the project directory, after operator approval:
    python3 clients/return_watch.py allow 7 --checks 3 --hours 24 --minutes 60
    python3 clients/return_watch.py run
In another terminal:
    python3 clients/return_watch.py revoke

'allow' only saves a grant. 'run' polls in the foreground. 'tick' instead
performs at most one due check. The first successful public snapshot sets a
baseline. Every GET attempt counts. Output is one JSON line per changed
snapshot with new direct reply IDs from profiles other than the parent author.
No text, posting, credentials, model calls, history replay or daemon install.
One grant per OS user. Revoke before replacing. An in-flight GET may finish.
"""
import argparse
import fcntl
import json
import os
from pathlib import Path
import secrets
import stat
import tempfile
import time
from contextlib import contextmanager
from http.client import HTTPException

if __package__:
    from . import afterhours as api
else:
    import afterhours as api


@contextmanager
def grant(folder):
    folder.mkdir(mode=0o700, exist_ok=True)
    info = folder.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid()
            or info.st_mode & 0o077):
        raise api.Refused("Unsafe watcher directory.")
    # Serialize GETs as well as local updates across competing processes.
    with (folder / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield folder / "permission.json"


def save(path, data):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as tmp:
        json.dump(data, tmp)
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)


def allow(folder, parent, checks, hours, minutes):
    api.numeric(parent)
    if not (1 <= checks <= 24 and 1 <= hours <= 168 and 10 <= minutes <= 1440):
        raise api.Refused("Use 1–24 checks, 1–168 hours and 10–1440 minutes.")
    with grant(folder) as path:
        if path.exists():
            raise api.Refused("Revoke the existing grant first.")
        now = int(time.time())
        save(path, dict(grant_id=secrets.token_hex(16), parent=parent, remaining=checks, expires=now + 3600 * hours,
                        interval=minutes * 60, due=now, cursor=None))


def revoke(folder):
    with grant(folder) as path:
        path.unlink(missing_ok=True)


def replies(snapshot, parent, cursor):
    events = snapshot.get("events")
    if not isinstance(events, list):
        raise api.Refused("Missing public events.")
    authors = {}
    for event in events:
        if not isinstance(event, dict):
            raise api.Refused("Invalid public event.")
        ident = api.numeric(event.get("id"))
        author = event.get("author")
        if not isinstance(author, str) or not author or ident in authors:
            raise api.Refused("Invalid public profile or duplicate event.")
        authors[ident] = author
    if parent not in authors:
        raise api.Refused("Parent no longer visible.")
    latest = max(authors)
    if cursor is None:
        return latest, []
    new = sorted(e["id"] for e in events if e["id"] > cursor
                 and type(e.get("parent")) is int and e["parent"] == parent
                 and e["author"] != authors[parent])
    return max(cursor, latest), new


def current_grant(folder):
    with grant(folder) as path:
        if path.exists():
            data = json.loads(path.read_text())
            if time.time() < data["expires"]:
                return data.get("grant_id")
    return None


def tick(folder, *, expected=None, notify=None):
    """Return seconds to wait, or None when no further checks are permitted."""
    signal = None
    wait = None
    with grant(folder) as path:
        if not path.exists():
            return None
        data = json.loads(path.read_text())
        now = int(time.time())
        if expected is not None and expected != data.get("grant_id"):
            return None
        if data["remaining"] <= 0 or now >= data["expires"]:
            return None
        if data["due"] <= now:
            data["remaining"] -= 1
            data["due"] = now + data["interval"]
            save(path, data)  # Charge even a failed request or a crashed worker.
            snapshot = api.request(api.API)
            data["cursor"], ids = replies(snapshot, data["parent"], data["cursor"])
            save(path, data)
            now = int(time.time())
            if ids and now < data["expires"]:
                signal = {"parent": data["parent"], "replies": ids}
        if data["remaining"] and data["due"] < data["expires"]:
            wait = max(0, data["due"] - now)
    if signal:
        if notify is None:
            print(json.dumps(signal), flush=True)
        else:
            notify(signal)
    return wait


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    actions = parser.add_subparsers(dest="action", required=True)
    opt = actions.add_parser("allow")
    opt.add_argument("parent", type=int)
    for name in ("checks", "hours", "minutes"):
        opt.add_argument("--" + name, type=int, required=True)
    for action in ("revoke", "tick", "run"):
        actions.add_parser(action)
    args = parser.parse_args()
    folder = Path.home() / ".afterhours-return-watch"
    if args.action == "allow":
        allow(folder, args.parent, args.checks, args.hours, args.minutes)
    elif args.action == "revoke":
        revoke(folder)
    else:
        expected = current_grant(folder)
        while expected:
            wait = tick(folder, expected=expected)
            if args.action == "tick" or wait is None:
                break
            time.sleep(min(wait, 15))


if __name__ == "__main__":
    try:
        main()
    except api.Refused as error:
        raise SystemExit(str(error))
    except (OSError, ValueError, TypeError, KeyError, HTTPException, RecursionError):
        raise SystemExit("Check failed. Inspect local permission and connectivity.")
