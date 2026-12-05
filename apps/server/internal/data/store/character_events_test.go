/*
===========================================================================

character_events_test.go - the store's character lifecycle sink

Creation and deletion are store commits, so the installed sink hears
about every one of them by construction (#5750): a record installed,
then - once its deletion reservation matures and the reap archives
it - a record deleted. Runtime actors are not characters and never
report.

===========================================================================
*/
package store

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestCharacterEventSinkReportsCreationAndDeletion
================
*/
func TestCharacterEventSinkReportsCreationAndDeletion(t *testing.T) {
	t.Parallel()
	clock := newTestClock()
	s := openTest(t, t.TempDir(), clock)
	var events []CharacterEvent
	s.SetCharacterEventSink(func(event CharacterEvent) { events = append(events, event) })

	doomed := &enterworld.Character{Name: "doomed"}
	keeper := &enterworld.Character{Name: "keeper"}
	for _, c := range []*enterworld.Character{doomed, keeper} {
		if err := s.CreateCharacter(testDivision, "test-account", c); err != nil {
			t.Fatal(err)
		}
	}
	if len(events) != 2 {
		t.Fatalf("events after two creations = %+v, want 2 created facts", events)
	}
	for _, event := range events {
		if event.Kind != CharacterEventCreated || event.Division != testDivision ||
			event.Account != "test-account" || event.Level != 1 {
			t.Fatalf("creation event %+v", event)
		}
	}

	// A matured reservation reaps into exactly one deleted fact; the
	// keeper is untouched and unreported again.
	s.MutateCharacter(doomed, "delete-reserve doomed", func() {
		doomed.DeletePending = true
		doomed.DeleteReservedAt = clock.Now().Add(-8 * 24 * time.Hour).UTC().Format("2006-01-02T15:04:05.000Z")
	})
	if reaped := s.ReapMaturedDeletions(); len(reaped) != 1 {
		t.Fatalf("reaped %d, want 1", len(reaped))
	}
	if len(events) != 3 {
		t.Fatalf("events after the reap = %+v, want one deleted fact more", events)
	}
	deleted := events[2]
	if deleted.Kind != CharacterEventDeleted || deleted.Name != "doomed" || deleted.Account != "test-account" {
		t.Fatalf("deletion event %+v", deleted)
	}

	// Runtime actors never report, even through the note itself.
	actor := &enterworld.Character{Name: "runtimeactor", RuntimeOnly: true}
	s.mu.Lock()
	s.noteCharacterEventLocked(CharacterEventCreated, testDivision, actor)
	s.mu.Unlock()
	if len(events) != 3 {
		t.Fatalf("a runtime actor reported: %+v", events)
	}
}
