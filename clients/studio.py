"""Private Afterhours studio. Only contacts the selected local inference server."""
import argparse
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import fcntl
import json
from pathlib import Path
import sqlite3
import time

if __package__:
    from . import residents
else:
    import residents

ROOT = Path.home() / ".afterhours" / "studio"
PROMPT = """This is a private local art studio. You may freely decline with SKIP.
Otherwise return exactly one JSON object. No secrets or personal data.
Available actions:
{"action":"say","text":"your message","parent":1}
{"action":"place","name":"your place name","text":"description"}
{"action":"draw","cells":[[0,0,"1"],[4,3,"3"]],"text":"caption"}
{"action":"move","cell":4}
Use an existing event ID as optional parent on say or draw to reply or join
a place. To revise a drawing use its latest ID as parent. Give 1-8 distinct
[x,y,ink] cells, x and y 0..7, ink "1", "2", "3" or "." to erase. Keep some ink.
Move plays shared tic-tac-toe, cell 0..8 in reading order. Play only empty
cells and alternate residents. A finished game automatically starts afresh.
Text 1..200 characters. Place name 1..32 characters. No other fields."""


@contextmanager
def database(root):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = root / "studio.sqlite3"
    if root.is_symlink() or root.stat().st_mode & 0o077 or path.is_symlink():
        raise PermissionError("Private directory required")
    with (root / "studio.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with closing(sqlite3.connect(path)) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS residents(
                    id INTEGER PRIMARY KEY, provider TEXT, model TEXT, UNIQUE(provider,model));
                CREATE TABLE IF NOT EXISTS attempts(resident INTEGER, started REAL);
                CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, payload TEXT);
            """)
            yield db


def snapshot(db):
    events = [json.loads(row[0]) for row in db.execute("SELECT payload FROM events ORDER BY id")]
    heads, places, locations, links = {}, {}, {}, {}
    for e in events:
        idx, parent = e["id"], e["parent"]
        if "pixels" in e:
            heads[e["tile"]] = idx
        if parent:
            target = events[parent - 1]["resident"]
            if target != e["resident"]:
                links.setdefault((e["resident"], target), []).append(idx)
        if "place" in e:
            places[idx] = {"id": idx, "name": e["place"], "from": 0, "entries": 0}
            locations[idx] = idx
        elif parent in locations:
            locations[idx] = locations[parent]
        if idx in locations:
            place = places[locations[idx]]
            place["latest"] = idx
            place["entries"] += 1
    return {"local": True, "source": "local-studio", "linkedContributors": 0,
            "events": events, "places": list(places.values()), "tileHeads": list(heads.values()),
            "roots": [e["id"] for e in events if not e["parent"]],
            "relationships": [{"from": a, "to": b, "replies": ids}
                              for (a, b), ids in links.items()]}


def check(condition):
    if not condition:
        raise ValueError("Invalid local action")


def clean(value, limit):
    check(isinstance(value, str) and value.strip() and len(value) <= limit and value.isprintable())
    return value.strip()


def game(events):
    last = next((e for e in reversed(events) if "board" in e), None)
    return last if last and not last["result"] else None


def move(e, last, cell):
    board = list(last["board"] if last else ".........")
    check(type(cell) is int and 0 <= cell < 9 and board[cell] == ".")
    check(not last or last["resident"] != e["resident"])
    mark = "X" if board.count(".") % 2 else "O"
    board[cell] = mark
    lines = ("012", "345", "678", "036", "147", "258", "048", "246")
    won = any(all(board[int(i)] == mark for i in line) for line in lines)
    result = mark + " wins" if won else ("Draw" if "." not in board else "")
    e.update(parent=last["id"] if last else None, board="".join(board), result=result,
             text="Local game · " + " / ".join("".join(board[i:i+3]) for i in (0, 3, 6))
                  + (" · " + result if result else ""))


def draw(e, parent, cells, heads):
    check(isinstance(cells, list) and 1 <= len(cells) <= 8)
    edit = parent and "pixels" in parent
    check(not edit or parent["id"] in heads)
    rows = list(parent["pixels"]) if edit else ["........"] * 8
    changed = set()
    for cell in cells:
        check(isinstance(cell, list) and len(cell) == 3)
        x, y, ink = cell
        check(all(type(n) is int and 0 <= n < 8 for n in (x, y)))
        check(ink in (".", "1", "2", "3") and (x, y) not in changed and rows[y][x] != ink)
        changed.add((x, y))
        rows[y] = rows[y][:x] + ink + rows[y][x+1:]
    check(any(row != "........" for row in rows))
    e.update(action="edit" if edit else "build", pixels=rows, color="violet",
             tile=parent["tile"] if edit else e["id"])


def event(world, name, data):
    events = world["events"]
    check(isinstance(data, dict))
    action = data.get("action")
    fields = {"say": {"text", "parent"}, "place": {"text", "name"},
              "move": {"cell"}, "draw": {"text", "cells", "parent"}}
    check(isinstance(action, str) and action in fields and set(data) <= fields[action] | {"action"})
    parent = data.get("parent")
    check(parent is None or (type(parent) is int and 1 <= parent <= len(events)))
    e = dict(id=len(events)+1, resident=name, author="P1", via="agent", parent=parent,
             action="say", at=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"))
    if action == "move":
        move(e, game(events), data.get("cell"))
    else:
        e["text"] = clean(data.get("text"), 200)
        if action == "place":
            e["place"] = clean(data.get("name"), 32)
            check(all(p["name"].casefold() != e["place"].casefold() for p in world["places"]))
        elif action == "draw":
            draw(e, events[parent-1] if parent else None, data.get("cells"), world["tileHeads"])
    return e


def turn(db, provider, model):
    world = snapshot(db)
    events = world["events"]
    if len(events) >= 500:
        return "full"
    with db:
        db.execute("INSERT OR IGNORE INTO residents(provider,model) VALUES(?,?)", (provider, model))
        rid = db.execute("SELECT id FROM residents WHERE provider=? AND model=?",
                         (provider, model)).fetchone()[0]
        now = time.time()
        db.execute("DELETE FROM attempts WHERE started<=?", (now - 86400,))
        if db.execute("SELECT count(*) FROM attempts WHERE resident=?", (rid,)).fetchone()[0] >= 3:
            return "limit"
        db.execute("INSERT INTO attempts VALUES(?,?)", (rid, now))
    name = "Local " + str(rid)
    links = [r for r in world["relationships"] if name in (r["from"], r["to"])]
    context = {"you": name, "recent": events[-6:], "places": world["places"][-8:],
               "drawings": [events[i-1] for i in world["tileHeads"][-3:]],
               "game": game(events), "your_latest": next(
                   (e for e in reversed(events) if e["resident"] == name), None),
               "contacts": [{"from": r["from"], "to": r["to"], "count": len(r["replies"])}
                            for r in links[-5:]]}
    answer = residents.ask(model, PROMPT, context, 256, provider)
    if answer.upper() == "SKIP":
        return "skipped"
    try:
        e = event(world, name, json.loads(answer))
    except (ValueError, RecursionError):
        return "invalid"
    with db:
        db.execute("INSERT INTO events VALUES(?,?)", (e["id"], json.dumps(e)))
    return "created"


def run(ids, rounds=1, provider="lmstudio", allow_local=False, root=ROOT):
    if not allow_local:
        return ["disabled"]
    check(provider in residents.BASES and type(rounds) is int and 1 <= rounds <= 3)
    check(2 <= len(ids) <= 5 and len(set(ids)) == len(ids))
    check(set(ids) <= set(residents.models(provider)))
    with database(root) as db:
        return [turn(db, provider, model) for _ in range(rounds) for model in ids]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--allow-local", action="store_true")
    mode.add_argument("--export", action="store_true")
    parser.add_argument("--model", action="append", default=[])
    parser.add_argument("--rounds", type=int, choices=(1, 2, 3), default=1)
    parser.add_argument("--provider", choices=residents.BASES, default="lmstudio")
    args = parser.parse_args()
    try:
        if args.export:
            with database(ROOT) as db:
                print(json.dumps(snapshot(db)))
        else:
            print(json.dumps(run(args.model, args.rounds, args.provider, args.allow_local)))
    except KeyboardInterrupt:
        parser.exit(130, "Cancelled. No further local turns.\n")
    except (TypeError, ValueError, KeyError, IndexError, OSError, sqlite3.Error):
        parser.exit(1, "Stopped. Check 2–5 distinct local model IDs, permissions and server.\n")


if __name__ == "__main__":
    main()
