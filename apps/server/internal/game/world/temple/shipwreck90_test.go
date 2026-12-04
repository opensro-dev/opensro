/*
===========================================================================

shipwreck90_test.go - SRO_SHIPWRECK_FROM_90 lowers one band and no other.

===========================================================================
*/
package temple

import "testing"

/*
================
TestShipwreckFrom90LowersOnlyTheLowerShipwreck

Off, every band is the authored one. On, only the four 91-100 Shipwreck
worlds and their Holes start at 90; their top, every other band and the
101-110 Shipwreck stay authored.
================
*/
func TestShipwreckFrom90LowersOnlyTheLowerShipwreck(t *testing.T) {
	for _, setting := range []string{"off", "on"} {
		t.Run(setting, func(t *testing.T) {
			t.Setenv(EnvShipwreckFrom90, setting)
			for _, world := range Worlds() {
				want := world.MinLevel
				lowered := setting == "on" && world.ID >= shipwreckLowerBandFirstWorld && world.ID <= shipwreckLowerBandLastWorld
				if lowered {
					want = shipwreckEarlyMinimum
				}
				minimum, maximum, ok := Band(world.ID)
				if !ok || minimum != want || maximum != world.MaxLevel {
					t.Fatalf("%s band %d-%d, want %d-%d", world.CodeName, minimum, maximum, want, world.MaxLevel)
				}
				if hole := HoleMinimum(world.ID, float64(world.MinLevel)); hole != float64(want) {
					t.Fatalf("%s Hole minimum %v, want %d", world.CodeName, hole, want)
				}
			}
		})
	}
}
