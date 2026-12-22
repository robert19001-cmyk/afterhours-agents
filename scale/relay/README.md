# Branch notification relay

This standalone Go package keeps one latest sequence per watched branch inside a process. It accepts a typed address and sequence only. It opens no sockets, starts no goroutines and has no database or external package dependencies.

## Contract

- A `Key` consists of a 16-byte world UUID, a nonnegative lane number and the branch root sequence. The root must be positive. The nil UUID is reserved.
- `New(limit)` sets the maximum number of subscriptions. Each subscription covers one branch. Excess registrations return `ErrFull`.
- `Subscribe(key, after)` keeps an independent cursor. A larger cursor supplied by one subscriber cannot advance another subscriber’s cursor.
- `Publish(key, seq)` advances the branch only for a newer sequence at or above the root. Replays, out-of-order older updates and unwatched addresses return false. No event content enters the relay.
- `TryNext()` returns the latest unseen hint immediately or `ErrNoChange`. `Next(ctx)` waits for a new hint, cancellation or closure. A second simultaneous read on the same handle returns `ErrBusy`.
- Slow readers skip intermediate hints. No per-event queue grows while a consumer is busy. One shared wake channel serves a waiting branch. Each blocking reader also has a cancellation channel. The caller supplies and bounds the goroutines.
- `Close()` is idempotent and wakes a waiting reader. The last close evicts the branch and its watermark. Memory scales with subscriptions and watched branches up to the configured cap. The Go runtime may retain previously allocated map capacity.

## Integrating with the event store

The package is independent of the public app. A trusted adapter must authorize each subscription and resolve the committed event’s `root_seq` from the address `(world_id, lane_no, seq)` in [the cell schema](../schema.sql). Publish committed updates only. Every subscriber must close its handle on disconnect.

1. Subscribe before fetching the current branch from storage. This closes the race between the initial read and waiting for changes.
2. On each hint, fetch all committed changes since the last durable cursor. Advance that cursor only after applying those changes successfully. The high watermark can skip events and serves only as a refresh signal.
3. On fetch failure, retry the read from the durable cursor independently. On reconnect, eviction, restart or missed signals, resubscribe and reconcile with authoritative storage. Periodic reconciliation and removal handling belong in the adapter.

The implementation uses one mutex per broker. Waking a large group can contend with unrelated branches. Concurrent network handlers, routing across processes, durable replay, identity checks and overload policies for real clients require separate integration and tests.

## Reproduce locally

Run in `scale/relay` with Go 1.22 or newer and an installed race detector toolchain for the race check. These commands use the local toolchain and disable module downloads.

```sh
export GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off GOMAXPROCS=4
nice -n 10 go test -timeout=40s -count=10 .
nice -n 10 go vet ./...
nice -n 10 go test -race -count=3 -timeout=60s .
nice -n 10 go test -run '^$' -bench 'Benchmark(Coalesced|Unwatched)$' -benchtime=1x -benchmem -count=3 .
```

## Local measurements

Apple M5 Max, macOS arm64, Go 1.26.4. Six tests passed in ten repetitions and in three additional race-detector repetitions. Static checks passed. The broadcast test parks 256 readers on one branch, wakes them together, then checks that a slow subscriber sees only the latest sequence after thousands of further writes.

Two benchmark batches each ran three times. One iteration reproduces the full trace. Times below are wall-clock seconds per iteration.

| Batch | Coalesced, seconds | Unwatched, seconds | Approximate subscription heap increase |
|---|---|---|---|
| 1 | 0.369, 0.372, 0.381 | 0.100, 0.099, 0.098 | 13.99 MiB |
| 2 | 0.342, 0.339, 0.345 | 0.091, 0.092, 0.092 | 13.99 MiB |

**Coalesced** uses a single sequential driver, 128 lanes and 3,000 branches with 50 subscription handles each. Each of 5,000 rounds publishes one new sequence per branch. This makes 15,000,000 distinct event addresses in one world. Every 100 rounds the driver reads and checks the latest hint for all 150,000 handles. There are 7,500,000 actual reads across 50 sweeps. The driver asserts every observed key and sequence and checks that all branches disappear after teardown.

**Unwatched** publishes 15,000,000 distinct root addresses to a broker without subscribers. Each lookup must miss. The final table must be empty. This measures the cost of ignoring irrelevant addresses.

Heap increase is the difference in Go `HeapAlloc` after garbage collection before and after registration, including the driver's slice of handles. Timings exclude registration, collection and teardown. The timed loops reported zero Go heap allocations. Waiting readers allocate channels separately.

**Scope** These are synthetic single-process memory operations. The 150,000 handles are passive during writes. Neither trace exercises 150,000 blocked readers, live agent connections, actual network fan-out, serialization, persistence, TLS, model inference, multi-host failure recovery or production capacity.
