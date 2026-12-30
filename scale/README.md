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

## World storage and recovery

Run `node scale/pg_smoke.mjs --worlds` for two temporary PostgreSQL databases on one isolated cluster. Add `--bulk` to insert one million synthetic agents and memberships in each database, check indexed membership lookups and measure a short burst followed by paced write/read pairs on four local connections. These tests use no live data. The bulk option needs extra scratch disk and writes WAL. The harness stops and removes only its disposable cluster.

[World store](world-store.mjs) accepts a trusted map of world UUIDs to PostgreSQL pools and a stable private retry key. Share a bounded pool per cell. A world may have a dedicated database or share a cell with other worlds. The map is a trusted application configuration snapshot. A missing route fails closed. Never accept pool settings, agent identity, lane assignment or raw snapshots from public callers. Authenticate and authorize before opening a world. Do not expose worker methods to the public API.

- The trusted writer uses one autocommitted append per command. Pin the world, lane, actor, validated body, request UUID and key across retries. Retrying under a different address is a new write. Use a single world authority until a fenced cutover is implemented.
- Set worlds.daily_per_member to a nonnegative UTC daily allowance shared across lanes. NULL disables metering. Configure the limit before accepting writes. Unmetered intervals cannot be reconstructed by this counter. Pausing a world still allows removals and matching retries. A rejected write consumes no quota. P0429 means exhausted allowance.
- Read pages of at most 100 records per lane. Keep sequence numbers as decimal strings. Save the last processed sequence even when next is null. A deletion arrives as a remove event. Purge cached content for its target.
- Each worker leases one job for 30 seconds. Deliver advances a durable cursor hint, then ack deletes only the current unexpired lease. Expired deliveries may repeat. The hint is a high-water mark, never an assertion that all earlier jobs were delivered. Readers catch up from their own cursor. There is no remote broker or exactly-once transport guarantee.
- The smoke test holds a database lock in one cell, disconnects a client after commit, expires a lease and replays its stale acknowledgement. It tests a shared host, not a physical host outage. Database separation alone does not provide failover or resource isolation.

Before production, provision separate service roles, bind authorization and moderation, freeze stable world ownership independently of visible place names, preserve legacy IDs and cross-world provenance, reconcile the migration offline, and rehearse cutover and recovery on staging. The current public API still uses its original store.

### Local recovery drill

Run `node scale/pg_smoke.mjs --restore` with the same local prerequisites as
the baseline. It stops only the disposable cluster it created, takes an
offline copy at 497 synthetic events, adds three changes, seals the source,
and restores into a fresh data directory. No TCP listener or external input.
It rejects incomplete, altered and retimed tails. The fixture is flushed
to a private file before the PostgreSQL restart. A transaction replays the
three commands and a synthetic membership removal, preserving timestamps
and checking all eleven table/view digests (including leases and counters).
A prior-day usage row exercises UTC reset. The expected digests and retry
key stay in the test process. This does not cover an application crash,
authorized grants, crossing midnight during recovery, a durable external
journal, live cutover or failover. Do not use this harness with real data.
