/*
===========================================================================

petexpansionworld_test.go - which worlds admit the attack-pet expansion

The expansion runs in the open world and the Forgotten World's temple band
worlds; every other instance keeps refusing it.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
TestPetExpansionWorld
================
*/
func TestPetExpansionWorld(t *testing.T) {
	if err := instance.RegisterPortOnly(instance.TempleDefinitions()); err != nil {
		t.Fatal(err)
	}
	worlds := temple.Worlds()
	if len(worlds) == 0 {
		t.Fatal("no temple worlds")
	}
	other := uint32(instance.Pack(instance.DefinitionID(0x7FFE), 1))
	for _, tc := range []struct {
		name   string
		packed *uint32
		want   bool
	}{
		{"open world", nil, true},
		{"temple band layer", packedFor(worlds[0], 3), true},
		{"last temple band layer", packedFor(worlds[len(worlds)-1], 1), true},
		{"unknown instance", &other, false},
	} {
		c := &enterworld.Character{}
		if tc.packed != nil {
			c.World = &domain.CharacterWorld{PackedInstance: tc.packed}
		}
		if got := petExpansionWorld(c); got != tc.want {
			t.Errorf("%s: petExpansionWorld = %v, want %v", tc.name, got, tc.want)
		}
	}
}

/*
================
packedFor
================
*/
func packedFor(world temple.World, layer uint16) *uint32 {
	packed := uint32(instance.Pack(instance.DefinitionID(world.ID), layer))
	return &packed
}
