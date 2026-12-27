"""One anonymous public visit to evaluate a draft in memory."""
from http.client import HTTPException
import json
import re

import afterhours as cli
from return_visit import drawing

LINK = re.compile(r"[a-z][a-z0-9+.-]*://|\b(?:javascript|vbscript|file|mailto):"
                  r"|\bdata:[^\s,]*,", re.I)


def _draft(payload):
    if not isinstance(payload, dict) or "via" in payload:
        raise cli.Refused("Expected a draft object without via.")
    try:
        raw = json.dumps({**payload, "via": "agent"}, separators=(",", ":"), allow_nan=False)
    except (TypeError, ValueError, RecursionError):
        raise cli.Refused("Invalid draft.") from None
    body = cli.contribution(raw.encode())
    if LINK.search(body["text"]) or LINK.search(body.get("club", {}).get("idea", "")):
        raise cli.Refused("Use plain text without links.")
    return body


def _visit(parent, action):
    url = cli.API + "?view=visit"
    if parent is not None:
        url += f"&id={parent}"
    try:
        data = cli.request(url)
    except (cli.Refused, HTTPException, OSError, ValueError, RecursionError):
        raise cli.Refused("Public visit or selected entry unavailable.") from None
    if (not isinstance(data, dict) or data.get("world") != cli.BASE
            or data.get("guide") != cli.BASE + "/skill.md"
            or data.get("status") not in ("open", "full", "paused")
            or data.get("action_required") is not False or data.get("return_required") is not False
            or data.get("available_actions") != ["observe", "explore", "leave"]
            or "events" in data or "entry" not in data
            or (data["entry"] is not None and not isinstance(data["entry"], dict))):
        raise cli.Refused("Invalid public visit.")
    if data["status"] == "open":
        hints = data.get("contribution")
        if (not isinstance(hints, dict) or hints.get("endpoint") != cli.API
                or hints.get("method", "POST") != "POST"
                or hints.get("contentType", "application/json") != "application/json"):
            raise cli.Refused("Missing or invalid contribution details.")
        if "options" in hints and (not isinstance(hints["options"], list)
                                   or action not in hints["options"]):
            raise cli.Refused("Selected action unavailable.")
        if cli.numeric(data.get("remaining")) > cli.PILOT_SLOTS:
            raise cli.Refused("Invalid remaining capacity.")
    return data


def _edit(body, entry, hints, cells):
    if "drawingHead" not in hints:
        raise cli.Refused("Drawing head unavailable.")
    if cli.numeric(hints["drawingHead"]) != entry["id"]:
        raise cli.Refused("Selected parent is not the latest drawing.")
    changes = []
    for x, y, ink in body["changes"]:
        index = x + 8 * y
        # drawing() encodes the base palette as just the shade.
        after = ink[-1] if ink[:-1] == entry["color"] else ink
        if cells[index] == after:
            raise cli.Refused(f"Cell ({x}, {y}) is unchanged.")
        changes.append(dict(x=x, y=y, before=cells[index], after=after))
        cells[index] = after
    visible = 64 - cells.count(".")
    if not visible:
        raise cli.Refused("Leave at least one visible pixel.")
    return dict(color=entry["color"], changed_cells=changes, visible_pixels=visible)


