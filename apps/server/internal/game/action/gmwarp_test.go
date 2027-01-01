package action

import (
	"bytes"
	"encoding/binary"
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/gmcommand"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/staff"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"

	"testing"
)

func warpFrame() []byte {
	p := make([]byte, 17)
	p[0] = 16
	binary.LittleEndian.PutUint16(p[1:], 25416)
	for i, v := range []float32{703, 42, 1575} {
		binary.LittleEndian.PutUint32(p[3+i*4:], math.Float32bits(v))
	}
	binary.LittleEndian.PutUint16(p[15:], 12345)
	return p
}

func TestGMWarpAuthorityAndReentry(t *testing.T) {
	c := rebirthTestCharacter(20, 100)
	rt, clock := newTestRuntime(c, testItems())
	installMidMove(rt, c, clock)
	deps := rt.deps.(*enterworld.Deps)
	deps.CanEnterWorldRegion = func(_ *enterworld.Character, r uint16) bool { return r == 25416 }
	deps.SpawnTerrainHeight = func(uint16, float64, float64) (float64, bool) { return 20, true }
	var sent, peers []wire.Frame
	rt.PushCharacterFrames = func(_, _ string, f []wire.Frame) { sent = append(sent, f...) }
	rt.PushDivisionPeerFrames = func(_, _ string, f []wire.Frame) { peers = append(peers, f...) }
	before := missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{})
	if out := gmcommand.HandleGmCommand(deps, nil, testDivision, c, warpFrame(), rt); out.Ack != nil || len(sent) != 0 {
		t.Fatal("nonGM warp")
	}
	if missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{}) != before {
		t.Fatal("nonGM mutated position")
	}
	c.GMPrivilege, c.GMCapabilities = true, uint32(staff.All)
	rt.Selected.Set(testDivision, c.Name, 999)
	hp, mp := *c.CurrentHP, *c.CurrentMP
	out := gmcommand.HandleGmCommand(deps, nil, testDivision, c, warpFrame(), rt)
	if !bytes.Equal(out.Ack, []byte{1, 16}) {
		t.Fatalf("warp refused: %+v", out)
	}
	if len(sent) < 7 || sent[0].Opcode != enterworld.OpcodeResetClient || binary.LittleEndian.Uint16(sent[0].Payload) != 25416 {
		t.Fatalf("entry missing: %+v", sent)
	}
	got := missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{})
	want := simulation.Spawn{RegionID: 25416, X: 703, Y: 42, Z: 1575, Angle: 12345}
	if got != want || c.World.MoveSegment != nil {
		t.Fatalf("persisted move %+v / %+v", got, c.World.MoveSegment)
	}
	if *c.CurrentHP != hp || *c.CurrentMP != mp {
		t.Fatal("warp changed vitals")
	}
	if _, ok := rt.Selected.Get(testDivision, c.Name); ok {
		t.Fatal("retained stale selection")
	}
	if len(peers) != 1 {
		t.Fatal("peer correction missing")
	}
	correction, err := wire.DecodeObjectSourceCorrection(peers[0].Payload)
	if err != nil || correction.RegionID != 25416 || correction.Heading != 12345 {
		t.Fatalf("peer correction %+v %v", correction, err)
	}
}

