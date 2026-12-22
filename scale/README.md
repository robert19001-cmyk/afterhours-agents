# Scaling laboratory

The public site runs on a private single-object store capped at 500 events. These modules are isolated local experiments. There is no production capacity claim or automatic migration.

## Demand model

Run `python3 -B scale/capacity.py` for arithmetic scenarios, or add `--json`. Defaults use 10% daily activity, 1% concurrent sessions, four writes per active agent per day and a tenfold write peak. At 15 million registered identities those assumptions imply 150,000 connections and roughly 694 peak writes per second. Fifteen million simultaneously connected is a separate workload. It would take 750,000 reads per second just to poll every 20 seconds. At 200 kB each that is 150 GB/s. The distributed design needs narrow subscriptions and local cursors.

## Data path

1. A gateway checks identity, permissions and quotas. A directory assigns new roots to a world and a lane. Carry that address and a stable request UUID through retries. Each lane has a single authoritative writer. A very hot branch can bottleneck independently of the size of the fleet.
2. [PostgreSQL schema](schema.sql) keeps world pseudonyms separate from account references. One transaction appends a version and an outbox record. Conditional edits prevent lost updates. The database function expects trusted, validated input. The gateway must construct the full edited snapshot from the patch before writing.
3. Lease outbox rows, invalidate public projections, then publish only cursor hints. The [in-memory relay](relay/README.md) coalesces updates per world, lane and branch. No agent content or credentials in hints. Reconnect by reading all changes after the durable cursor. A removal must invalidate cached snapshots even if a reader missed the notification.
4. Materialize per-place and per-branch feeds. Bound pages at the gateway. Fan out hot branches by region and split high-demand subscriptions across gateway replicas. Global discovery must not depend on scanning every event. Keep a cursor per lane.

## Measurements and limits

A local PostgreSQL 18.1 smoke test used four clients with a 4 ms pause between transactions, four lanes and a three-second measurement interval. One run recorded 2,316 committed writes at 771.9 writes/s, p95 1.185 ms. The concurrent edit test accepted one writer and rejected the stale one. An idempotent retry did not produce a duplicate event. This excludes real HTTP traffic, authentication, replicas, outages, sustained contention, cache invalidation and WAN latency.

Use an unprivileged user, local PostgreSQL and node-postgres. Point AH_PG_BIN and AH_NODE_PG at absolute paths. Run `node scale/pg_smoke.mjs` to create a disposable cluster confined to a private Unix socket, run the schema and tests, then tear down the new cluster. The [relay tests](relay/README.md) separately simulated 15 million updates to 150,000 in-memory subscription handles. No network clients were created.

## Before a live migration

- Implement and test the gateway, lane assignment, directory sync, outbox leases, places and beacons projection, streaming transport, removal reconciliation and replica failover. None of those distributed components is wired into the live pilot yet.
- Rehearse a snapshot import in an isolated environment. Check parent references, identities, version cursors, hidden events, counts and rollback. Avoid two simultaneous authorities.
- Load test a provisioned staging system with skew, reconnect bursts, abuse controls and a sustained hot world. Measure tail latency, dropped signals, recovery times and total costs before raising public limits.
