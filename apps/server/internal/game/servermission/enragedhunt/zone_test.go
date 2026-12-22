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

// A radius whose block is a whole guide tile over the 200 m leash, and the
// tightest one a shard may choose, which the shipped files do.
const (
	zoneTestLeash  = 200
	zoneTestRadius = 750
	zoneTestTight  = zoneTestLeash + minBlockReachMetres
)

/*
================
TestZoneCentreTellsOnlyTheBlock

Over one guide tile, at the widest block and at the tightest: the
tile yields one centre per block and no more, so the centre says nothing
about the point in it; every centre lies in the tile; and the circle
holds every spot the leash allows around every point.
================
*/
func TestZoneCentreTellsOnlyTheBlock(t *testing.T) {
	const west, south, step = 126 * regionUnits, 86 * regionUnits, 97
	for _, c := range []struct{ radius, blocks int }{{zoneTestRadius, 1}, {zoneTestTight, 36}} {
		params := Params{Leash: LeashParams{RadiusMetres: zoneTestLeash}, MapZone: &MapZoneParams{RadiusMetres: c.radius}}
		centres := map[Placement]bool{}
		for i := range (tileUnits / step) * (tileUnits / step) {
			px, pz := west+i%(tileUnits/step)*step, south+i/(tileUnits/step)*step
			centre := zoneCentre(params, Placement{RegionID: uint16(pz/regionUnits*regionAxis + px/regionUnits),
				X: float64(px % regionUnits), Z: float64(pz % regionUnits)})
			cx := float64(int(centre.RegionID)%regionAxis*regionUnits) + centre.X
			cz := float64(int(centre.RegionID)/regionAxis*regionUnits) + centre.Z
			if cx < west || cx > west+tileUnits || cz < south || cz > south+tileUnits {
				t.Fatalf("radius %d: the centre (%.0f, %.0f) left the tile", c.radius, cx, cz)
			}
			if d := math.Hypot(cx-float64(px), cz-float64(pz)); d > float64((c.radius-zoneTestLeash)*worldUnitsPerMetre) {
				t.Fatalf("radius %d: the point lies %.0f units from its centre; the leash leaves the circle", c.radius, d)
			}
			centres[*centre] = true
		}
		if len(centres) != c.blocks {
			t.Fatalf("radius %d: %d centres over the tile, want %d", c.radius, len(centres), c.blocks)
		}
	}
	if zoneCentre(Params{}, Placement{RegionID: south/regionUnits*regionAxis + west/regionUnits}) != nil {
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
	params := Params{Leash: LeashParams{RadiusMetres: zoneTestLeash}, MapZone: &MapZoneParams{RadiusMetres: zoneTestRadius}}
	for _, region := range []uint16{0, regionAxis - 1, (regionRows - 1) * regionAxis, regionRows*regionAxis - 1} {
		if centre := zoneCentre(params, Placement{RegionID: region}); int(centre.RegionID) >= regionRows*regionAxis {
			t.Fatalf("region %#x: centre %+v is not outdoors", region, centre)
		}
	}
}

/*
================
TestMapZoneMustHoldTheLeash

A zone that leaves too little over the leash would give its unique's
point away, or miss it: refused. The tightest one passes.
================
*/
func TestMapZoneMustHoldTheLeash(t *testing.T) {
	for _, radius := range []int{zoneTestLeash, zoneTestTight - 1, maxMapZoneMetres + 1} {
		params := huntParams()
		params.MapZone = &MapZoneParams{RadiusMetres: radius}
		if err := params.validate(); err == nil || !strings.Contains(err.Error(), "mapZone.radiusMetres") {
			t.Fatalf("radius %d: err = %v", radius, err)
		}
	}
	params := huntParams()
	for _, radius := range []int{zoneTestTight, zoneTestRadius} {
		params.MapZone = &MapZoneParams{RadiusMetres: radius}
		if err := params.validate(); err != nil {
			t.Fatal(err)
		}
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
TestZonesNameTheirHuntingGround

A hunt over the fields' hunting grounds searches those fields, keeps
the ground each unique was drawn in on its placement and names it on
its zone; a hunt over the spawn points names none (the client draws its
circle).
================
*/
func TestZonesNameTheirHuntingGround(t *testing.T) {
	params := huntParams()
	params.MapZone = &MapZoneParams{RadiusMetres: 300}
	params.HuntingGrounds = &HuntingGroundsParams{Fields: []string{testField}}
	h := newHarnessOf(t, 1, params)
	instance := h.startHunt(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+2*tickMs)
	if len(h.world.fields) != 1 || h.world.fields[0] != testField {
		t.Fatalf("the search ran over the fields %v", h.world.fields)
	}
	uniques := h.uniques(divisionA, instance)
	zones := h.eventView(divisionA, instance, t0+2*tickMs).Zones
	if len(zones) != 2 || uniques[0].At.Ground != testGround {
		t.Fatalf("zones = %+v, uniques = %+v", zones, uniques)
	}
	for i, zone := range zones {
		if zone.Guide != testGround || zone.Tone != badgeTones[uniques[i].Build] || zone.Marker != servermission.MarkerUnique {
			t.Fatalf("zone %d = %+v, want the ground %s, its build's colour and the unique marker", i, zone, testGround)
		}
	}

	raw, err := json.Marshal(params)
	if err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(eventState{Uniques: uniques})
	if err != nil {
		t.Fatal(err)
	}
	def := servermission.EventDef{Params: raw}
	circles := Handler{MapZones: true, MapCircles: true}.Display(def, data).Zones
	grounds := Handler{MapZones: true}.Display(def, data).Zones
	if len(circles) != len(zones) || len(grounds) != len(zones) {
		t.Fatalf("circle count %d, ground count %d, want %d", len(circles), len(grounds), len(zones))
	}
	for i, expected := range grounds {
		expected.Guide = ""
		if circles[i] != expected {
			t.Fatalf("circle %d changed more than the ground hint: %+v, want %+v", i, circles[i], expected)
		}
	}
	if len((Handler{MapCircles: true}).Display(def, data).Zones) != 0 {
		t.Fatal("circle preference bypassed disabled map zones")
	}

	points := huntParams()
	points.MapZone = &MapZoneParams{RadiusMetres: 300}
	plain := newHarnessOf(t, 1, points)
	other := plain.startHunt(divisionA, t0)
	plain.run(divisionA, t0+tickMs, t0+2*tickMs)
	for _, zone := range plain.eventView(divisionA, other, t0+2*tickMs).Zones {
		if zone.Guide != "" {
			t.Fatalf("a spawn-point hunt named a ground: %+v", zone)
		}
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
