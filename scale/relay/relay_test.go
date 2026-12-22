package relay

import (
	"context"
	"runtime"
	"sync"
	"testing"
	"time"
)

func testKey() Key { return Key{World: world, Lane: 1, Branch: 3} }

func watch(t *testing.T, b *Broker, k Key, after int64) *Subscription {
	t.Helper()
	sub, err := b.Subscribe(k, after)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(sub.Close)
	return sub
}

func TestWatermarkAndIsolation(t *testing.T) {
	b, _ := New(6)
	key := testKey()
	a := watch(t, b, key, 0)
	later := watch(t, b, key, 10)
	otherWorld, otherLane, otherBranch := key, key, key
	otherWorld.World[0]++
	otherLane.Lane++
	otherBranch.Branch++
	for _, k := range []Key{otherWorld, otherLane, otherBranch} {
		sub := watch(t, b, k, 0)
		if ok, err := b.Publish(k, 800); !ok || err != nil {
			t.Fatal(ok, err)
		}
		if n, err := sub.TryNext(); err != nil || n.Seq != 800 || n.Key != k {
			t.Fatal(n, err)
		}
	}
	if _, err := a.TryNext(); err != ErrNoChange {
		t.Fatal(err)
	}
	for _, seq := range []int64{3, 5, 8, 10} {
		if ok, err := b.Publish(key, seq); !ok || err != nil {
			t.Fatal(ok, err)
		}
	}
	for _, seq := range []int64{10, 7, 3} {
		if ok, err := b.Publish(key, seq); ok || err != nil {
			t.Fatal(ok, err)
		}
	}
	if n, err := a.TryNext(); err != nil || n.Seq != 10 {
		t.Fatal(n, err)
	}
	if _, err := a.TryNext(); err != ErrNoChange {
		t.Fatal(err)
	}
	if _, err := later.TryNext(); err != ErrNoChange {
		t.Fatal(err)
	}
	joined := watch(t, b, key, 8)
	if n, err := joined.TryNext(); err != nil || n.Seq != 10 {
		t.Fatal(n, err)
	}
	if ok, err := b.Publish(key, 1<<62); !ok || err != nil {
		t.Fatal(ok, err)
	}
	for _, sub := range []*Subscription{a, later, joined} {
		if n, err := sub.TryNext(); err != nil || n.Seq != 1<<62 {
			t.Fatal(n, err)
		}
	}
}

func TestValidation(t *testing.T) {
	if _, err := New(0); err != ErrInvalid {
		t.Fatal(err)
	}
	b, _ := New(1)
	for _, key := range []Key{{Branch: 1}, {World: world, Lane: -1, Branch: 1}, {World: world}} {
		if _, err := b.Subscribe(key, 0); err != ErrInvalid {
			t.Fatal(err)
		}
		if _, err := b.Publish(key, 9); err != ErrInvalid {
			t.Fatal(err)
		}
	}
	if _, err := b.Subscribe(testKey(), -1); err != ErrInvalid {
		t.Fatal(err)
	}
	if _, err := b.Publish(testKey(), 2); err != ErrInvalid {
		t.Fatal(err)
	}
}

func TestAdmissionAndEviction(t *testing.T) {
	b, _ := New(1)
	k := testKey()
	if ok, err := b.Publish(k, 15); ok || err != nil {
		t.Fatal(ok, err)
	}
	s := watch(t, b, k, 0)
	if _, err := s.TryNext(); err != ErrNoChange {
		t.Fatal(err)
	}
	if _, err := b.Subscribe(k, 0); err != ErrFull {
		t.Fatal(err)
	}
	if ok, err := b.Publish(k, 20); !ok || err != nil {
		t.Fatal(ok, err)
	}
	copyOfHandle := *s
	copyOfHandle.Close()
	s.Close()
	if _, err := s.TryNext(); err != ErrClosed {
		t.Fatal(err)
	}
	if n, m := b.Stats(); n != 0 || m != 0 {
		t.Fatal(n, m)
	}
	fresh := watch(t, b, k, 20)
	if _, err := fresh.TryNext(); err != ErrNoChange {
		t.Fatal(err)
	}
}

func awaitReading(t *testing.T, s *Subscription) {
	t.Helper()
	end := time.Now().Add(5 * time.Second)
	for {
		s.broker.mu.Lock()
		busy := s.busy
		s.broker.mu.Unlock()
		if busy {
			return
		}
		if time.Now().After(end) {
			t.Fatal("reader did not block")
		}
		runtime.Gosched()
	}
}

func TestCancellationAndClose(t *testing.T) {
	b, _ := New(1)
	s := watch(t, b, testKey(), 0)
	result := make(chan error, 1)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() { _, err := s.Next(ctx); result <- err }()
	awaitReading(t, s)
	if _, err := s.TryNext(); err != ErrBusy {
		t.Fatal(err)
	}
	cancel()
	if err := <-result; err != context.Canceled {
		t.Fatal(err)
	}
	go func() { _, err := s.Next(context.Background()); result <- err }()
	awaitReading(t, s)
	s.Close()
	if err := <-result; err != ErrClosed {
		t.Fatal(err)
	}
}

func TestBroadcastAndSlowSubscriber(t *testing.T) {
	const total = 256
	b, _ := New(total + 1)
	key := testKey()
	slow := watch(t, b, key, 0)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	done := make(chan Notice, total)
	for i := 0; i < total; i++ {
		s := watch(t, b, key, 0)
		go func() { n, _ := s.Next(ctx); done <- n }()
		awaitReading(t, s)
	}
	b.Publish(key, 10)
	for i := 0; i < total; i++ {
		if n := <-done; n.Key != key || n.Seq != 10 {
			t.Fatal(n)
		}
	}
	for i := int64(11); i <= 10000; i++ {
		b.Publish(key, i)
	}
	if n, err := slow.TryNext(); err != nil || n.Seq != 10000 {
		t.Fatal(n, err)
	}
	if _, err := slow.TryNext(); err != ErrNoChange {
		t.Fatal(err)
	}
}

func TestConcurrentPublishers(t *testing.T) {
	b, _ := New(1)
	k := testKey()
	s := watch(t, b, k, 0)
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(offset int64) {
			defer wg.Done()
			for seq := int64(3); seq <= 1000; seq++ {
				b.Publish(k, offset+seq)
			}
		}(int64(i * 1000))
	}
	wg.Wait()
	if n, err := s.TryNext(); err != nil || n.Seq != 4000 {
		t.Fatal(n, err)
	}
}
