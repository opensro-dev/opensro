/*
===========================================================================

fortress_revival_test.go - where a PC revives inside a fortress during its war

===========================================================================
*/
package action

import (
	"math"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/union"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestFortressWarRevivesBySide

Natively, during Jangan's war, the holder's guild revives at
GATE_JA_REVIVAL_GATE inside the fortress, everyone else at one of the
field gates that lead in; outside a war the appointed town stands. The
revival grace lasts 11 seconds in a siege world.
================
*/
func TestFortressWarRevivesBySide(t *testing.T) {
	rt, c, _ := fortressFixtureWithClock(t, testFieldFortGate)
	rt.PushCharacterFrames, rt.PushDivisionPeerFrames = nil, nil
	enterFortress(t, rt, c)
	if _, ok := rt.fortressRevival(testDivision, c); ok {
		t.Fatal("a fortress revival outside the war")
	}
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	rt.RevivalRoll = func() (uint32, error) { return 4, nil }
	attacker, ok := rt.fortressRevival(testDivision, c)
	if !ok || attacker.world != instance.Pack(1, portalWorldLayer) {
		t.Fatalf("a guildless PC revived at %+v", attacker)
	}
	guild := int64(77)
	c.GuildID = &guild
	var jangan uint32
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			jangan = record.ID
		}
	}
	rt.Fortresses.Capture(testDivision, jangan, guild, 0)
	holder, ok := rt.fortressRevival(testDivision, c)
	if !ok || holder.spawn.RegionID != 17735 || holder.world != instance.Pack(2, portalWorldLayer) {
		t.Fatalf("the holder revived at %+v, want GATE_JA_REVIVAL_GATE", holder)
	}
	frames := rt.grantReviveUntouchable(testDivision, c, 1000)
	if len(frames) == 0 {
		t.Fatal("no revival grace")
	}
	if early := rt.bodyRestores.due(1000 + siegeReviveUntouchableMs - 1); len(early) != 0 {
		t.Fatal("the siege revival grace ended at the field's six seconds")
	}
	if ended := rt.bodyRestores.due(1000 + siegeReviveUntouchableMs); len(ended) != 1 {
		t.Fatal("the siege revival grace did not end at eleven seconds")
	}
}

/*
================
TestFortressAllyRevivesAtTheFortressGate

Natively a guild in the holder's union revives at a fortress gate inside
the fortress world (TID4 1), not at the holder's revival gate.
================
*/
func TestFortressAllyRevivesAtTheFortressGate(t *testing.T) {
	rt, c, _ := fortressFixtureWithClock(t, testFieldFortGate)
	rt.PushCharacterFrames, rt.PushDivisionPeerFrames = nil, nil
	enterFortress(t, rt, c)
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	rt.RevivalRoll = func() (uint32, error) { return 0, nil }
	holder, ally := int64(77), int64(88)
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			rt.Fortresses.Capture(testDivision, record.ID, holder, 0)
		}
	}
	rt.Unions = union.New()
	if _, err := rt.Unions.Join(testDivision, holder, ally); err != nil {
		t.Fatal(err)
	}
	c.GuildID = &ally
	point, ok := rt.fortressRevival(testDivision, c)
	if !ok || point.world != instance.Pack(2, portalWorldLayer) || point.spawn.RegionID == 17735 {
		t.Fatalf("the ally revived at %+v, want a fortress gate inside Jangan", point)
	}
	if len(rt.worldGates(2, gateKindFortressGate)) == 0 {
		t.Fatal("Jangan has no fortress gate inside")
	}
}

// campRingTolerance absorbs the float32 angle of the native ring point.
const campRingTolerance = 1e-3

/*
================
campRingDistance

The world-space XZ distance between two spawns, across regions.
================
*/
func campRingDistance(a, b simulation.Spawn) float64 {
	return worldgeom.Distance(worldgeom.RegionXZ{RegionID: a.RegionID, X: a.X, Z: a.Z}, worldgeom.RegionXZ{RegionID: b.RegionID, X: b.X, Z: b.Z})
}

