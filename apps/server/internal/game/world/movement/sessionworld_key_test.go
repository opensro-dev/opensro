/*
===========================================================================

sessionworld_key_test.go - the bound session's world key

WorldBound builds the world-store key once and every snapshot read
(WorldSnapshot, WorldSnapshotInto, WorldView) uses it, so the key must be
simulation.WorldKey of the bind's division and name.

===========================================================================
*/
package movement

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

type worldKeySink struct {
	snapshot any
}

func (s *worldKeySink) SetWorldSnapshot(_ string, snapshot any) {
	s.snapshot = snapshot
}

/*
================
TestWorldBoundKeepsTheBindKey

The session world WorldBound installs carries the key
simulation.WorldKey names for the bound division and character.
================
*/
func TestWorldBoundKeepsTheBindKey(t *testing.T) {
	const division = "session-key-division"
	character := &enterworld.Character{Name: "KeyHolder"}
	rt := &Runtime{}
	sink := &worldKeySink{}
	rt.WorldBound(sink, division, character)
	world, ok := sink.snapshot.(*sessionWorld)
	if !ok {
		t.Fatalf("WorldBound installed %T, want *sessionWorld", sink.snapshot)
	}
	want := simulation.WorldKey(division, character.Name)
	if world.worldKey != want {
		t.Fatalf("worldKey = %q, want %q", world.worldKey, want)
	}
}