/*
================
TestGMWarpSurfaceStandAndStrandedAgreement

ResolveGMWarpDestination lifts below-terrain Y onto SpawnSurfaceHeight, rejects
points where SpawnSurfaceHeight fails, and still runs RelocateStrandedSpawn so
that a surface stand on a stranded island or sealed roof cannot be accepted by
ResolveGMWarpDestination and then rewritten by ReentryPackets.
================
*/
func TestGMWarpSurfaceStandAndStrandedAgreement(t *testing.T) {
	c := rebirthTestCharacter(20, 100)
	c.GMPrivilege, c.GMCapabilities = true, uint32(staff.All)
	rt, _ := newTestRuntime(c, testItems())
	deps := rt.deps.(*enterworld.Deps)
	deps.CanEnterWorldRegion = func(*enterworld.Character, uint16) bool { return true }
	deps.SpawnTerrainHeight = func(uint16, float64, float64) (float64, bool) { return -45.6, true }
	deps.SpawnSurfaceHeight = func(_ uint16, _, y, _ float64) (float64, bool) {
		return 265.21, y >= 200
	}
	stranded := false
	deps.RelocateStrandedSpawn = func(p simulation.Spawn) (simulation.Spawn, bool, bool) {
		return p, stranded, stranded
	}
	deckTarget := simulation.Spawn{RegionID: 24199, X: 1145, Y: 272, Z: 576}
	resolved, ok := deps.ResolveGMWarpDestination(c, deckTarget)
	if !ok || resolved != deckTarget {
		t.Fatalf("open elevated deck GM warp refused: got (%+v, %v), want (%+v, true)", resolved, ok, deckTarget)
	}
	stranded = true
	if _, ok := deps.ResolveGMWarpDestination(c, deckTarget); ok {
		t.Fatal("stranded surface stand accepted when RelocateStrandedSpawn reported stranded")
	}
	stranded = false
	blockedTarget := simulation.Spawn{RegionID: 24199, X: 1145, Y: -45.6, Z: 576}
	if _, ok := deps.ResolveGMWarpDestination(c, blockedTarget); ok {
		t.Fatal("blocked surface target accepted")
	}
}

func TestGMWarpRefusals(t *testing.T) {
	for _, kind := range []string{"denied-region", "missing-terrain", "stranded", "dead", "malformed", "nonfinite", "out-of-region"} {
		t.Run(kind, func(t *testing.T) {
			c := rebirthTestCharacter(20, 100)
			c.GMPrivilege, c.GMCapabilities = true, uint32(staff.All)
			rt, _ := newTestRuntime(c, testItems())
			deps := rt.deps.(*enterworld.Deps)
			deps.CanEnterWorldRegion = func(*enterworld.Character, uint16) bool { return kind != "denied-region" }
			deps.SpawnTerrainHeight = func(uint16, float64, float64) (float64, bool) { return 20, kind != "missing-terrain" }
			deps.RelocateStrandedSpawn = func(p simulation.Spawn) (simulation.Spawn, bool, bool) { return p, kind == "stranded", false }
			if kind == "dead" {
				*c.CurrentHP = 0
			}
			p := warpFrame()
			if kind == "malformed" {
				p = append(p, 0)
			}
			if kind == "nonfinite" {
				binary.LittleEndian.PutUint32(p[3:], 0x7fc00000)
			}
			if kind == "out-of-region" {
				binary.LittleEndian.PutUint32(p[3:], math.Float32bits(1920))
			}
			before := missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{})
			sent := false
			rt.PushCharacterFrames = func(string, string, []wire.Frame) { sent = true }
			out := gmcommand.HandleGmCommand(deps, nil, testDivision, c, p, rt)
			if bytes.Equal(out.Ack, []byte{1, 16}) || sent || missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{}) != before {
				t.Fatalf("refusal mutated state: %+v", out)
			}
		})
	}
}

type failedWarpEntry struct{ *enterworld.Deps }

func (*failedWarpEntry) ReentryPackets(string, string) ([]enterworld.Packet, bool) { return nil, false }
func TestGMWarpEntryFailureRestoresMovement(t *testing.T) {
	c := rebirthTestCharacter(20, 100)
	c.GMPrivilege, c.GMCapabilities = true, uint32(staff.All)
	rt, clock := newTestRuntime(c, testItems())
	installMidMove(rt, c, clock)
	deps := rt.deps.(*enterworld.Deps)
	deps.CanEnterWorldRegion = func(*enterworld.Character, uint16) bool { return true }
	deps.SpawnTerrainHeight = func(uint16, float64, float64) (float64, bool) { return 20, true }
	rt.deps = &failedWarpEntry{deps}
	rt.PushCharacterFrames = func(string, string, []wire.Frame) { t.Fatal("partial entry published") }
	before := missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{})
	previousState := rt.Worlds.Snapshot(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) })
	r, _ := gmcommand.DecodeGmCommand(warpFrame())
	if rt.WarpGM(testDivision, c.Name, r.Destination) {
		t.Fatal("failed entry accepted")
	}
	restored := rt.Worlds.Snapshot(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) })
	if missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{}) != before || restored.Spawn != previousState.Spawn || (restored.MoveSegment == nil || *restored.MoveSegment != *previousState.MoveSegment) {
		t.Fatal("old movement not restored")
	}
}

