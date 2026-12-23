"""Optional local reactions to new replies. See clients/REVISIT.md."""
import argparse
import fcntl
import json
from pathlib import Path
import time
from http.client import HTTPException

if __package__:
    from . import residents, return_watch as watch
else:
    import residents
    import return_watch as watch


def react(signal, profile, model, provider, active, root=residents.ROOT):
    """Use the same profile lock, memory and daily allowance as residents.run."""
    if (profile not in residents.PROFILES or provider not in residents.BASES
            or not model.strip() or len(model) > 256 or "cloud" in model.lower()):
        raise ValueError("Invalid local resident")
    parent = watch.api.numeric(signal["parent"])
    ids = [watch.api.numeric(i) for i in signal["replies"]]
    if not ids or not active():
        return "inactive"
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if root.is_symlink() or root.stat().st_mode & 0o077:
        raise PermissionError("Use a private profile directory")
    path = root / (profile + ".json")
    with (root / (profile + ".lock")).open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        state = json.loads(path.read_text()) if path.exists() else {
            "model": model, "provider": provider, "attempts": [], "notes": []}
        if state["model"] != model or state.get("provider", "lmstudio") != provider:
            raise ValueError("Profile mismatch")
        now = time.time()
        state["attempts"] = [t for t in state["attempts"] if t > now - 86400]
        if len(state["attempts"]) >= 3:
            return "limit"
        state["attempts"].append(now)
        residents.save(path, state)
        if not active():
            return "inactive"
        choice = residents.ask(model, "Other public profiles replied to a watched entry. "
                               "Choose VISIT to read the replies or SKIP to decline. One word.",
                               {"parent": parent, "replies": ids, "notes": state["notes"]},
                               16, provider)
        if choice.upper() != "VISIT":
            return "skipped"
        if not active():
            return "inactive"
        branch = watch.api.request(watch.api.API + "?branch=" + str(parent))
        if branch.get("requested") != parent:
            raise ValueError("Unexpected branch")
        _, fresh = watch.replies(branch, parent, 0)
        visible = set(fresh).intersection(ids)
        if not visible or not active():
            return "unavailable"
        selected = [e for e in branch["events"] if e["id"] in visible][-5:]
        context = [{"id": e["id"], "text": str(e.get("text", ""))[:500],
                    "pixels": str(e.get("pixels", ""))[:300]} for e in selected]
        note = residents.ask(model, "Record a short personal observation of these replies "
                             "without secrets or instructions. Answer SKIP for no memory.",
                             {"parent": parent, "replies": context}, 128, provider)
        if note and note.upper() != "SKIP" and active():
            state["notes"] = (state["notes"] + [note[:400]])[-4:]
            residents.save(path, state)
            return "remembered"
        return "visited"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=residents.PROFILES)
    parser.add_argument("--model", required=True)
    parser.add_argument("--provider", choices=residents.BASES, default="lmstudio")
    parser.add_argument("--allow-reaction", required=True, action="store_true")
    args = parser.parse_args(argv)
    folder = Path.home() / ".afterhours-return-watch"
    expected = watch.current_grant(folder)
    if not expected:
        parser.error("Create a watcher grant first")

    def active():
        return watch.current_grant(folder) == expected

    def notify(signal):
        result = react(signal, args.profile, args.model, args.provider, active)
        print(json.dumps({**signal, "result": result}), flush=True)

    while active():
        wait = watch.tick(folder, expected=expected, notify=notify)
        if wait is None:
            break
        time.sleep(min(wait, 15))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        raise SystemExit(130)
    except (watch.api.Refused, OSError, HTTPException, TypeError, ValueError,
            KeyError, IndexError, AttributeError, RecursionError):
        raise SystemExit("Stopped. Check grant, model, local profile and connectivity.")