/*
================
onCampRing

Whether point lies on the native 250-unit revival ring around camp.
================
*/
func onCampRing(camp, point simulation.Spawn) bool {
	return math.Abs(campRingDistance(camp, point)-campRevivalRadius) <= campRingTolerance
}

/*
================
TestAttackerRevivesOnTheRingAroundItsCamp

Natively an attacker revives 250 units from its camp at the angle
rand() / 32767 * 2pi (x by the cosine, z by the sine), so two rolls give
two points, both within 250 units of the camp.
================
*/
func TestAttackerRevivesOnTheRingAroundItsCamp(t *testing.T) {
	rt := &Runtime{}
	camp := simulation.Spawn{RegionID: 0x62aa, X: 1800, Y: 10, Z: 100}
	seen := map[simulation.Spawn]bool{}
	for _, roll := range []uint32{0, 8192, 16384, 32767} {
		rt.RevivalRoll = func() (uint32, error) { return roll, nil }
		spawn, ok := rt.campRevivalSpawn(camp)
		if !ok {
			t.Fatalf("roll %d: no revival point", roll)
		}
		if !onCampRing(camp, spawn) {
			t.Fatalf("roll %d: %+v lies %.3f from the camp, want 250", roll, spawn, campRingDistance(camp, spawn))
		}
		if spawn.X < 0 || spawn.X >= simulation.NativeRegionSize || spawn.Y != camp.Y {
			t.Fatalf("roll %d: %+v is not folded into its region", roll, spawn)
		}
		seen[spawn] = true
	}
	if len(seen) < 3 {
		t.Fatalf("the rolls gave %d distinct points, want them spread around the camp", len(seen))
	}
}

/*
================
TestFieldGatesJoinOnTheBuildingFortressColumn

In the shipped v1.150 teleportbuilding, STORE_CH_FORT_GATE1..3 name
FORTRESS_JANGAN in column 56 (from 0), and the town gate STORE_CH_GATE
names it in column 55 only; Jangan's field gates are exactly those three.
================
*/
func TestFieldGatesJoinOnTheBuildingFortressColumn(t *testing.T) {
	dir := gamedatatest.TextdataDir(t)
	columns := map[string][2]string{}
	for _, r := range enterworld.ReadTextdataFile(filepath.Join(dir, "teleportbuilding.txt")) {
		if len(r) > buildingSiegeFortressColumn && r[0] == "1" {
			columns[r[2]] = [2]string{r[buildingSiegeFortressColumn-1], r[buildingSiegeFortressColumn]}
		}
	}
	for _, gate := range []string{"STORE_CH_FORT_GATE1", "STORE_CH_FORT_GATE2", "STORE_CH_FORT_GATE3"} {
		if columns[gate][1] != "FORTRESS_JANGAN" {
			t.Fatalf("%s column 56 = %q, want FORTRESS_JANGAN", gate, columns[gate][1])
		}
	}
	if town := columns["STORE_CH_GATE"]; town[0] != "FORTRESS_JANGAN" || town[1] == "FORTRESS_JANGAN" {
		t.Fatalf("STORE_CH_GATE columns 55/56 = %q", town)
	}
	rt, _, _ := fortressFixtureWithClock(t, testFieldFortGate)
	gates := rt.fieldGates("FORTRESS_JANGAN")
	buildings := map[uint32]bool{}
	for _, gate := range gates {
		if gate.world != ordinaryWorldID || gate.gateKind != gateKindFortressGate {
			t.Fatalf("a field gate outside the field: %+v", gate)
		}
		buildings[gate.ref] = true
	}
	for _, code := range []string{"STORE_CH_FORT_GATE1", "STORE_CH_FORT_GATE2", "STORE_CH_FORT_GATE3"} {
		if !buildings[rt.portals.buildings[code]] {
			t.Fatalf("Jangan's field gates %+v miss %s", gates, code)
		}
	}
	if len(buildings) != 3 {
		t.Fatalf("Jangan has %d field gate buildings, want 3", len(buildings))
	}
}
