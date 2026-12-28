/*
===========================================================================

shipwreck_floor_test.go - arrivals and reconnects stay on the ship's deck

A player's report: pets stood under the deck after entering the
Shipwreck. The client had been told the arrival was on the sea bed. This
runs the production rescue over the shipped world authority.

===========================================================================
*/

package temple_test

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// The sea bed lies this far below either start at least.
	seaBedDrop = 500
	// Each map is 16 by 14 sectors.
	shipwreckRegionCount = 2 * 16 * 14
	firstShipwreckWorld  = 77
	lastShipwreckWorld   = 84
)

/*
================
shipDeckSpots

Where each Shipwreck world starts, and points a player walked on deck
that a reconnect can place them on.
================
*/
func shipDeckSpots(t *testing.T) []simulation.Spawn {
	t.Helper()
	spots := []simulation.Spawn{
		{RegionID: 29427, X: 348, Y: -783, Z: 1599},
		{RegionID: 29171, X: 895.2, Y: -846.1, Z: 964.2},
	}
	for id := firstShipwreckWorld; id <= lastShipwreckWorld; id++ {
		_, start, ok := temple.Entry(id)
		if !ok {
			t.Fatalf("world %d has no start", id)
		}
		spots = append(spots, simulation.Spawn{RegionID: start.RegionID, X: start.X, Y: start.Y, Z: start.Z})
	}
	return spots
}

/*
================
TestShipwreckArrivalsStayOnDeck

The control shows the shipped data strands every spot before the
exemption, and drops it to the sea bed.
================
*/
func TestShipwreckArrivalsStayOnDeck(t *testing.T) {
	clientdata.RequireGameDataImport(t, "god")
	v := movement.NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t))
	v.SetClosedObjectRescue(true)
	spots := shipDeckSpots(t)
	for _, spot := range spots {
		if moved, stranded, _ := v.RelocateStrandedSpawn(spot); !stranded || math.Abs(moved.Y-spot.Y) < seaBedDrop {
			t.Fatalf("control: %+v moved to %+v (stranded %v), want the sea bed", spot, moved, stranded)
		}
	}
	v.ExemptStrandedRescue(temple.ShipwreckRegions())
	for _, spot := range spots {
		if got, stranded, found := v.RelocateStrandedSpawn(spot); stranded || found || got != spot {
			t.Errorf("%+v moved to %+v (stranded %v), want it left on deck", spot, got, stranded)
		}
	}
}

/*
================
TestShipwreckRegionsCoverBothMapsOnly

Every world's start is inside, each region is named once, and the other
two temple areas keep the rescue.
================
*/
func TestShipwreckRegionsCoverBothMapsOnly(t *testing.T) {
	listed := map[uint16]bool{}
	for _, region := range temple.ShipwreckRegions() {
		if listed[region] {
			t.Errorf("region %d is listed twice", region)
		}
		listed[region] = true
	}
	if len(listed) != shipwreckRegionCount {
		t.Errorf("%d regions, want %d", len(listed), shipwreckRegionCount)
	}
	for id := 1; id <= lastShipwreckWorld; id++ {
		_, start, ok := temple.Entry(id)
		if ok && listed[start.RegionID] != (id >= firstShipwreckWorld) {
			t.Errorf("world %d starts in region %d: listed %v", id, start.RegionID, listed[start.RegionID])
		}
	}
}
