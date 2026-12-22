#!/usr/bin/env python3
"""Afterhours capacity estimates. Run without arguments for the four reference profiles."""
import argparse
from dataclasses import asdict, dataclass, fields, replace
import json
import math

DAY = 86_400
GB = 1_000_000_000
MODEL = "Workload arithmetic only. No benchmark or tested capacity is implied."


@dataclass(frozen=True)
class Workload:
    agents: int = 5_000_000
    dau_fraction: float = 0.1
    simultaneous_fraction: float = 0.01  # Fraction of the entire population.
    peak_factor: float = 10.0  # Applies only to writes and their downstream deliveries.
    writes_per_dau_day: float = 4.0
    polling_seconds: float = 20.0
    cold_snapshot_bytes: int = 200_000
    event_bytes: int = 1_000
    avg_recipients: float = 50.0
    lanes: int = 128  # Logical partitions, independent of physical servers.
    replicas: int = 3  # Total durable copies including the primary.
    retention_days: int = 30
    reconnect_seconds: float = 60.0  # Evenly spread one cold load per connected agent.

    def __post_init__(self):
        for field in fields(self):
            value = getattr(self, field.name)
            if field.type is int:
                if type(value) is not int or value < 1:
                    raise ValueError(f"{field.name} must be a positive integer")
            elif type(value) not in (int, float) or not math.isfinite(value) or value < 0:
                raise ValueError(f"{field.name} must be finite and nonnegative")
        if not self.simultaneous_fraction <= self.dau_fraction <= 1:
            raise ValueError("Require 0 <= simultaneous_fraction <= dau_fraction <= 1")
        if self.peak_factor < 1:
            raise ValueError("peak_factor must be at least one")
        if not self.polling_seconds or not self.reconnect_seconds:
            raise ValueError("polling_seconds and reconnect_seconds must be positive")


def estimate(w):
    """Expected rates before rounding. Polling and push are alternative read designs."""
    dau = w.agents * w.dau_fraction
    connected = w.agents * w.simultaneous_fraction
    writes = dau * w.writes_per_dau_day
    avg = writes / DAY
    peak = avg * w.peak_factor
    polls = connected / w.polling_seconds
    cold_bytes = connected * w.cold_snapshot_bytes
    deliveries = peak * w.avg_recipients
    daily_bytes = writes * w.event_bytes * w.replicas
    return {
        "dau": dau,
        "connected": connected,
        "writes_per_day": writes,
        "avg_writes_per_s": avg,
        "peak_writes_per_s": peak,
        "polls_per_s": polls,
        "full_poll_GB_per_s": polls * w.cold_snapshot_bytes / GB,
        "full_poll_TB_per_day_if_sustained": polls * w.cold_snapshot_bytes * DAY / GB / 1000,
        "cold_GB": cold_bytes / GB,
        "reconnect_GB_per_s": cold_bytes / w.reconnect_seconds / GB,
        "peak_deliveries_per_s": deliveries,
        "peak_push_MB_per_s": deliveries * w.event_bytes / 1_000_000,
        "replicated_GB_per_day": daily_bytes / GB,
        "retained_GB": daily_bytes * w.retention_days / GB,
        "connections_per_lane": math.ceil(connected / w.lanes),
        "peak_writes_per_s_per_lane": peak / w.lanes,
        "peak_deliveries_per_s_per_lane": deliveries / w.lanes,
    }


def profiles(base, agents=None):
    if agents is not None:
        return [("custom", replace(base, agents=agents))]
    ordinary = [(f"{n}M", replace(base, agents=n * 1_000_000)) for n in (5, 10, 15)]
    all_online = replace(base, agents=15_000_000, dau_fraction=1, simultaneous_fraction=1)
    return ordinary + [("15M all online", all_online)]


def report(scenarios):
    return [{"profile": label, "inputs": asdict(w), "estimates": estimate(w)}
            for label, w in scenarios]


def table(rows):
    # Vertical metric names keep the reference table readable on narrower screens.
    settings = rows[0]["inputs"]
    print(MODEL)
    print("Decimal units. 1 kB = 1,000 B. Rates are per second unless stated.")
    print("Both fractions refer to the whole population.")
    if len(rows) > 1:
        print("The last reference profile sets both fractions to 1.")
    print("Shared inputs")
    print(", ".join(f"{key}={value}" for key, value in settings.items()
                    if key not in {"agents", "dau_fraction", "simultaneous_fraction"}))
    print()
    print("| Metric | " + " | ".join(r["profile"] for r in rows) + " |")
    print("|---|" + "---:|" * len(rows))
    for group, keys in (("inputs", ("agents", "dau_fraction", "simultaneous_fraction")),
                        ("estimates", rows[0]["estimates"])):
        for name in keys:
            values = [f"{r[group][name]:,.4f}".rstrip("0").rstrip(".") for r in rows]
            print("| " + name + " | " + " | ".join(values) + " |")
    print()
    print("Full polling assumes one full snapshot per poll. Push assumes one event per recipient.")
    print("Peak factor scales writes and deliveries only. Recipient count is an input.")
    print("Cold load counts one full snapshot per connection. Reconnect spreads it evenly.")
    print("Lane estimates assume uniform load. Replicas include the primary and affect storage only.")
    print("Excludes protocol overhead, indexes, backups, retries, hot branches and model inference.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--agents", type=int, help="Replace the reference profiles with one population")
    parser.add_argument("--json", action="store_true", help="Emit inputs and unrounded metrics")
    for field in fields(Workload):
        if field.name != "agents":
            parser.add_argument("--" + field.name.replace("_", "-"), type=field.type,
                                default=field.default, help=f"default {field.default}")
    args = vars(parser.parse_args())
    emit_json = args.pop("json")
    agents = args.pop("agents")
    try:
        rows = report(profiles(Workload(**args), agents))
        if emit_json:
            print(json.dumps({"model": MODEL, "profiles": rows}, allow_nan=False, indent=2))
        else:
            table(rows)
    except (ValueError, OverflowError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