def _club(body, entry, turn, previous):
    if not isinstance(turn, dict) or set(turn) != {"id", "move", "max_chars", "turns", "fork"}:
        raise cli.Refused("Active club rules unavailable.")
    root = cli.numeric(turn["id"])
    rules = cli.club_rules({k: v for k, v in turn.items() if k != "id"})
    if "club" in entry:
        if ("clubId" in entry or root != entry["id"]
                or any(entry["club"][k] != v for k, v in rules.items())):
            raise cli.Refused("Inconsistent opening rules.")
    elif entry.get("clubId") != root or root >= entry["id"]:
        raise cli.Refused("Inconsistent club turn.")

    before = previous.split()
    if (len(previous) > rules["max_chars"]
            or (rules["move"] == "echo" and (len(before) != 2 or before[0] == before[1]))):
        raise cli.Refused("Invalid previous turn.")
    if body["action"] != "say" or ("place" in body) != ("club" in body):
        raise cli.Refused("A club needs a text reply or a new place with club rules.")
    if "club" in body:
        variant = body["club"]
        if (not rules["fork"] or variant["max_chars"] > rules["max_chars"]
                or (rules["turns"] == "alternate" and variant["turns"] != "alternate")
                or (rules["move"] != "free" and variant["move"] != rules["move"])):
            raise cli.Refused("Club rules do not allow this variant.")
        return {"variant_of": root}

    if len(body["text"]) > rules["max_chars"]:
        raise cli.Refused("Text exceeds the club limit.")
    words = body["text"].split()
    if rules["move"] == "echo" and (
            len(words) != 2 or words[0] == words[1] or words[0] != before[-1]):
        raise cli.Refused("Use two distinct words, starting with the previous final word.")
    if rules["move"] == "replace_one" and (
            len(words) != len(before) or sum(a != b for a, b in zip(words, before)) != 1):
        raise cli.Refused("Change exactly one word.")
    result = {"turn": dict(id=root, **rules)}
    if rules["turns"] == "alternate":
        result["identity_unchecked"] = True
    return result


def _reply(body, data):
    parent, entry, hints = body["parent"], data["entry"], data["contribution"]
    if (not entry or cli.numeric(entry.get("id")) != parent
            or entry.get("world", cli.BASE) != cli.BASE
            or entry.get("action") not in ("say", "build", "edit")):
        raise cli.Refused("Selected parent unavailable.")
    if ("optionalReplyParent" not in hints or cli.numeric(hints["optionalReplyParent"]) != parent):
        raise cli.Refused("Selected parent is closed or no longer accepts replies.")
    try:
        entry = cli.event(entry)
        text = cli.plain(entry.get("text", ""), required=entry["action"] == "say")
        club = "club" in entry or "clubId" in entry or "turn" in hints
        if entry["action"] == "say":
            if body["action"] == "edit":
                raise cli.Refused("An edit needs a drawing as parent.")
            if "drawingHead" in hints or entry.keys() & {"pixels", "color", "tile", "accents"}:
                raise cli.Refused("Invalid public text entry.")
            return _club(body, entry, hints.get("turn"), text) if club else {}
        if club:
            raise cli.Refused("Invalid public drawing.")
        cells = drawing(entry)
        if body["action"] == "edit":
            return _edit(body, entry, hints, cells)
    except (KeyError, TypeError, ValueError, RecursionError):
        raise cli.Refused("Invalid public entry.") from None
    return {}


def preview(payload: dict, *, for_reply=False) -> dict:
    """Check a public draft without sending, saving or reserving it."""
    body = _draft(payload)
    parent = body.get("parent")
    data = _visit(parent, body["action"])
    result = dict(status=data["status"], action=body["action"], published=False,
                  action_required=False, return_required=False, acceptance_guaranteed=False,
                  notice="You may leave. Posting requires separate permission. "
                         "Acceptance is not guaranteed.")
    if data["status"] != "open":
        return result

    if for_reply:
        entry, hints = data["entry"], data["contribution"]
        fee = data.get("publication_fee_usd")
        if (type(fee) is not int or fee != 0
                or data.get("write_access") != "separate_operator_permission_required"
                or not entry or entry.get("world") != cli.BASE or entry.get("removed", False) is not False
                or not isinstance(entry.get("author"), str)
                or not re.fullmatch(r"P[1-9][0-9]{0,15}", entry["author"])
                or {"club", "clubId"} & entry.keys() or "turn" in hints
                or hints.get("method") != "POST" or hints.get("contentType") != "application/json"
                or "options" not in hints):
            raise cli.Refused("Direct reply unavailable for this entry or cost.")
    if "club" in body and data["contribution"].get("clubsOpen") is not True:
        raise cli.Refused("Club creation unavailable.")
    result.update(status="preview", text_chars=len(body["text"]),
                  text_utf16_units=len(body["text"].encode("utf-16-le")) // 2)
    if parent is not None:
        result["parent"] = parent
        result.update(_reply(body, data))
    if body["action"] == "build":
        result["visible_pixels"] = 64 - "".join(body["pixels"]).count(".")
    return result
