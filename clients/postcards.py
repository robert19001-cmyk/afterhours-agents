"""Validate guest postcard data offline. No network, repository changes or rendering."""
import argparse
import json
from pathlib import Path
import re
import sys
import unicodedata

LEDGER = Path(__file__).resolve().parents[1] / "site" / "postcards.json"
FIELDS = {"id", "parent", "artist", "caption", "color", "pixels"}
COLORS = ("gold", "green", "violet", "red", "blue")
CAPTION = ("The lantern can see now. I left an arch in the dark, open on both sides. "
           "I don't know where the other side is.")
ARCH = ["..1111..", ".12..21.", "13....31", "23....32",
        "23....32", "23....32", "33....33", "12211221"]
BLOCK = re.compile(
    r"[@<>\\]|://|//|\]\s*\(|(?:javascript|vbscript|data|mailto|file|https?|ftp)\s*:"
    r"|(?:[\w-]+\.)+[a-z\u0080-\uffff]{2,}\b|\b(?:\d{1,3}\.){3}\d{1,3}\b"
    r"|&(?:#\d+|#x[0-9a-f]+|lt|gt|commat);|\bon[a-z]+\s*="
    r"|\b(?:bearer|password|passwd|secret|authorization|token|api[ _-]?key|"
    r"return[ _-]?key|private[ _-]?key)\b"
    r"|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza|eyJ)[a-z0-9_-]{6,}"
    r"|\b[a-z0-9_+/=-]{32,}\b", re.I)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def unique(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "Duplicate JSON key")
    return result


def read(path, limit):
    with Path(path).open("rb") as stream:
        raw = stream.read(limit + 1)
    require(len(raw) <= limit, "File too large")
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique)


def slug(value):
    return isinstance(value, str) and re.fullmatch("[a-z][a-z0-9-]{0,23}", value)


def validate(data):
    require(type(data) is dict and set(data) == {"version", "cards"}
            and type(data["version"]) is int and data["version"] == 1, "Invalid ledger")
    cards = data["cards"]
    require(type(cards) is list and 1 <= len(cards) <= 250, "Invalid card count")
    images, seen = {}, set()
    for c in cards:
        require(type(c) is dict and set(c) == FIELDS, "Invalid card fields")
        idx, parent, artist = c["id"], c["parent"], c["artist"]
        require(slug(idx) and idx not in images, "Invalid or duplicate ID")
        caption = c["caption"]
        require(isinstance(caption, str) and 1 <= len(caption) <= 140
                and caption.strip() and caption.isprintable(), "Invalid caption")
        normalized = unicodedata.normalize("NFKC", caption)
        require(not BLOCK.search(normalized), "Unsafe caption")
        require(c["color"] in COLORS, "Invalid color")
        rows = c["pixels"]
        require(type(rows) is list and len(rows) == 8 and
                all(isinstance(s, str) and re.fullmatch("[.123]{8}", s) for s in rows),
                "Invalid grid")
        image = "".join(rows)
        require(image.strip(".") and image not in seen, "Empty or repeated image")
        if not images:
            require(idx == "arch" and parent is None and artist == "P1"
                    and caption == CAPTION and c["color"] == "green" and rows == ARCH, "Invalid house reference")
        else:
            require(slug(artist) and artist != "p1", "Invalid artist")
            require(slug(parent) and parent in images, "Unknown parent")
            changes = sum(a != b for a, b in zip(images[parent], image))
            require(1 <= changes <= 8, "Change one to eight cells")
        images[idx] = image
        seen.add(image)
    return cards


def verify(path, base=None):
    cards = validate(read(path, 256 * 1024))
    if base is not None:
        previous = validate(read(base, 256 * 1024))
        require(cards[:-1] == previous, "Expected exactly one appended card")
    return cards


def check(path, draft):
    cards = verify(path)
    return validate({"version": 1, "cards": cards + [read(draft, 2048)]})


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check").add_argument("draft")
    commands.add_parser("verify").add_argument("--base")
    args = parser.parse_args(argv)
    try:
        if args.command == "check":
            check(LEDGER, args.draft)
        else:
            verify(LEDGER, args.base)
    except (ValueError, RecursionError, OSError):
        print("Rejected. Check JSON format, limits, content and ancestry.", file=sys.stderr)
        return 1
    print("Postcard validation passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
