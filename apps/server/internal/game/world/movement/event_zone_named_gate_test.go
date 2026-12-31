/*
===========================================================================

event_zone_named_gate_test.go - doorways named by their own mesh cells

The Wreck and Flame room meshes name each doorway cell after the gate's
zone codename plus the gate's yaw ("..._r30"); the v1.188 server strips
that suffix and registers the cell under the codename (finding
forgotten-world-named-gate-doorways-v1188.md). These tests pin the
suffix rule, a synthetic unbound named doorway, and the id-only binding of
a generic "event" placement; the last reads the shipped Wreck island mesh.

===========================================================================
*/
package movement

import (
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestNamedEventZoneStripsTheYawSuffix

A "_r<digits>" tail (the digits may be empty) becomes the upper-case
codename before it; a generic name, a walk-in name, a tail not preceded by
"_r" and a name with nothing before the "_" carry no zone.
================
*/
func TestNamedEventZoneStripsTheYawSuffix(t *testing.T) {
	for _, probe := range []struct {
		name string
		zone string
		ok   bool
	}{
		{"pos_structure_god_big_gate_wreck_1f_blue_1_r30", "POS_STRUCTURE_GOD_BIG_GATE_WRECK_1F_BLUE_1", true},
		{"pos_structure_god_big_gate_wreck_1f_purple_1_r340", "POS_STRUCTURE_GOD_BIG_GATE_WRECK_1F_PURPLE_1", true},
		{"pos_structure_god_big_gate_wreck_1f_blue_5_r0", "POS_STRUCTURE_GOD_BIG_GATE_WRECK_1F_BLUE_5", true},
		{"x_r", "X", true},
		{"event", "", false},
		{"EVENT", "", false},
		{"GATE_DUNGEON_DH_IN", "", false},
		{"x_q30", "", false},
		{"_r", "", false},
		{"_r30", "", false},
		{"r30", "", false},
	} {
		zone, ok := simulation.NamedEventZone(probe.name)
		if zone != probe.zone || ok != probe.ok {
			t.Fatalf("simulation.NamedEventZone(%q) = %q, %v, want %q, %v", probe.name, zone, ok, probe.zone, probe.ok)
		}
	}
}

/*
================
TestNamedGateZoneStopsAnUnboundDoorway

A doorway whose own name carries the zone ("test_named_gate_r90") needs no
objectstring row: a rule that blocks TEST_NAMED_GATE stops the chord at the
doorway (crossing the outline strip, then the internal boundary between an
event cell and a plain one), a rule that opens it lets the chord through,
and a rule that only decides another zone leaves the passable boundary as
the ordinary no-wall it was.
================
*/
func TestNamedGateZoneStopsAnUnboundDoorway(t *testing.T) {
	v := syntheticGateRoot(t, false, gatePayload("test_named_gate_r90"), 0, 0)

	asked := ""
	blockNamed := func(zone string, _ bool) (bool, bool) {
		if asked == "" {
			asked = zone
		}
		return zone == "TEST_NAMED_GATE", true
	}
	if report := gateClip(t, v, 285, 315, testGateRule(blockNamed)); report.Outcome != ClipBlocked {
		t.Fatalf("a closed named gate: outcome %s, want blocked", report.Outcome)
	}
	if asked != "TEST_NAMED_GATE" {
		t.Fatalf("the rule was asked about %q, want TEST_NAMED_GATE", asked)
	}

	open := func(string, bool) (bool, bool) { return false, true }
	if report := gateClip(t, v, 285, 315, testGateRule(open)); report.Outcome != ClipArrived {
		t.Fatalf("an open named gate: outcome %s, want arrived", report.Outcome)
	}

	// The same zone on one cell of a split strip, so the chord crosses the
	// internal boundary the visit filter gates rather than the outline.
	inner := syntheticGateRoot(t, false, splitGatePayload("test_named_gate_r90"), 0, 0)
	if report := gateClip(t, inner, 298, 302, testGateRule(blockNamed)); report.Outcome != ClipBlocked {
		t.Fatalf("entering a closed named gate's cell: outcome %s, want blocked", report.Outcome)
	}
	// A rule that only decides another zone never admits the boundary, and
	// the passable edge stays passable.
	another := simulation.GateRule{
		Knows:  func(zone string) bool { return zone == "ANOTHER_GATE" },
		Blocks: func(_ simulation.GateMover, zone string, _ bool) (bool, bool) { return zone == "ANOTHER_GATE", true },
	}
	if report := gateClip(t, inner, 298, 302, another); report.Outcome != ClipArrived {
		t.Fatalf("a gate rule for another zone: outcome %s, want arrived", report.Outcome)
	}
}

/*
================
TestStructureZoneBindsByObjectIDAlone

Native binds a generic "event" by the placement's object id, never by its
authored position (v1.188 event registration): a row one region away still binds.
The position fallback stays for a row whose id the bundle does not carry,
and an exact id wins over a nearer row with another id.
================
*/
func TestStructureZoneBindsByObjectIDAlone(t *testing.T) {
	const region uint16 = 0x6b4f
	placement := objectNavPlacement{regionID: region, localUID: 7, x: 300, z: 300}
	idRow := structureZoneBinding{
		name:     "ID_ONLY_GATE",
		objectID: uint32(region)<<16 | 7,
		regionID: region,
		x:        300 + simulation.NativeRegionSize,
		z:        300,
	}
	zones := &structureZones{zones: []structureZoneBinding{idRow}}
	if zone := zones.zoneForPlacement(placement, region); zone != idRow.name {
		t.Fatalf("a row one region from its placement bound %q, want %q", zone, idRow.name)
	}

	positionRow := structureZoneBinding{name: "POSITION_GATE", objectID: 1, regionID: region, x: 300.01, z: 300}
	zones = &structureZones{zones: []structureZoneBinding{positionRow}}
	if zone := zones.zoneForPlacement(placement, region); zone != positionRow.name {
		t.Fatalf("a nearby row with another id bound %q, want %q (position fallback)", zone, positionRow.name)
	}

	nearRow := structureZoneBinding{name: "NEAR_GATE", objectID: 2, regionID: region, x: 300, z: 300}
	zones = &structureZones{zones: []structureZoneBinding{nearRow, idRow}}
	if zone := zones.zoneForPlacement(placement, region); zone != idRow.name {
		t.Fatalf("a nearer row with another id beat the exact id: bound %q, want %q", zone, idRow.name)
	}
}

/*
================
TestShippedWreckGateNamesItsDoorwayZone

The shipped Wreck island mesh (wreck_bisl_box.bms, asset 2396) names its
big gate cells with the zone codename plus the gate's yaw, so a shut wreck
gate names POS_STRUCTURE_GOD_BIG_GATE_WRECK_1F_BLUE_1 without any
objectstring row. A projection without the Forgotten World data skips.
================
*/
func TestShippedWreckGateNamesItsDoorwayZone(t *testing.T) {
	v := realAuthorityValidator(t)
	const region uint16 = 0x70e3
	const islandAsset = 2396
	const blueGate = "POS_STRUCTURE_GOD_BIG_GATE_WRECK_1F_BLUE_1"
	if v.surfaceForRegion(region) == nil {
		t.Skipf("region %#x is not in this projection", region)
	}
	placed := false
	for _, object := range outdoorObjects(t, v, region) {
		if object.placement.assetID != islandAsset {
			continue
		}
		placed = true
		for _, mesh := range object.meshes {
			for index := range mesh.eventNames {
				if zone := meshEventZone(mesh, int8(index), ""); zone == blueGate {
					return
				}
			}
		}
	}
	if !placed {
		t.Skipf("the Wreck island mesh (asset %d) is not placed in region %#x in this projection", islandAsset, region)
	}
	t.Fatalf("the Wreck island mesh names no %s doorway zone", blueGate)
}
