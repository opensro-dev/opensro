/*
===========================================================================

zone_test.go - the Enraged uniques' map zones

===========================================================================
*/
package enragedhunt

import (
	"math"
	"strings"
	"testing"

	"opensro.online/server/internal/game/servermission"
)

/*
================
TestZoneCentreHoldsTheLeashedUnique

For every drawn distance and bearing, the centre lies within the zone's
radius less the leash's from the point, carried into the region it
falls in, so the circle holds any spot the leash allows.
================
*/
func TestZoneCentreHoldsTheLeashedUnique(t *testing.T) {
	params := Params{Leash: LeashParams{RadiusMetres: 200}, MapZone: &MapZoneParams{RadiusMetres: 300}}
	reach := float64((300 - 200) * worldUnitsPerMetre)
	at := Placement{RegionID: 0x5980, X: 30, Z: 1900}
	global := func(p Placement) (float64, float64) {
		return float64(p.RegionID%regionAxis)*regionUnits + p.X, float64(p.RegionID/regionAxis)*regionUnits + p.Z
	}
	px, pz := global(at)
	crossed := false
	for _, draw := range [][2]int{{0, 0}, {1000, 0}, {1000, 90}, {1000, 180}, {1000, 270}, {500, 135}, {1000, 359}} {
		draws := []int{draw[0], draw[1]}
		h := Handler{Random: func(n int) int { v := draws[0]; draws = draws[1:]; return v % n }}
		centre := h.zoneCentre(params, at)
		if centre == nil || centre.X < 0 || centre.X >= regionUnits || centre.Z < 0 || centre.Z >= regionUnits {
			t.Fatalf("draw %v: centre %+v is not inside a region", draw, centre)
		}
		cx, cz := global(*centre)
		if d := math.Hypot(cx-px, cz-pz); d > reach+0.001 || math.Abs(d-float64(draw[0])) > 0.001 {
			t.Fatalf("draw %v: centre %.1f units from the point, want %d (at most %.0f)", draw, d, draw[0], reach)
		}
		crossed = crossed || centre.RegionID != at.RegionID
	}
	if !crossed {
		t.Fatal("no draw carried the centre into the next region")
	}
	if (Handler{Random: func(int) int { return 0 }}).zoneCentre(Params{}, at) != nil {
		t.Fatal("an event without a map zone drew a centre")
	}
}

/*
================
TestMapZoneMustHoldTheLeash

A zone no wider than the leash could miss its unique: refused.
================
*/
func TestMapZoneMustHoldTheLeash(t *testing.T) {
	for _, radius := range []int{200, 100, maxMapZoneMetres + 1} {
		params := huntParams()
		params.MapZone = &MapZoneParams{RadiusMetres: radius}
		if err := params.validate(); err == nil || !strings.Contains(err.Error(), "mapZone.radiusMetres") {
			t.Fatalf("radius %d: err = %v", radius, err)
		}
	}
	params := huntParams()
	params.MapZone = &MapZoneParams{RadiusMetres: 300}
	if err := params.validate(); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestZonesFollowTheLivingUniques

On the division's sync: one circle of the zone's radius per living
unique, centred within reach of its point; none once it is killed, and
none at all for a hunt without a map zone.
================
*/
func TestZonesFollowTheLivingUniques(t *testing.T) {
	params := huntParams()
	params.MapZone = &MapZoneParams{RadiusMetres: 300}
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
		if zone.Radius != 3000 || u.ZoneAt == nil || zone.RegionID != int64(u.ZoneAt.RegionID) ||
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
