/*
===========================================================================

open_ground_test.go - closed hilltops against the country around them

===========================================================================
*/
package movement

import (
	"testing"

	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
)

/*
================
TestOpenGroundRefusesClosedHilltops

Chests of the live Treasure Rush of 2 January 2027 in Hotan's country:
the two on closed hilltops, which nobody could open, and two others of
the same wave that a walk reaches, one of them high on a slope. Lord
Yarkan's own ground is the smallest a field unique nests on.
================
*/
func TestOpenGroundRefusesClosedHilltops(t *testing.T) {
	clientdata.RequireGameData(t)
	root, err := clientdata.ClientPublicRoot()
	if err != nil {
		t.Fatal(err)
	}
	v := NewWaterValidator(root)
	for _, chest := range []struct {
		name string
		at   simulation.Spawn
		open bool
	}{
		{"hilltop of 891 tiles", simulation.Spawn{RegionID: 0x649E, X: 1420.7, Y: 310.5, Z: 432.6}, false},
		{"hilltop of 91 tiles", simulation.Spawn{RegionID: 0x649E, X: 1454.1, Y: 183.8, Z: 889.6}, false},
		{"slope", simulation.Spawn{RegionID: 0x65A0, X: 346.3, Y: 159.9, Z: 694.9}, true},
		{"Lord Yarkan's ground", simulation.Spawn{RegionID: 0x697E, X: 1686, Z: 541}, true},
		{"same region, below", simulation.Spawn{RegionID: 0x649E, X: 1018.6, Y: 43.2, Z: 1120.7}, true},
	} {
		if open := v.OpenGround(chest.at); open != chest.open {
			t.Errorf("%s: open %v, want %v", chest.name, open, chest.open)
		}
	}
}
