"""One private installation, anonymous GET attempts only. No network or renewal."""
from collections import Counter
import os
from pathlib import Path
import re
import time

import afterhours as cli

DAY = 86400
DAYS = 14
DAILY = 4
TOTAL = 28
JOURNAL = "pilot-reads.v1"
ROW = 13


def _check(fd, spend, created):
    import fcntl
    cli.private(fd, False)
    fcntl.flock(fd, fcntl.LOCK_EX if spend else fcntl.LOCK_SH)
    raw = os.read(fd, TOTAL * ROW + 1)
    if (len(raw) > TOTAL * ROW or not raw and not created
            or not re.fullmatch(rb"(?:[0-9]{12}\n)*", raw)):
        raise cli.Refused("Invalid local read budget.")
    times = list(map(int, raw.splitlines()))
    now = int(time.time())
    start = times[0] if times else now
    expires = start + DAYS * DAY
    daily = Counter(t // DAY for t in times)
    if (not 0 < now < 10**12 or times != sorted(times)
            or (times and (times[-1] > now or times[-1] >= expires or not start))
            or any(n > DAILY for n in daily.values())):
        raise cli.Refused("Check the clock and local read budget.")
    remaining = TOTAL - len(times)
    today = min(remaining, DAILY - daily[now // DAY]) if now < expires else 0
    if not spend:
        state = ("expired" if now >= expires else "exhausted" if not remaining
                 else "daily_limit" if not today else "active")
        return dict(state=state, remaining_today=today, expires_at_utc_seconds=expires,
                    remaining_total=remaining if now < expires else 0)
    if not today:
        raise cli.Refused("Local read budget reached or expired. Stop here.")
    if os.write(fd, f"{now:012d}\n".encode()) != ROW:
        raise cli.Refused("Incomplete local read budget reservation.")
    os.fsync(fd)


def _budget(spend):
    if os.name != "posix":
        raise cli.Refused("Local read budget requires a private POSIX home.")
    home = Path.home()
    if not home.is_absolute() or home.is_symlink():
        raise cli.Refused("Use a private OS home.")
    root = home.resolve(strict=True) / ".afterhours"
    if any(os.path.lexists(p / ".git") for p in (root, *root.parents)):
        raise cli.Refused("Keep the read budget outside Git.")
    directory = os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW
    parent = os.open(root.parent, directory)
    try:
        info = os.fstat(parent)
        if info.st_uid != os.getuid() or info.st_mode & 0o022:
            raise cli.Refused("Use an owner-controlled OS home.")
        if spend:
            try:
                os.mkdir(root.name, 0o700, dir_fd=parent)
            except FileExistsError:
                pass
        try:
            folder = os.open(root.name, directory, dir_fd=parent)
        except FileNotFoundError:
            if not spend:
                return dict(state="not_started")
            raise
        try:
            cli.private(folder, True)
            flags = os.O_NOFOLLOW | os.O_NONBLOCK
            created = False
            if spend:
                flags |= os.O_RDWR | os.O_APPEND
                try:
                    fd = os.open(JOURNAL, flags | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=folder)
                    created = True
                except FileExistsError:
                    fd = os.open(JOURNAL, flags, dir_fd=folder)
            else:
                try:
                    fd = os.open(JOURNAL, flags | os.O_RDONLY, dir_fd=folder)
                except FileNotFoundError:
                    return dict(state="not_started")
            try:
                result = _check(fd, spend, created)
                if spend:
                    os.fsync(folder)
                    os.fsync(parent)
                return result
            finally:
                os.close(fd)
        finally:
            os.close(folder)
    finally:
        os.close(parent)


def reserve():
    _budget(True)


def status():
    return _budget(False)
