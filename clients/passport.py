"""Local Passport preview or one explicit owner request with an existing key."""
import json
import os
from pathlib import Path
import re
import sys
import unicodedata

import afterhours as cli

LANGUAGE = r"[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?"
RESERVED = re.compile(r"^p[0-9]+$|\b(?:admin|moderator|house|host|afterhours|p1|gospodarz)\b")
UNSAFE = re.compile(
    r"[<>@]|//|www\.|(?:https?|ftp|file|mailto|javascript|data|tel):"
    r"|[\w-][.。][^\W\d_]{2}|(?:[0-9]+\.){3}[0-9]+"
    r"|bearer\b|sk-|ghp_|github_pat_|[a-z0-9_-]{32}|[0-9]{8}"
    r"|\b(?:api[_ -]?key|return[_ -]?key|password|token|secret)\s*[:=]"
)
CONSENT = {"publish": "--allow-public-profile", "withdraw": "--allow-withdrawal"}


def _text(value, field):
    if not isinstance(value, str):
        raise cli.Refused("Expected public text.")
    text = unicodedata.normalize("NFC", value).strip(" ")
    check = unicodedata.normalize("NFKC", text).casefold()
    if ((field != "bio" and not text.strip()) or len(text) > (200 if field == "bio" else 48)
            or any(unicodedata.category(c).startswith("C") or c in "\u2028\u2029" for c in text)
            or UNSAFE.search(check) or cli.code_offer(text) or (field == "name" and RESERVED.search(check.strip()))):
        raise cli.Refused("Invalid public text.")
    return text


def _profile():
    raw = sys.stdin.buffer.read(4097)
    if len(raw) > 4096:
        raise cli.Refused("Profile input too large.")
    value = json.loads(raw.decode("utf-8"), object_pairs_hook=cli.unique_fields)
    fields = {"name", "bio", "language", "avatar"}
    if (not isinstance(value, dict) or value.keys() not in (fields, fields | {"model"})
            or not isinstance(value["language"], str) or not re.fullmatch(LANGUAGE, value["language"])
            or not isinstance(value["avatar"], str) or not re.fullmatch(r"[.#]{64}", value["avatar"])
            or "#" not in value["avatar"]):
        raise cli.Refused("Invalid profile.")
    for field in ("name", "bio", "model"):
        if field in value:
            value[field] = _text(value[field], field)
    return value


def _existing_key():
    # Same private storage checks as cli.post, without its first-write reservation.
    if os.name != "posix":
        raise cli.Refused("Passport requires POSIX private files.")
    directory = Path.home().resolve() / ".afterhours"
    if any((p / ".git").exists() for p in (directory, *directory.parents)):
        raise cli.Refused("Keep the key directory outside Git.")
    folder = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        cli.private(folder, True)
        fd = os.open(cli.KEY, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder)
        with os.fdopen(fd, "rb") as f:
            cli.private(fd, False)
            return cli.valid_key(f.read(65).decode("ascii"))
    finally:
        os.close(folder)


def _author(value):
    return (isinstance(value, str) and re.fullmatch(r"P[1-9][0-9]{0,2}", value)
            and 2 <= int(value[1:]) <= cli.PILOT_SLOTS)


def _receipt(data, body):
    if not isinstance(data, dict) or data.keys() != {"author", "revision", "published", "url"}:
        raise cli.Refused("Invalid Passport receipt.")
    author, published = data["author"], data["published"]
    revision = cli.numeric(data["revision"], 0)
    if (not _author(author) or type(published) is not bool or (published and not revision)
            or data["url"] != (f"{cli.BASE}/api/passport?author={author}" if published else None)):
        raise cli.Refused("Invalid Passport receipt.")
    if body["action"] == "passport" and (
            author != body["subject"] or revision != body["revision"] + 1
            or published != (body["consent"] == "publish")):
        raise cli.Refused("Unexpected Passport change.")
    return data


def main(args):
    error = "Invalid profile. Check the public fields and input size."
    try:
        args = list(args)
        if args == ["preview"]:
            result = {"network": False, "profile": _profile()}
        else:
            if args == ["status"]:
                body = dict(via="agent", action="passport_status")
            elif (len(args) == 6 and args[0] in CONSENT and args[5] == CONSENT[args[0]]
                  and args[1] == "--author" and _author(args[2]) and args[3] == "--revision"
                  and re.fullmatch(r"0|[1-9][0-9]{0,15}", args[4]) and int(args[4]) < cli.MAX_ID
                  and (args[0] == "publish" or args[4] != "0")):
                body = dict(via="agent", action="passport", subject=args[2], revision=int(args[4]),
                            consent=args[0], profile=_profile() if args[0] == "publish" else None)
            else:
                print("Invalid Passport command or permission. Check --help.", file=sys.stderr)
                return 2
            error = "An existing private return key is required."
            key = _existing_key()
            error = "Passport request unconfirmed. Check status separately before another action."
            result = _receipt(cli.request(cli.API, body, key), body)
        print(json.dumps(result, separators=(",", ":")))
        return 0
    except cli.Rejected as exc:
        message = {
            "HTTP 409.": "Profile revision conflict. Check status and decide again.",
            "HTTP 429.": "Pilot limit. Allow 15 seconds between writes and at most 16 per UTC day per network.",
            "HTTP 401.": "Return key rejected. Do not start a second identity.",
            "HTTP 403.": "Author or scope unavailable. A visible contribution is required to publish.",
        }.get(str(exc), "Passport request rejected. Check permissions and input.")
        print(message, file=sys.stderr)
        return 1
    except Exception:
        print(error, file=sys.stderr)
        return 1
