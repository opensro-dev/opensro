/*
===========================================================================

npcstyria_box_test.go - the Styria Clash treasure boxes stand in world 107

===========================================================================
*/
package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/styria"
)

/*
================
TestStyriaArenaBoxes

Off, no boxes stand. On, one box per authored spot stands in the
arena world under its own identity band, at the box kind's resolved
row (whatever identity the tables give it), and StyriaBoxIndex reads
the band back. With no box resolved, none stands.
================
*/
func TestStyriaArenaBoxes(t *testing.T) {
	const stagedBox = 51798
	box := testArenaRef(stagedBox, styria.BoxCodename)
	kinds := testArenaKinds(t, box)

	t.Setenv(styria.Env, "off")
	if boxes := StyriaArenaBoxes(kinds); boxes != nil {
		t.Fatalf("boxes while off: %+v", boxes)
	}

	t.Setenv(styria.Env, "on")
	if boxes := StyriaArenaBoxes(ArenaKinds{}); boxes != nil {
		t.Fatalf("boxes with no box kind resolved: %+v", boxes)
	}
	boxes := StyriaArenaBoxes(kinds)
	if len(boxes) != len(styria.BoxSpots) {
		t.Fatalf("boxes = %d, want one per spot (%d)", len(boxes), len(styria.BoxSpots))
	}
	for index, stood := range boxes {
		if stood.World != instance.DefinitionID(styria.WorldID) {
			t.Fatalf("box %d stands in world %d", index, stood.World)
		}
		if stood.Npc.RefObjID != stagedBox || stood.Npc.Codename != styria.BoxCodename {
			t.Fatalf("box %d identity: %+v", index, stood.Npc)
		}
		if got := StyriaBoxIndex(stood.Npc.ObjectID); got != index {
			t.Fatalf("box %d identity reads back as %d", index, got)
		}
		spot := styria.BoxSpots[index]
		if stood.Npc.Spawn.RegionID != spot.RegionID || stood.Npc.Spawn.X != spot.X || stood.Npc.Spawn.Z != spot.Z {
			t.Fatalf("box %d stands at %+v, want spot %+v", index, stood.Npc.Spawn, spot)
		}
	}
	if StyriaBoxIndex(242000+uint32(len(styria.BoxSpots))) != -1 || StyriaBoxIndex(240100) != -1 {
		t.Fatal("a foreign identity read as a Styria box")
	}
}