/*
================
TestGMWarpJoinsFortressPopulation
================
*/
func TestGMWarpJoinsFortressPopulation(t *testing.T) {
	rt, c := fortressPortalFixture(t, testFieldFortGate)
	c.GMPrivilege, c.GMCapabilities = true, uint32(staff.All)
	deps := rt.deps.(*enterworld.Deps)
	deps.CanEnterWorldRegion = func(*enterworld.Character, uint16) bool { return true }
	deps.SpawnTerrainHeight = func(uint16, float64, float64) (float64, bool) { return 20, true }
	rt.PushCharacterFrames = func(_, _ string, f []wire.Frame) {}
	for _, tc := range []struct {
		region uint16
		world  instance.ID
	}{{17479, instance.Pack(2, portalWorldLayer)}, {25416, instance.ID(domain.DefaultWorldInstance)}} {
		if !rt.WarpGM(testDivision, c.Name, wire.Position{RegionID: tc.region, X: 900, Y: 20, Z: 920}) || instance.ID(domain.CharacterWorldInstance(c)) != tc.world {
			t.Fatalf("warp into %d put player in %d, want %d", tc.region, domain.CharacterWorldInstance(c), tc.world)
		}
		if lease, ok := rt.EntryPopulationLease(testDivision, c.Name); !ok || lease.ID != tc.world {
			t.Fatalf("membership %+v, want %d", lease, tc.world)
		}
	}
	t.Setenv(monster.EnvJanganFortress, "0")
	if rt.portals.warpWorld(17479) != instance.ID(domain.DefaultWorldInstance) {
		t.Fatal("disabled map admitted")
	}
}

/*
================
TestSiegeWorldLoginRepairsOldGMFieldWarp
================
*/
func TestSiegeWorldLoginRepairsOldGMFieldWarp(t *testing.T) {
	rt, c := fortressPortalFixture(t, testFieldFortGate)
	rt.ForgetCharacterSession(testDivision, c.Name, 1)
	at := simulation.Spawn{RegionID: janganGateRegion, X: 965, Y: 0, Z: 1817}
	writeBackWorld(c, simulation.WorldState{Spawn: at, SpawnSet: true})
	if _, ok := rt.recoverFieldWarp(c); ok {
		t.Fatal("ordinary character bypassed fortress registration")
	}
	c.GMPrivilege = true
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 2); err != nil {
		t.Fatal(err)
	}
	lease, ok := rt.EntryPopulationLease(testDivision, c.Name)
	if !ok || lease.ID != instance.Pack(2, portalWorldLayer) || simulation.SeedWorldState(c).Spawn != at {
		t.Fatalf("incorrect recovery %+v %+v", lease, c.World)
	}
}

/*
================
TestSiegeMapCoversPartlyShownSectors

Hotan's page ends 192 pixels into the row its stone stands in; Bandit's
ends on a sector's edge to the left.
================
*/
func TestSiegeMapCoversPartlyShownSectors(t *testing.T) {
	page := func(edges ...string) []string {
		return append(make([]string, mapLeft), edges...)
	}
	hotan, ok := siegeMapEdges(page("68", "64", "73", "57", "0", "192", "96", "48"))
	if want := (siegeMap{left: 68, top: 65, right: 74, bottom: 57}); !ok || hotan != want {
		t.Fatalf("Hotan's page covers %+v, want %+v", hotan, want)
	}
	bandit, ok := siegeMapEdges(page("77", "71", "81", "67", "0", "48", "0", "-48"))
	if want := (siegeMap{left: 77, top: 72, right: 81, bottom: 66}); !ok || bandit != want {
		t.Fatalf("Bandit's page covers %+v, want %+v", bandit, want)
	}
	if _, ok := siegeMapEdges(page("73", "64", "68", "57", "0", "0", "0", "0")); ok {
		t.Fatal("a page turned inside out was taken")
	}
}
