/*
===========================================================================

zone_test.go - the Enraged uniques' map zones

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"
	"math"
	"strings"
	"testing"

	"opensro.online/server/internal/game/servermission"
)

/*
================
zoneTestRadius

The shipped radius: a block's reach plus the 200 m leash, rounded up.
================
*/
const zoneTestRadius = 750

/*
================
TestZoneCentreTellsOnlyTheBlock

Every point of a map block gets the block's middle, so the centre says
nothing about the point; the next block gets another; and the circle
holds every spot the leash allows, from the block's farthest corner.
================
*/
func TestZoneCentreTellsOnlyTheBlock(t *testing.T) {
	const westRegion, southRegion, leash = 126, 86, 200
	params := Params{Leash: LeashParams{RadiusMetres: leash}, MapZone: &MapZoneParams{RadiusMetres: zoneTestRadius}}
	want := Placement{RegionID: (southRegion+2)*regionAxis + westRegion + 2}
	reach := 0.0
	for i := range blockRegions * blockRegions {
		x, z := westRegion+i%blockRegions, southRegion+i/blockRegions
		for _, offset := range [][2]float64{{0, 0}, {regionUnits, 0}, {0, regionUnits}, {regionUnits, regionUnits}, {733, 1201}} {
			at := Placement{RegionID: uint16(z*regionAxis + x), X: offset[0], Z: offset[1]}
			centre := zoneCentre(params, at)
			if centre == nil || *centre != want {
				t.Fatalf("point %+v: centre %+v, want the block's middle %+v", at, centre, want)
			}
			dx := float64(x-westRegion-blockRegions/2)*regionUnits + offset[0]
			dz := float64(z-southRegion-blockRegions/2)*regionUnits + offset[1]
			reach = max(reach, math.Hypot(dx, dz))
		}
	}
	if limit := float64((zoneTestRadius - leash) * worldUnitsPerMetre); reach > limit {
		t.Fatalf("a block's corner lies %.0f units from its middle, over the %.0f the circle allows", reach, limit)
	}
	if next := zoneCentre(params, Placement{RegionID: southRegion*regionAxis + westRegion + blockRegions}); *next == want {
		t.Fatal("the next block shares this block's middle")
	}
	if zoneCentre(Params{}, Placement{RegionID: want.RegionID}) != nil {
		t.Fatal("an event without a map zone drew a centre")
	}
}

/*
================
TestZoneCentreStaysOutdoors

The client refuses a zone outside the outdoor regions, so the blocks at
the world's edges keep their middle on the map.
================
*/
func TestZoneCentreStaysOutdoors(t *testing.T) {
	params := Params{MapZone: &MapZoneParams{RadiusMetres: zoneTestRadius}}
	for _, region := range []uint16{0, regionAxis - 1, (regionRows - 1) * regionAxis, regionRows*regionAxis - 1} {
		if centre := zoneCentre(params, Placement{RegionID: region}); int(centre.RegionID) >= regionRows*regionAxis {
			t.Fatalf("region %#x: centre %+v is not outdoors", region, centre)
		}
	}
}

/*
================
TestMapZoneMustHoldTheLeash

A zone narrower than the block and the leash together could miss its
unique: refused.
================
*/
func TestMapZoneMustHoldTheLeash(t *testing.T) {
	for _, radius := range []int{200, 200 + blockReachMetres - 1, maxMapZoneMetres + 1} {
		params := huntParams()
		params.MapZone = &MapZoneParams{RadiusMetres: radius}
		if err := params.validate(); err == nil || !strings.Contains(err.Error(), "mapZone.radiusMetres") {
			t.Fatalf("radius %d: err = %v", radius, err)
		}
	}
	params := huntParams()
	params.MapZone = &MapZoneParams{RadiusMetres: zoneTestRadius}
	if err := params.validate(); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestZonesFollowTheLivingUniques

On the division's sync: one circle of the zone's radius per living
unique, centred on its map block; none once it is killed, and
none at all for a hunt without a map zone.
================
*/
func TestZonesFollowTheLivingUniques(t *testing.T) {
	params := huntParams()
	params.MapZone = &MapZoneParams{RadiusMetres: zoneTestRadius}
	h := newHarnessOf(t, 1, params)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	zones := h.eventView(divisionA, instance, t0+2*tickMs).Zones
	uniques := h.uniques(divisionA, instance)
	if len(zones) != 2 {
		t.Fatalf("first wave zones = %+v, want 2", zones)
	}
	for i, zone := range zones {
		u := uniques[i]
		if zone.Radius != zoneTestRadius*worldUnitsPerMetre || u.ZoneAt == nil || zone.RegionID != int64(u.ZoneAt.RegionID) ||
			zone.X != int64(math.Round(u.ZoneAt.X)) || zone.Z != int64(math.Round(u.ZoneAt.Z)) {
			t.Fatalf("zone %d = %+v for unique %+v", i, zone, u)
		}
	}
	h.world.kill(divisionA, Key(instance, 0), t0+3*tickMs)
	h.run(divisionA, t0+3*tickMs, t0+4*tickMs)
	if zones := h.eventView(divisionA, instance, t0+4*tickMs).Zones; len(zones) != 1 {
		t.Fatalf("zones after a kill = %+v, want 1", zones)
	}

	plain := newHarness(t, 1)
	other := plain.startHunt(divisionA, t0)
	plain.run(divisionA, t0+tickMs, t0+2*tickMs)
	if zones := plain.eventView(divisionA, other, t0+2*tickMs).Zones; len(zones) != 0 {
		t.Fatalf("a hunt without a map zone shows %+v", zones)
	}
}

/*
================
TestZonesNeedTheShardSwitch

With SRO_ENRAGED_MAP_ZONES off, the default, the view carries no zone
even for a hunt that draws them; the region's name still shows.
================
*/
func TestZonesNeedTheShardSwitch(t *testing.T) {
	params := huntParams()
	params.MapZone = &MapZoneParams{RadiusMetres: zoneTestRadius}
	h := newHarnessOf(t, 1, params)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	uniques := h.uniques(divisionA, instance)
	data, err := json.Marshal(eventState{Uniques: uniques})
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(params)
	if err != nil {
		t.Fatal(err)
	}
	def := servermission.EventDef{Params: raw}
	on, off := Handler{MapZones: true}.Display(def, data), Handler{}.Display(def, data)
	if len(on.Zones) == 0 || len(off.Zones) != 0 {
		t.Fatalf("zones on %+v, off %+v: want some, then none", on.Zones, off.Zones)
	}
	if len(off.Details) != len(on.Details) || off.Details[len(off.Details)-1].Value != on.Details[len(on.Details)-1].Value {
		t.Fatalf("the rows changed with the switch: on %+v, off %+v", on.Details, off.Details)
	}
}
