/*
===========================================================================

lock_reentry_test.go - a door that asks for the store again fails at once

The 2026-11-29 stalls (#4883): a write door's callback reached a store
method, the method asked the non-reentrant RWMutex for a lock the same
goroutine already held, and the world froze until the stall watchdog
restarted it - eight times in eighteen minutes. The rule "a door never
re-enters" lived in comments. These tests re-enter on purpose - read
and write, deferred and immediate, and a door calling itself - and
require the panic the lock now raises (#5177), naming the method that
re-entered and the door it is inside. Two more tests hold the lock
from another goroutine and require ordinary waits, not panics.

===========================================================================
*/

package store

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

/*
================
expectStoreReentry

Runs fn, which re-enters the store from inside a door, and requires
the re-entry panic: both names and the not-reentrant rule. Without
the panic the door would hang on the real lock, so reaching the
assertion at all is half the proof; the other half is that the
store still answers afterwards (the door's deferred unlock ran
while the panic unwound).
================
*/
func expectStoreReentry(t *testing.T, s *Store, fn func(), reentered, door string) {
	t.Helper()
	defer func() {
		r := recover()
		if r == nil {
			t.Fatalf("the re-entering door did not panic; on the real lock it hangs (#4883)")
		}
		msg := fmt.Sprint(r)
		for _, want := range []string{reentered, door, "not reentrant"} {
			if !strings.Contains(msg, want) {
				t.Fatalf("re-entry panic %q does not name %q", msg, want)
			}
		}
	}()
	fn()
}

/*
================
TestStoreDoorReentryReadInsideDeferredDoor

The 11-29 shape exactly: inside the deferred write door, a read
door (the write epoch) asks for the lock the same goroutine holds
for writing.
================
*/
func TestStoreDoorReentryReadInsideDeferredDoor(t *testing.T) {
	s, a, _ := batchFixture(t)
	s.BeginTickBatch()
	expectStoreReentry(t, s, func() {
		s.UpdateCharacterDeferred(a, "reentry-test", func() bool {
			_ = s.CharacterWriteEpoch(a)
			return false
		})
	}, "Store.CharacterWriteEpoch", "Store.UpdateCharacterDeferred")
	s.FlushTickBatch()
	_ = s.CharacterWriteEpoch(a)
}

/*
================
TestStoreDoorReentryReadInsideImmediateDoor
================
*/
func TestStoreDoorReentryReadInsideImmediateDoor(t *testing.T) {
	s, a, _ := batchFixture(t)
	expectStoreReentry(t, s, func() {
		s.UpdateCharacter(a, "reentry-test", func() bool {
			_ = s.CharacterWriteEpoch(a)
			return false
		})
	}, "Store.CharacterWriteEpoch", "Store.UpdateCharacter")
	_ = s.CharacterWriteEpoch(a)
}

/*
================
TestStoreDoorReentryWriteInsideDeferredDoor
================
*/
func TestStoreDoorReentryWriteInsideDeferredDoor(t *testing.T) {
	s, a, _ := batchFixture(t)
	s.BeginTickBatch()
	expectStoreReentry(t, s, func() {
		s.UpdateCharactersDeferred([]*domain.Character{a}, "reentry-test", func() bool {
			s.UpdateCharacter(a, "reentry-inner", func() bool { return true })
			return false
		})
	}, "Store.UpdateCharacter", "Store.UpdateCharactersDeferred")
	s.FlushTickBatch()
	_ = s.CharacterWriteEpoch(a)
}

/*
================
TestStoreDoorReentryWriteInsideImmediateDoor
================
*/
func TestStoreDoorReentryWriteInsideImmediateDoor(t *testing.T) {
	s, a, _ := batchFixture(t)
	expectStoreReentry(t, s, func() {
		s.UpdateCharacter(a, "reentry-test", func() bool {
			s.MutateCharacter(a, "reentry-inner", func() {})
			return false
		})
	}, "Store.MutateCharacter", "Store.UpdateCharacter")
	_ = s.CharacterWriteEpoch(a)
}

