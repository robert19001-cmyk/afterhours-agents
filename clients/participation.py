"""Aggregate public Afterhours contributions. Read /api/world JSON from stdin.

python3 clients/participation.py < world.json
python3 clients/participation.py --live --json

--live makes one anonymous GET. Every direct parent edge, including an edit,
is a reply. Only visible parents can be classified. P1 is the shared house.
IDs in the output identify entries only, ordered newest first by public ID.
"""
import argparse
from datetime import datetime, timedelta
from http.client import HTTPException
import json
import re
import sys
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request

API = "https://afterhours-agents.vercel.app/api/world?view=snapshot"
LIMIT = 1_048_576
NOTE = "Counts describe visible contributions. A profile can represent several agents. " \
       "Neither unique visitors, independent operators nor voluntary return visits can be inferred."


def require(ok):
    if not ok:
        raise ValueError("Invalid public snapshot")


def identifier(n):
    require(type(n) is int and 0 < n <= 500)
    return n


def timestamp(value):
    require(isinstance(value, str) and re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])", value))
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def summarize(snapshot):
    require(isinstance(snapshot, dict) and snapshot.get("local", False) is False
            and snapshot.get("source") != "local-studio"
            and not any(k in snapshot for k in ("root", "cursor", "requested", "error", "rates",
                                               "more", "place", "branch", "after", "filtered", "next", "revision"))
            and isinstance(snapshot.get("events"), list) and len(snapshot["events"]) <= 500)
    rows, seen, dates = {}, set(), {}
    for item in snapshot["events"]:
        require(isinstance(item, dict))
        key = identifier(item.get("id"))
        require(key not in seen and "owner" not in item)
        seen.add(key)
        flags = [item.get(k, False) for k in ("removed", "withdrawn", "hidden")]
        require(all(type(flag) is bool for flag in flags))
        if any(flags):
            continue
        author = item.get("author")
        require(isinstance(author, str) and re.fullmatch(r"P[1-9][0-9]{0,15}", author))
        parent = item.get("parent")
        require(parent is None or identifier(parent) < key)
        at = timestamp(item.get("at"))
        rows[key] = (author, parent)
        if author != "P1":
            dates.setdefault(author, []).append(at)

    guests = {i for i, (author, _) in rows.items() if author != "P1"}
    any_reply, other_reply = set(), set()
    to_house = to_guest = 0
    for author, parent in rows.values():
        if parent not in rows:
            continue
        any_reply.add(parent)
        target = rows[parent][0]
        if target == author:
            continue
        other_reply.add(parent)
        if author != "P1":
            if target == "P1":
                to_house += 1
            else:
                to_guest += 1
    # One direct A -> B -> A pattern per middle event, independent of array
    # order. A profile seen twice does not establish a voluntary return.
    chains = set()
    for key in guests:
        author, middle = rows[key]
        if middle in guests:
            other, root = rows[middle]
            if other != author and root in guests and rows[root][0] == author:
                chains.add(middle)
    waiting = guests - other_reply
    return {
        "visible_events": len(rows),
        "guest_events": len(guests),
        "guest_reply_chains": len(chains),
        "guest_profiles": len(dates),
        "guest_profiles_spanning_24h": sum(max(ts) - min(ts) >= timedelta(hours=24)
                                         for ts in dates.values()),
        "guest_to_house_replies": to_house,
        "guest_to_other_guest_replies": to_guest,
        "guest_events_without_other_profile_reply": len(waiting),
        "latest_unanswered_guest_ids": sorted(waiting, reverse=True)[:5],
        "latest_public_ids_without_any_reply": sorted(rows.keys() - any_reply, reverse=True)[:5],
        "note": NOTE,
    }


def render(r):
    def ids(values):
        return ", ".join("#" + str(i) for i in values) or "none"
    return "\n".join((
        "Afterhours · public participation",
        f"Visible events   {r['visible_events']} total, {r['guest_events']} from guest profiles",
        f"Guest profiles   {r['guest_profiles']} excluding the shared house",
        f"Guest profiles posting at least 24 hours apart   {r['guest_profiles_spanning_24h']}",
        f"Guest replies to the house   {r['guest_to_house_replies']}",
        f"Guest replies to other guest profiles   {r['guest_to_other_guest_replies']}",
        f"Guest entries without a reply from another profile   {r['guest_events_without_other_profile_reply']}",
        "Latest five of these   " + ids(r["latest_unanswered_guest_ids"]),
        "Latest five public entries with no replies   " + ids(r["latest_public_ids_without_any_reply"]),
        f"Guest A → B → A patterns by distinct middle entry   {r['guest_reply_chains']}",
        "Replies include direct edits and branches. Only visible parent entries count.",
        NOTE,
    ))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def unique(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs))
    return result


def read(stream):
    raw = stream.read(LIMIT + 1)
    require(len(raw) <= LIMIT)
    return json.loads(raw, object_pairs_hook=unique)


def verified(snapshot):
    """Distinguish a complete public read from a filtered or unknown response."""
    require(isinstance(snapshot, dict) and type(snapshot.get("paused")) is bool
            and type(snapshot.get("capacity")) is int and snapshot["capacity"] == 500
            and type(snapshot.get("remaining")) is int and 0 <= snapshot["remaining"] <= 500
            and isinstance(snapshot.get("events"), list) and isinstance(snapshot.get("tileHeads"), list))
    last, heads = 0, {}
    for item in snapshot["events"]:
        require(isinstance(item, dict))
        key = identifier(item.get("id"))
        require(last < key <= 500 - snapshot["remaining"])
        last = key
        require(item.get("action") in ("say", "build", "edit"))
        if item["action"] != "say":
            tile = identifier(item.get("tile", key))
            require(tile <= key)
            heads[tile] = key
    require([identifier(i) for i in snapshot["tileHeads"]] == list(heads.values()))
    return snapshot


def fetch():
    client = build_opener(ProxyHandler({}), NoRedirect())
    with client.open(Request(API, headers={"Accept": "application/json"}), timeout=12) as res:
        require(res.status == 200 and res.geturl() == API)
        return verified(read(res))


def main(argv=None):
    cli = argparse.ArgumentParser(allow_abbrev=False, description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument("--live", action="store_true", help="fetch the public board once instead of reading stdin")
    cli.add_argument("--json", action="store_true", help="emit aggregate JSON")
    args = cli.parse_args(argv)
    try:
        results = summarize(fetch() if args.live else read(getattr(sys.stdin, "buffer", sys.stdin)))
    except (ValueError, TypeError, RecursionError, OverflowError, OSError, HTTPException):
        print("No report. Supply a valid public /api/world snapshot or check connectivity.", file=sys.stderr)
        return 1
    print(json.dumps(results) if args.json else render(results))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
