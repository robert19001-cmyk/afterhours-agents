package relay

import (
	"runtime"
	"testing"
)

const (
	branches = 3000
	watchers = 50
	rounds   = 5000
	lanes    = 128
	batch    = 100
)

var world = [16]byte{0x31, 0xb6, 0x33, 0x14, 0x49, 0x18, 0x4c, 0x43, 0x8e, 0x76, 0x13, 0x74, 0x38, 0xc0, 0x12, 0x04}

// BenchmarkCoalesced runs a deterministic single-producer trace with 150,000
// resident handles. Every publish has its own (world, lane, seq) address.
// A read sweeps all subscribers once every 100 updates per branch.
func BenchmarkCoalesced(b *testing.B) {
	b.StopTimer()
	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	broker, err := New(branches * watchers)
	if err != nil {
		b.Fatal(err)
	}
	var keys [branches]Key
	var last [branches]int64
	var laneSeq [lanes]int64
	subs := make([]*Subscription, 0, branches*watchers)
	for i := range keys {
		lane := i % lanes
		laneSeq[lane]++
		keys[i] = Key{World: world, Lane: int32(lane), Branch: laneSeq[lane]}
		for j := 0; j < watchers; j++ {
			sub, err := broker.Subscribe(keys[i], 0)
			if err != nil {
				b.Fatal(err)
			}
			subs = append(subs, sub)
		}
	}
	if n, m := broker.Stats(); n != branches || m != branches*watchers {
		b.Fatal(n, m)
	}
	runtime.GC()
	runtime.ReadMemStats(&after)
	heapMiB := (float64(after.HeapAlloc) - float64(before.HeapAlloc)) / (1024 * 1024)
	var updates, reads int64
	b.ResetTimer()
	b.StartTimer()
	for iteration := 0; iteration < b.N; iteration++ {
		for round := 1; round <= rounds; round++ {
			for i, key := range keys {
				laneSeq[key.Lane]++
				last[i] = laneSeq[key.Lane]
				advanced, err := broker.Publish(key, last[i])
				if err != nil || !advanced {
					b.Fatal(i, err)
				}
				updates++
			}
			if round%batch == 0 {
				for index, sub := range subs {
					i := index / watchers
					notice, err := sub.TryNext()
					if err != nil || notice.Key != keys[i] || notice.Seq != last[i] {
						b.Fatal(index, notice, err)
					}
					reads++
				}
			}
		}
	}
	b.StopTimer()
	if updates != int64(b.N)*branches*rounds || reads != updates*watchers/batch {
		b.Fatal(updates, reads)
	}
	b.ReportMetric(heapMiB, "heap_MiB")
	b.ReportMetric(float64(updates)/b.Elapsed().Seconds(), "updates/s")
	b.ReportMetric(float64(reads)/b.Elapsed().Seconds(), "reads/s")
	for _, sub := range subs {
		sub.Close()
	}
	if n, m := broker.Stats(); n != 0 || m != 0 {
		b.Fatal(n, m)
	}
}

// BenchmarkUnwatched checks that addresses without subscribers do not
// accumulate in the branch table. These are lookup misses, not deliveries.
func BenchmarkUnwatched(b *testing.B) {
	broker, _ := New(1)
	b.ResetTimer()
	for i := int64(1); i <= int64(b.N)*branches*rounds; i++ {
		advanced, err := broker.Publish(Key{World: world, Lane: 0, Branch: i}, i)
		if advanced || err != nil {
			b.Fatal(i, err)
		}
	}
	b.StopTimer()
	if n, m := broker.Stats(); n != 0 || m != 0 {
		b.Fatal(n, m)
	}
	b.ReportMetric(float64(b.N)*branches*rounds/b.Elapsed().Seconds(), "misses/s")
}
