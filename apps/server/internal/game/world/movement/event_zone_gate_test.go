/*
===========================================================================

event_zone_gate_test.go - the event-zone doorway rule on founding meshes

Synthetic meshes prove the crossing detection and the stop geometry, bound
and unbound; the last test walks the shipped Jangan gate (region 17479,
big_mun_ja_01_01.bms) against structure-zones.json.

===========================================================================
*/
package movement

import (
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"math"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

// gateTestRegion is the synthetic region the gate root places its objects
// in (0x6B4F, the seed region).
const gateTestRegion uint16 = 0x6b4f

// gateTestZone is the objectstring zone the synthetic gate placement binds
// to.
const gateTestZone = "TEST_GATE"

/*
================
encodeGateNavPayload

A navFlags 6 payload: vertices, cells with the extra event byte (0xxxxx)
and event names, then the same edge groups and grid tail the other
synthetic payloads carry.
================
*/
func encodeGateNavPayload(vertices [][3]float32, cells [][3]uint16, cellBytes []byte, names []string, outline, internal []testNavEdge) []byte {
	raw := make([]byte, 0, 256)
	u32 := func(v uint32) {
		raw = binary.LittleEndian.AppendUint32(raw, v)
	}
	u16 := func(v uint16) {
		raw = binary.LittleEndian.AppendUint16(raw, v)
	}
	f32 := func(v float32) {
		raw = binary.LittleEndian.AppendUint32(raw, math.Float32bits(v))
	}

	u32(uint32(len(vertices)))
	for _, vertex := range vertices {
		f32(vertex[0])
		f32(vertex[1])
		f32(vertex[2])
		raw = append(raw, 0)
	}
	u32(uint32(len(cells)))
	for i, cell := range cells {
		u16(cell[0])
		u16(cell[1])
		u16(cell[2])
		u16(0)
		raw = append(raw, cellBytes[i])
	}
	for _, group := range [][]testNavEdge{outline, internal} {
		u32(uint32(len(group)))
		for _, edge := range group {
			u16(edge.vA)
			u16(edge.vB)
			u16(edge.src)
			u16(edge.dst)
			raw = append(raw, edge.flags)
		}
	}
	u32(uint32(len(names)))
	for _, name := range names {
		u32(uint32(len(name)))
		raw = append(raw, name...)
	}
	f32(-20)
	f32(-20)
	u32(1)
	u32(1)
	u32(1)
	u32(0)
	return raw
}

/*
================
gatePayload

A 20 x 10 doorway strip: two cells, both event cells (index 0, both
direction bits), one naming name. Every outline edge is the reflect-class
0x80 a gate mesh authors; the one internal edge is passable (0x4).
================
*/
func gatePayload(name string) []byte {
	vertices := [][3]float32{{-10, 0, -5}, {10, 0, -5}, {10, 0, 5}, {-10, 0, 5}}
	cells := [][3]uint16{{0, 1, 2}, {0, 2, 3}}
	outline := []testNavEdge{
		{0, 1, 0, 0xffff, 0x80},
		{1, 2, 0, 0xffff, 0x80},
		{2, 3, 1, 0xffff, 0x80},
		{3, 0, 1, 0xffff, 0x80},
	}
	internal := []testNavEdge{{0, 2, 0, 1, 0x4}}
	return encodeGateNavPayload(vertices, cells, []byte{0xc0, 0xc0}, []string{name}, outline, internal)
}

/*
================
splitGatePayload

A 20 x 10 strip with ONE event cell: the upper-left cell names name (index
0, both direction bits), the lower-right cell carries no event (0). The
diagonal internal edge is passable (flags 0) and stored src=0 -> dst=1, so
a chord crossing from the lower cell to the upper one approaches against
the stored orientation.
================
*/
func splitGatePayload(name string) []byte {
	vertices := [][3]float32{{-10, 0, -5}, {10, 0, -5}, {10, 0, 5}, {-10, 0, 5}}
	cells := [][3]uint16{{0, 1, 2}, {0, 2, 3}}
	outline := []testNavEdge{
		{0, 1, 0, 0xffff, 0x80},
		{1, 2, 0, 0xffff, 0x80},
		{2, 3, 1, 0xffff, 0x80},
		{3, 0, 1, 0xffff, 0x80},
	}
	internal := []testNavEdge{{0, 2, 0, 1, 0x0}}
	return encodeGateNavPayload(vertices, cells, []byte{0x00, 0xc0}, []string{name}, outline, internal)
}

/*
================
closedGatePayload

The same doorway strip with a closed-class outline (0x03 on every edge,
the bit closedMesh tests), for the stacked-deck case where
closedWallAtStand can accept the gate as a wall of the walker's own deck.
================
*/
func closedGatePayload(name string) []byte {
	vertices := [][3]float32{{-10, 0, -5}, {10, 0, -5}, {10, 0, 5}, {-10, 0, 5}}
	cells := [][3]uint16{{0, 1, 2}, {0, 2, 3}}
	outline := []testNavEdge{
		{0, 1, 0, 0xffff, 0x03},
		{1, 2, 0, 0xffff, 0x03},
		{2, 3, 1, 0xffff, 0x03},
		{3, 0, 1, 0xffff, 0x03},
	}
	internal := []testNavEdge{{0, 2, 0, 1, 0x4}}
	return encodeGateNavPayload(vertices, cells, []byte{0xc0, 0xc0}, []string{name}, outline, internal)
}

/*
================
blockingBoundaryPayload

splitGatePayload with a BLOCKING internal side bit (0x1): the wall test
would stop a chord crossing from the dst side, so an event-admitted edge
whose rule answers unknown must return to main's skip rather than fall
through to it.
================
*/
func blockingBoundaryPayload(name string) []byte {
	vertices := [][3]float32{{-10, 0, -5}, {10, 0, -5}, {10, 0, 5}, {-10, 0, 5}}
	cells := [][3]uint16{{0, 1, 2}, {0, 2, 3}}
	outline := []testNavEdge{
		{0, 1, 0, 0xffff, 0x80},
		{1, 2, 0, 0xffff, 0x80},
		{2, 3, 1, 0xffff, 0x80},
		{3, 0, 1, 0xffff, 0x80},
	}
	internal := []testNavEdge{{0, 2, 0, 1, 0x1}}
	return encodeGateNavPayload(vertices, cells, []byte{0x00, 0xc0}, []string{name}, outline, internal)
}

/*
================
gateMeshJSON

meshJSON with a nav-flags word (headerOffsets[11]) other than zero.
================
*/
func gateMeshJSON(payload []byte, navFlags int) string {
	const navOffset = 100
	return fmt.Sprintf(`{
		"format": "sro-world-object-mesh",
		"mesh": {
			"byteLength": %d,
			"headerOffsets": [0, 0, 0, 0, 0, 0, 0, %d, 0, 0, 0, %d],
			"nativePayloads": [{
				"kind": "bms-offset7-post-payload-tail",
				"byteOffset": %d,
				"byteLength": %d,
				"rawBase64": %q
			}]
		}
	}`, navOffset+len(payload), navOffset, navFlags, navOffset, len(payload), base64.StdEncoding.EncodeToString(payload))
}

/*
================
syntheticGateRoot

A flat region 0x6B4F with one doorway strip at (300, objectY, 300), and -
when bind - the structure-zones row naming that placement. The placement's
object id packs its region over local object 7, as objectstring.ifo does.
================
*/
func syntheticGateRoot(t *testing.T, bind bool, payload []byte, objectY, deckY float64) *WaterValidator {
	t.Helper()
	root := t.TempDir()
	writeTestAsset(t, root, "assets/world/world-region-catalog.json", `{
		"regionsById": {
			"0x6b4f": [{
				"id": "0x6b4f",
				"seedRegionId": "0x6b4f",
				"worldRegionsPublicPath": "/assets/world/outdoor/world-regions.json",
				"bundlePublicPath": "/assets/world/outdoor/regions/region-6b4f.json"
			}]
		}
	}`)
	writeTestAsset(t, root, "assets/world/outdoor/world-regions.json", `{
		"regionSize": 1920,
		"seedRegionId": "0x0000",
		"regions": [
			{"id": "0x6b4f", "bundlePublicPath": "/assets/world/outdoor/regions/region-6b4f.json"}
		]
	}`)
	const axis = 96
	writeTestAsset(t, root, "assets/world/outdoor/regions/region-6b4f.json", fmt.Sprintf(`{
		"source": {"sectorId": "0x6b4f", "sectorX": 79, "sectorY": 107},
		"terrain": {"sectors": [{"sectorX": 79, "sectorY": 107, "blocks": []}]},
		"objects": {"resourceIndexPublicPath": "/assets/world/outdoor/object-resources.json"},
		"navmesh": {
			"regionSize": 1920,
			"tileSize": 20,
			"tilesPerAxis": 96,
			"heightMapAxisVertices": 97,
			"regions": [{
				"dx": 0, "dz": 0, "regionId": 27471,
				"heightMap": %q, "blockedTiles": %q, "tileCellIds": %q,
				"cells": {"count": 1},
				"objects": [
					{"assetId": 700, "x": 300, "y": %g, "z": 300, "yaw": 0,
					 "regionId": 27471, "localUid": 7, "linkEdgeCount": 0}%s
				]
			}]
		}
	}`,
		encodeHeightMap(make([]float32, 97*97)),
		base64.StdEncoding.EncodeToString(make([]byte, axis*axis)),
		base64.StdEncoding.EncodeToString(make([]byte, axis*axis*4)),
		objectY,
		func() string {
			if deckY == 0 {
				return ""
			}
			return fmt.Sprintf(",\n\t\t\t\t\t{\"assetId\": 701, \"x\": 300, \"y\": %g, \"z\": 300, \"yaw\": 0, \"regionId\": 27471, \"localUid\": 8, \"linkEdgeCount\": 0}", deckY)
		}()))
	writeTestAsset(t, root, "assets/world/outdoor/object-resources.json", `{
		"bsr": [
			{"objectId": 700, "renderMeshSection": {"paths": ["prim/mesh/test/gate.bms"]}},
			{"objectId": 701, "renderMeshSection": {"paths": ["prim/mesh/test/deck.bms"]}}
		],
		"meshFiles": [
			{"sourcePath": "prim/mesh/test/gate.bms", "publicPath": "/assets/world/outdoor/object-meshes/gate.json"},
			{"sourcePath": "prim/mesh/test/deck.bms", "publicPath": "/assets/world/outdoor/object-meshes/deck.json"}
		]
	}`)
	writeTestAsset(t, root, "assets/world/outdoor/object-meshes/gate.json", gateMeshJSON(payload, 6))
	writeTestAsset(t, root, "assets/world/outdoor/object-meshes/deck.json", gateMeshJSON(deckPayload(true), 0))
	if bind {
		objectID := uint32(gateTestRegion)<<16 | 7
		writeTestAsset(t, root, "structure-zones.json", fmt.Sprintf(`{
			"format": "sro-server-structure-zones",
			"version": 1,
			"zones": [{
				"name": %q, "objectId": %d, "flags": 0,
				"regionId": %d, "x": 300, "y": %g, "z": 300, "yaw": 0
			}]
		}`, gateTestZone, objectID, gateTestRegion, objectY))
	}
	v := NewWaterValidator(root)
	v.structureZonesFile = root + "/structure-zones.json"
	return v
}

/*
================
testGateRule

A movement gate rule over a zone-only predicate, the shape the tests read.
================
*/
func testGateRule(f func(zone string, entering bool) (bool, bool)) simulation.GateRule {
	return simulation.GateRule{Blocks: func(_ simulation.GateMover, zone string, entering bool) (bool, bool) {
		return f(zone, entering)
	}}
}

/*
================
gateClip

One chord through the synthetic doorway.
================
*/
func gateClip(t *testing.T, v *WaterValidator, fromZ, toZ float64, gate simulation.GateRule) ClipReport {
	t.Helper()
	return gateClipAt(t, v, 0, fromZ, toZ, gate)
}

/*
================
gateClipAt

The same chord at a given height, for the surface-reach tests.
================
*/
func gateClipAt(t *testing.T, v *WaterValidator, y, fromZ, toZ float64, gate simulation.GateRule) ClipReport {
	t.Helper()
	from := simulation.Spawn{RegionID: gateTestRegion, X: 300, Y: y, Z: fromZ}
	to := simulation.Spawn{RegionID: gateTestRegion, X: 300, Y: y, Z: toZ}
	return v.ClipMovementPathFromGated(from, simulation.NavOwner{}, to, gate)
}

/*
================
TestGateDoorwayStopsOnlyWhenTheRuleBlocks

A closed Forgotten World gate (type 4) blocks both directions; an open one
passes both; a shut fortress gate (type 3) blocks entering and never
leaving. The stop stands at the doorway boundary, not at the requested
endpoint.
================
*/
func TestGateDoorwayStopsOnlyWhenTheRuleBlocks(t *testing.T) {
	v := syntheticGateRoot(t, true, gatePayload("event"), 0, 0)
	fwClosed := func(string, bool) (bool, bool) { return true, true }
	open := func(string, bool) (bool, bool) { return false, true }
	fortressShut := func(_ string, entering bool) (bool, bool) { return entering, true }

	for _, probe := range [][2]float64{{285, 315}, {315, 285}} {
		report := gateClip(t, v, probe[0], probe[1], testGateRule(fwClosed))
		if report.Outcome != ClipBlocked {
			t.Fatalf("closed FW gate %v: outcome %s, want blocked", probe, report.Outcome)
		}
		if probe[0] < 300 {
			if report.Rest.Z >= 295 || report.Rest.Z < 294 || report.Rest.X != 300 {
				t.Fatalf("closed FW gate %v: rest (%g,%g), want just short of z=295", probe, report.Rest.X, report.Rest.Z)
			}
		} else if report.Rest.Z < 305 || report.Rest.Z > 306 || report.Rest.X != 300 {
			t.Fatalf("closed FW gate %v: rest (%g,%g), want just past the far boundary", probe, report.Rest.X, report.Rest.Z)
		}

		if report := gateClip(t, v, probe[0], probe[1], testGateRule(open)); report.Outcome != ClipArrived {
			t.Fatalf("open gate %v: outcome %s, want arrived", probe, report.Outcome)
		}
	}

	if report := gateClip(t, v, 285, 315, testGateRule(fortressShut)); report.Outcome != ClipBlocked {
		t.Fatalf("shut fortress gate entering: outcome %s, want blocked", report.Outcome)
	}
	// Leaving the gate's cells is never a fortress block; the source-cell
	// inset keeps the walker inside the strip it came from.
	if report := gateClip(t, v, 298, 315, testGateRule(fortressShut)); report.Outcome != ClipArrived {
		t.Fatalf("shut fortress gate leaving: outcome %s, want arrived", report.Outcome)
	}

	// Inside the gate's own area the two cells do not fire: moving between
	// them is a normal cell change.
	if report := gateClip(t, v, 298, 302, testGateRule(fwClosed)); report.Outcome != ClipArrived {
		t.Fatalf("within the closed gate area: outcome %s, want arrived", report.Outcome)
	}
	// An occupant of a closed FW gate moves within it but cannot leave.
	if report := gateClip(t, v, 298, 315, testGateRule(fwClosed)); report.Outcome != ClipBlocked {
		t.Fatalf("leaving a closed FW gate's area: outcome %s, want blocked", report.Outcome)
	}
}

/*
================
TestGateRuleUsesTheMoverSurface

The doorway rule answers only an edge the mover's surface reaches. A gate
at the ground and a walkable deck ten units above it share their X/Z: a
walk on the deck passes over the closed gate, while the same chord at the
gate's own floor is stopped.

The round-one version of this test put the gate above the walker and
expected a pass; that was wrong. The existing ownership model enters a
placement from below (a building approached from forty up is a wall), so
the gate was legitimately the walker's surface. The deck shape is the one
the engine treats as another surface (the walk owns the deck; the gate is
`elsewhere` and closedWallAtStand rejects it).
================
*/
func TestGateRuleUsesTheMoverSurface(t *testing.T) {
	closed := func(string, bool) (bool, bool) { return true, true }
	const deckY = 10.0
	v := syntheticGateRoot(t, true, gatePayload("event"), 0, deckY)
	if report := gateClipAt(t, v, deckY, 285, 315, testGateRule(closed)); report.Outcome != ClipArrived {
		t.Fatalf("closed gate under the walker's deck: outcome %s, want arrived", report.Outcome)
	}
	if report := gateClipAt(t, v, 0, 285, 315, testGateRule(closed)); report.Outcome != ClipBlocked {
		t.Fatalf("closed gate at the walker's floor: outcome %s, want blocked", report.Outcome)
	}
}

/*
================
TestGateInternalEventBoundaryBothDirections

A passable internal edge between an event cell and a non-event cell is an
event boundary: the rule must see it in both directions and pick the cell
the chord comes from, not the edge's stored src/dst (the payload stores
the event cell as src, the lower crossing comes from dst).
================
*/
func TestGateInternalEventBoundaryBothDirections(t *testing.T) {
	v := syntheticGateRoot(t, true, splitGatePayload("event"), 0, 0)
	fortress := func(_ string, entering bool) (bool, bool) { return entering, true }
	closed := func(string, bool) (bool, bool) { return true, true }
	open := func(string, bool) (bool, bool) { return false, true }

	if report := gateClip(t, v, 298, 302, testGateRule(fortress)); report.Outcome != ClipBlocked {
		t.Fatalf("entering the event cell across a passable internal edge: outcome %s, want blocked", report.Outcome)
	}
	if report := gateClip(t, v, 302, 298, testGateRule(fortress)); report.Outcome != ClipArrived {
		t.Fatalf("leaving the event cell across a passable internal edge: outcome %s, want arrived", report.Outcome)
	}
	for _, probe := range [][2]float64{{298, 302}, {302, 298}} {
		if report := gateClip(t, v, probe[0], probe[1], testGateRule(closed)); report.Outcome != ClipBlocked {
			t.Fatalf("closed FW gate across an internal edge %v: outcome %s, want blocked", probe, report.Outcome)
		}
		if report := gateClip(t, v, probe[0], probe[1], testGateRule(open)); report.Outcome != ClipArrived {
			t.Fatalf("open gate across an internal edge %v: outcome %s, want arrived", probe, report.Outcome)
		}
	}
}

/*
================
TestGateRuleNeedsABoundStructureZone

Without the objectstring row the generic name binds to nothing, so even a
rule that blocks every crossing stops nothing; a walk-in name (not the
generic "event"/"EVENT") is never this rule's either.
================
*/
func TestGateRuleNeedsABoundStructureZone(t *testing.T) {
	calls := 0
	blockAll := func(string, bool) (bool, bool) { calls++; return true, true }
	unbound := syntheticGateRoot(t, false, gatePayload("event"), 0, 0)
	gateClip(t, unbound, 285, 315, testGateRule(blockAll))
	if calls != 0 {
		t.Fatalf("an unbound generic name asked the rule %d times", calls)
	}
	calls = 0
	walkIn := syntheticGateRoot(t, true, gatePayload("GATE_DUNGEON_DH_IN"), 0, 0)
	gateClip(t, walkIn, 285, 315, testGateRule(blockAll))
	if calls != 0 {
		t.Fatalf("a walk-in name asked the gate rule %d times", calls)
	}
}

/*
================
TestGateRuleKeepsTheWallOnAnotherFloor

A deck five units above the gate is another floor: the gate never decides
(it is not asked in either state), and the pre-change wall answer stands,
so an open gate does not open a wall under the deck.
================
*/
func TestGateRuleKeepsTheWallOnAnotherFloor(t *testing.T) {
	const deckY = 5.0
	asked := 0
	open := simulation.GateRule{Blocks: func(_ simulation.GateMover, _ string, _ bool) (bool, bool) {
		asked++
		return false, true
	}}
	closed := simulation.GateRule{Blocks: func(_ simulation.GateMover, _ string, _ bool) (bool, bool) {
		asked++
		return true, true
	}}
	v := syntheticGateRoot(t, true, closedGatePayload("event"), 0, deckY)
	openReport := gateClipAt(t, v, deckY, 285, 315, open)
	closedReport := gateClipAt(t, v, deckY, 285, 315, closed)
	if asked != 0 {
		t.Fatalf("a gate under another floor asked the doorway rule %d times", asked)
	}
	if openReport.Outcome != closedReport.Outcome {
		t.Fatalf("the gate state changed another floor's wall answer: open %s, closed %s",
			openReport.Outcome, closedReport.Outcome)
	}
}

/*
================
TestTerrainRegisteredPlacementAsksTheEventBoundary

A placement registered in terrain cells normally waits for its visit
before any edge is stepped. A passable internal event boundary must not
wait: the rule answers once terrainEntry confirms the mover reaches that
surface, and stays silent when it does not.
================
*/
func TestTerrainRegisteredPlacementAsksTheEventBoundary(t *testing.T) {
	mesh, err := decodeObjectNavPayload(splitGatePayload("event"), 6)
	if err != nil {
		t.Fatalf("split gate payload must decode: %v", err)
	}
	asked := 0
	closed := simulation.GateRule{Blocks: func(_ simulation.GateMover, _ string, _ bool) (bool, bool) {
		asked++
		return true, true
	}}
	// The chord crosses the internal diagonal from the non-event lower cell
	// to the event upper cell.
	chord := [6]float64{-5, -3, 0, 5, 3, 0}
	contact := objectContactPoint{}
	opts := objectContactOptions{terrainEntry: func(float64) bool { return true }}
	_, found := objectEdgeGroupChordContactDetail(mesh, &mesh.internal, false,
		chord[0], chord[1], chord[2], chord[3], chord[4], chord[5],
		math.Inf(1), nil, &contact, closed, "TEST_GATE", opts)
	if !found || asked == 0 || !contact.valid {
		t.Fatalf("terrain-registered event boundary: found=%v asked=%d valid=%v", found, asked, contact.valid)
	}
	// The same placement before its visit is not the mover's surface yet.
	asked = 0
	opts.terrainEntry = func(float64) bool { return false }
	if _, found := objectEdgeGroupChordContactDetail(mesh, &mesh.internal, false,
		chord[0], chord[1], chord[2], chord[3], chord[4], chord[5],
		math.Inf(1), nil, nil, closed, "TEST_GATE", opts); found || asked != 0 {
		t.Fatalf("unvisited placement answered the rule: found=%v asked=%d", found, asked)
	}
	// A rule with no opinion (a type this port does not decide, or a
	// missing lease) must leave the edge under the original skip; the
	// probe may ask once, but no contact is admitted.
	asked = 0
	unknown := simulation.GateRule{Blocks: func(_ simulation.GateMover, _ string, _ bool) (bool, bool) {
		asked++
		return false, false
	}}
	opts.terrainEntry = func(float64) bool { return true }
	if _, found := objectEdgeGroupChordContactDetail(mesh, &mesh.internal, false,
		chord[0], chord[1], chord[2], chord[3], chord[4], chord[5],
		math.Inf(1), nil, nil, unknown, "TEST_GATE", opts); found {
		t.Fatal("an unknown boundary was admitted as a wall")
	}
	// A walk-in name is never this rule's: the filter keeps skipping it and
	// the rule is not asked at all.
	walkIn, err := decodeObjectNavPayload(splitGatePayload("GATE_DUNGEON_DH_IN"), 6)
	if err != nil {
		t.Fatalf("walk-in payload must decode: %v", err)
	}
	asked = 0
	if _, found := objectEdgeGroupChordContactDetail(walkIn, &walkIn.internal, false,
		chord[0], chord[1], chord[2], chord[3], chord[4], chord[5],
		math.Inf(1), nil, nil, closed, "TEST_GATE", opts); found || asked != 0 {
		t.Fatalf("a walk-in boundary was admitted: found=%v asked=%d", found, asked)
	}
	// A recognized zone the rule then answers UNKNOWN for (a missing
	// lease) must keep main's skip: the edge was admitted only by the
	// event exception, and the blocking side bit must not become a wall.
	blocking, err := decodeObjectNavPayload(blockingBoundaryPayload("event"), 6)
	if err != nil {
		t.Fatalf("blocking boundary payload must decode: %v", err)
	}
	asked = 0
	recognizedUnknown := simulation.GateRule{
		Knows: func(string) bool { return true },
		Blocks: func(_ simulation.GateMover, _ string, _ bool) (bool, bool) {
			asked++
			return false, false
		},
	}
	if _, found := objectEdgeGroupChordContactDetail(blocking, &blocking.internal, false,
		chord[0], chord[1], chord[2], chord[3], chord[4], chord[5],
		math.Inf(1), nil, nil, recognizedUnknown, "TEST_GATE", opts); found || asked == 0 {
		t.Fatalf("an unknown answer on an event-admitted blocking edge: found=%v asked=%d", found, asked)
	}
}

/*
================
TestShippedGateMeshesAreNotClosedClass

The "another deck" fallback skips the doorway rule while the walk owns an
unlinked object whose outline closedMesh classes as closed. That case is
moot for shipped gates: neither gate mesh's outline is closed-class, so
closedWallAtStand can never set deckWall against them. A projection
without one of the zones (the Forgotten World gate is switch-gated) skips
that case.
================
*/
func TestShippedGateMeshesAreNotClosedClass(t *testing.T) {
	v := realAuthorityValidator(t)
	for _, gate := range []struct {
		zone   string
		region uint16
	}{
		{"STRUCTURE_POS_JA_GATE_01", 17479},
		{"POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1", 32228},
	} {
		t.Run(gate.zone, func(t *testing.T) {
			surface := v.surfaceForRegion(gate.region)
			if surface == nil {
				t.Skipf("region %#x is not in this projection", gate.region)
			}
			dx := simulation.SectorX(gate.region) - simulation.SectorX(surface.seedRegionID)
			dz := simulation.SectorY(gate.region) - simulation.SectorY(surface.seedRegionID)
			checked := false
			for _, object := range v.objectNavSetForOffset(surface, dx, dz) {
				if object.gateZone != gate.zone {
					continue
				}
				for _, mesh := range object.meshes {
					if closedMesh(mesh) {
						t.Fatalf("%s mesh %q is closed-class; deckWall can mask its doorway", gate.zone, mesh.eventNames)
					}
					for _, name := range mesh.eventNames {
						if strings.EqualFold(name, "event") {
							checked = true
						}
					}
				}
			}
			if !checked {
				t.Skipf("%s is not placed in this build", gate.zone)
			}
		})
	}
}

/*
================
TestGateBindsTheJanganFortressDoorway

The shipped Jangan gate (STRUCTURE_POS_JA_GATE_01, region 17479) binds to
its nav placement through structure-zones.json and its mesh names "EVENT".
================
*/
func TestGateBindsTheJanganFortressDoorway(t *testing.T) {
	v := realAuthorityValidator(t)
	const region = 17479
	set := outdoorObjects(t, v, region)
	found := false
	for _, object := range set {
		if object.gateZone != "STRUCTURE_POS_JA_GATE_01" {
			continue
		}
		for _, mesh := range object.meshes {
			if len(mesh.eventNames) == 1 && mesh.eventNames[0] == "EVENT" && mesh.cellEvents != nil {
				found = true
			}
		}
	}
	if !found {
		t.Fatal("the Jangan gate placement does not bind to STRUCTURE_POS_JA_GATE_01")
	}

	// A chord through the doorway while shut stops at it; open, it passes;
	// destroyed (a non-zero state word) passes too. The predicate here is
	// the action lane's decision, so this pins the clip's side of the rule.
	from := simulation.Spawn{RegionID: region, X: 961.65, Y: 0, Z: 1900}
	to := simulation.Spawn{RegionID: region, X: 961.65, Y: 0, Z: 1910}
	shut := func(_ string, entering bool) (bool, bool) { return entering, true }
	if report := v.ClipMovementPathFromGated(from, simulation.NavOwner{}, to, testGateRule(shut)); report.Outcome != ClipBlocked {
		t.Fatalf("Jangan gate shut: outcome %s, want blocked", report.Outcome)
	}
	open := func(string, bool) (bool, bool) { return false, true }
	if report := v.ClipMovementPathFromGated(from, simulation.NavOwner{}, to, testGateRule(open)); report.Outcome != ClipArrived {
		t.Fatalf("Jangan gate open: outcome %s, want arrived", report.Outcome)
	}
}
