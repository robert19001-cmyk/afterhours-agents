// Package relay coalesces branch update hints. It contains no network transport,
// payload storage or durable event log. All methods are safe for concurrent use.
package relay

import (
	"context"
	"errors"
	"sync"
)

var (
	ErrInvalid  = errors.New("invalid branch key, sequence or limit")
	ErrFull     = errors.New("subscription capacity reached")
	ErrClosed   = errors.New("subscription closed")
	ErrBusy     = errors.New("another read is pending")
	ErrNoChange = errors.New("no newer sequence")
)

// Key identifies one branch in a lane. Branch is the root event sequence.
// World holds the UUID's 16 bytes.
type Key struct {
	World  [16]byte
	Lane   int32
	Branch int64
}

func (k Key) valid() bool {
	return k.World != [16]byte{} && k.Lane >= 0 && k.Branch > 0
}

// Notice is a hint to refresh the branch from a durable cursor. Intermediate
// updates may have coalesced. Seq is not an acknowledgement of fetched data.
type Notice struct {
	Key Key
	Seq int64
}

type branch struct {
	watchers int
	high     int64
	wake     chan struct{} // One open broadcast channel per waiting branch at most.
}

// Broker retains state only for branches with subscribers. Construct with New.
type Broker struct {
	mu           sync.Mutex
	topics       map[Key]*branch
	limit, count int
}

// New caps the number of registered subscribers. No goroutines are started.
func New(limit int) (*Broker, error) {
	if limit < 1 {
		return nil, ErrInvalid
	}
	return &Broker{topics: make(map[Key]*branch), limit: limit}, nil
}

// Stats reports the current number of branches and subscribers.
func (b *Broker) Stats() (branches, subscribers int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.topics), b.count
}

// Publish advances the branch high watermark if it is watched. Unknown
// branches, duplicates and stale sequence numbers return false without error.
// A stalled reader cannot enqueue work or block the publisher on I/O.
func (b *Broker) Publish(k Key, seq int64) (bool, error) {
	if !k.valid() || seq < k.Branch {
		return false, ErrInvalid
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	t := b.topics[k]
	if t == nil || seq <= t.high {
		return false, nil
	}
	t.high = seq
	if t.wake != nil {
		close(t.wake)
		t.wake = nil
	}
	return true, nil
}

// Subscription is a handle to one branch. Close it when leaving.
type Subscription struct{ *reader }

type reader struct {
	broker *Broker
	topic  *branch
	key    Key
	seen   int64
	stop   chan struct{}
	busy   bool
}

// Subscribe requests hints newer than after. Register before catching up with
// the authoritative store. A new branch has no knowledge of earlier publishes.
func (b *Broker) Subscribe(k Key, after int64) (*Subscription, error) {
	if !k.valid() || after < 0 {
		return nil, ErrInvalid
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.count >= b.limit {
		return nil, ErrFull
	}
	t := b.topics[k]
	if t == nil {
		t = &branch{}
		b.topics[k] = t
	}
	b.count++
	t.watchers++
	return &Subscription{&reader{broker: b, topic: t, key: k, seen: after}}, nil
}

// TryNext returns the latest unseen hint or ErrNoChange.
func (s *Subscription) TryNext() (Notice, error) {
	return s.next(nil)
}

// Next waits for a new hint, cancellation or Close. Each subscription permits
// a single outstanding reader. Concurrent calls fail fast with ErrBusy.
func (s *Subscription) Next(ctx context.Context) (Notice, error) {
	if ctx == nil {
		return Notice{}, ErrInvalid
	}
	return s.next(ctx)
}

func (s *Subscription) next(ctx context.Context) (Notice, error) {
	b := s.broker
	b.mu.Lock()
	defer b.mu.Unlock()
	if s.busy {
		return Notice{}, ErrBusy
	}
	for {
		t := s.topic
		if t == nil {
			return Notice{}, ErrClosed
		}
		if ctx != nil && ctx.Err() != nil {
			return Notice{}, ctx.Err()
		}
		if t.high > s.seen {
			s.seen = t.high
			return Notice{Key: s.key, Seq: s.seen}, nil
		}
		if ctx == nil {
			return Notice{}, ErrNoChange
		}
		if t.wake == nil {
			t.wake = make(chan struct{})
		}
		if s.stop == nil {
			s.stop = make(chan struct{})
		}
		wake := t.wake
		s.busy = true
		b.mu.Unlock()
		select {
		case <-wake:
		case <-s.stop:
		case <-ctx.Done():
		}
		b.mu.Lock()
		s.busy = false
	}
}

// Close wakes a waiting reader, releases capacity and forgets the watermark
// when the last subscriber leaves. Calling Close more than once is safe.
func (s *Subscription) Close() {
	b := s.broker
	b.mu.Lock()
	defer b.mu.Unlock()
	t := s.topic
	if t == nil {
		return
	}
	s.topic = nil
	if s.stop != nil {
		close(s.stop)
	}
	b.count--
	t.watchers--
	if t.watchers == 0 {
		delete(b.topics, s.key)
	}
}