/*
================
TestStoreDoorReentrySameDoorRecursive

A door whose callback calls the same door again: the acquiring
frame and the door it is inside are one method, and the rule must
still fire - the holder sits deeper than the acquirer.
================
*/
func TestStoreDoorReentrySameDoorRecursive(t *testing.T) {
	s, a, _ := batchFixture(t)
	expectStoreReentry(t, s, func() {
		s.UpdateCharacter(a, "reentry-test", func() bool {
			s.UpdateCharacter(a, "reentry-inner", func() bool { return true })
			return false
		})
	}, "Store.UpdateCharacter", "Store.UpdateCharacter")
	_ = s.CharacterWriteEpoch(a)
}

/*
================
TestStoreDoorConcurrentSameDoorWaits

Contention is not re-entry, at the store level: while one
goroutine sits inside a door, a second goroutine calling the
same door - and then a reader behind the same writer - must wait
and complete, never panic. The holder's function is the
acquiring frame there, not a deeper one; mistaking it froze
nothing but would panic every contended door in production.
================
*/
func TestStoreDoorConcurrentSameDoorWaits(t *testing.T) {
	s, a, _ := batchFixture(t)
	inside := make(chan struct{})
	release := make(chan struct{})
	holderDone := make(chan struct{})
	go func() {
		defer close(holderDone)
		s.UpdateCharacter(a, "contention-holder", func() bool {
			close(inside)
			<-release
			return false
		})
	}()
	<-inside
	contenderDone := make(chan struct{})
	go func() {
		defer close(contenderDone)
		s.UpdateCharacter(a, "contention-waiter", func() bool { return true })
		_ = s.CharacterWriteEpoch(a)
	}()
	select {
	case <-contenderDone:
		t.Fatal("a contended door completed while the holder sat inside it")
	case <-time.After(100 * time.Millisecond):
	}
	close(release)
	select {
	case <-contenderDone:
	case <-time.After(5 * time.Second):
		t.Fatal("a contended door never completed after the holder left")
	}
	<-holderDone
}

/*
================
holdWriteLockForStrangerTest

Holds the raw write lock until released, so the test can ask for
it from another goroutine and watch the ask wait. Its name is the
recorded door for that hold, deliberately unlike any frame of the
waiting goroutine.
================
*/
func holdWriteLockForStrangerTest(m *timedRWMutex, held chan<- struct{}, release <-chan struct{}) {
	m.Lock()
	close(held)
	<-release
	m.Unlock()
}

/*
================
TestTimedRWMutexStrangerWaitsWithoutPanic

Contention is not re-entry: while a stranger holds the write lock,
a read and then a write from another goroutine must wait - no
panic - and acquire once the holder leaves. The stack walk must
not mistake a door-shaped wait for its own door.
================
*/
func TestTimedRWMutexStrangerWaitsWithoutPanic(t *testing.T) {
	strangers := []struct {
		name    string
		acquire func(m *timedRWMutex, acquired chan<- struct{})
	}{
		{"read", func(m *timedRWMutex, acquired chan<- struct{}) {
			m.RLock()
			close(acquired)
			m.RUnlock()
		}},
		{"write", func(m *timedRWMutex, acquired chan<- struct{}) {
			m.Lock()
			close(acquired)
			m.Unlock()
		}},
	}
	for _, stranger := range strangers {
		m := &timedRWMutex{}
		held := make(chan struct{})
		release := make(chan struct{})
		go holdWriteLockForStrangerTest(m, held, release)
		<-held
		acquired := make(chan struct{})
		go stranger.acquire(m, acquired)
		select {
		case <-acquired:
			t.Fatalf("a stranger's %s acquired while a writer held the lock", stranger.name)
		case <-time.After(100 * time.Millisecond):
		}
		close(release)
		select {
		case <-acquired:
		case <-time.After(5 * time.Second):
			t.Fatalf("a stranger's %s never acquired after the writer left", stranger.name)
		}
	}
}
