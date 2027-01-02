/*
===========================================================================
fleet_test.go - two live characters sharing a rental, port only
===========================================================================
*/
package action

import (
	"encoding/binary"
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"testing"
)

func TestFleetBoardSailAndDisband(t *testing.T) {
	captain := rebirthTestCharacter(20, 100)
	rider := rebirthTestCharacter(20, 100)
	captain.Name = "Captain"
	captain.ID = 1
	rider.Gold = testInt64(1000)
	rider.Name = "Rider"
	rider.ID = 2
	rt, clock := newTestRuntime(captain, testItems())
	deps := rt.deps.(*enterworld.Deps)
	deps.Characters = enterworld.StaticCharacterSource{testDivision: {captain, rider}}
	dock := missionSpawnFromWorld(rider.World.Spawn, simulation.Spawn{})
	hull := dock
	hull.X += 850
	hull.Y -= 15
	hull = simulation.NormalizeSpawnFrame(hull)
	captain.World.BoatDock = captain.World.Spawn
	captain.World.Spawn = worldSpawnFromMission(hull)
	captain.World.BoatVoyage = 100
	rt.BoatSurface = func(p simulation.Spawn) (float64, bool) { return hull.Y, true }
	deps.BoatSurface = rt.BoatSurface
	views := []simulation.SessionView{}
	for _, c := range []*enterworld.Character{captain, rider} {
		views = append(views, simulation.SessionView{DivisionID: testDivision, WorldInstance: domain.DefaultWorldInstance, CharacterID: c.ID, World: simulation.SeedWorldState(c)})
	}
	owner := enterworld.ObjectIDForCharacter(captain)
	guest := enterworld.ObjectIDForCharacter(rider)
	board := wire.NewWriter(9).U32(owner).U8(2).U32(boardBoat).Payload()
	rt.HandlePortal(testDivision, rider, board)
	if rider.World.BoatDock != nil {
		t.Fatal("boarded an offline owner")
	}
	tick := func() []simulation.DivisionFrames { return rt.AdvanceBoats(testDivision, clock.now.UnixMilli(), views) }
	rows := tick()
	if len(rows) != 2 {
		t.Fatalf("missing nearby ship %v", rows)
	}
	for _, row := range rows {
		if row.OnlyCharacterID == rider.ID && !readTestShip(t, row.Frames[0].Payload).Board {
			t.Fatal("not boardable at launch")
		}
	}
	if len(tick()) != 0 {
		t.Fatal("unchanged fleet resent")
	}
	rider.BattleUntilMs = clock.now.UnixMilli() + 1000
	rt.HandlePortal(testDivision, rider, board)
	if aboardShip(rider) || *rider.Gold != 1000 {
		t.Fatal("combat boarding or fare deduction")
	}
	rider.BattleUntilMs = 0
	result := rt.HandlePortal(testDivision, rider, board)
	if rider.World.BoatCaptain != owner || rider.World.BoatDock == nil || len(result.Frames) != 2 || *rider.Gold != 900 || result.Frames[0].Opcode != passengerOpcode || len(result.Broadcast) != 1 {
		t.Fatalf("boarding failed: %#v %d", rider.World, len(result.Frames))
	}
	rider.BattleUntilMs = clock.now.UnixMilli() + 1000
	rt.HandlePortal(testDivision, rider, wire.NewWriter(9).U32(guest).U8(2).U32(returnBoat).Payload())
	if !aboardShip(rider) {
		t.Fatal("returned mid-combat")
	}
	rider.BattleUntilMs = 0
	rt.HandlePortal(testDivision, rider, wire.NewWriter(9).U32(guest).U8(deckReport).U32(84|(224<<8)|(1<<25)).Payload())
	hull.Z += 134
	hull = simulation.NormalizeSpawnFrame(hull)
	rt.Worlds.Update(simulation.WorldKey(testDivision, captain.Name), func() simulation.WorldState { return simulation.SeedWorldState(captain) }, func(w *simulation.WorldState) { w.Spawn = hull })
	rows = tick()
	for _, row := range rows {
		ship := readTestShip(t, row.Frames[0].Payload)
		if len(ship.Crew) != 2 || simulation.WorldDistance2D(ship.Pose, hull) > .001 || ship.Pose.Y != hull.Y || ship.Pose.Angle != hull.Angle {
			t.Fatalf("bad crew %s", row.Frames[0].Payload)
		}
		for _, m := range ship.Crew {
			if m.GID == guest && (m.X != 20 || m.Z != 24 || !m.Walking) {
				t.Fatal("passenger motion not shared")
			}
		}
	}
	if p := rt.liveSpawn(simulation.WorldKey(testDivision, rider.Name), rider, clock.now.UnixMilli()); p != hull {
		t.Fatalf("rider left behind %+v", p)
	}
	leave := wire.NewWriter(9).U32(guest).U8(2).U32(returnBoat).Payload()
	result = rt.HandlePortal(testDivision, rider, leave)
	if len(result.Frames) != 1 || result.Frames[0].Opcode != passengerOpcode || rider.World.BoatDock != nil || rt.liveSpawn(simulation.WorldKey(testDivision, rider.Name), rider, clock.now.UnixMilli()) != dock {
		t.Fatal("passenger return must stay in the same session")
	}
	rt.HandlePortal(testDivision, rider, board)
	if rider.World.BoatCaptain != owner {
		t.Fatal("could not rejoin")
	}
	views = views[1:]
	tick()
	clock.now = clock.now.Add(6000000000)
	tick()
	if rider.World.BoatCaptain != 0 || rider.World.BoatDock != nil || missionSpawnFromWorld(rider.World.Spawn, simulation.Spawn{}) != dock {
		t.Fatal("orphaned passenger")
	}
}

func TestFleetLandAndReturn(t *testing.T) {
	c := rebirthTestCharacter(20, 100)
	rt, clock := newTestRuntime(c, testItems())
	hull := gullBerth
	c.World.BoatDock = c.World.Spawn
	c.World.Spawn = worldSpawnFromMission(hull)
	c.World.BoatVoyage = 100
	rt.BoatSurface = func(p simulation.Spawn) (float64, bool) { return 50, p.RegionID == hull.RegionID }
	rt.deps.(*enterworld.Deps).BoatSurface = rt.BoatSurface
	gid := enterworld.ObjectIDForCharacter(c)
	packet := wire.NewWriter(9).U32(gid).U8(plankReport).U32(0).Payload()
	rt.HandlePortal(testDivision, c, packet)
	if c.World.BoatMooring != nil {
		t.Fatal("left without walking to rail")
	}
	rt.fleet(testDivision).steps[gid] = deckStep{GID: gid, X: 51, voyage: 100}
	rt.HandlePortal(testDivision, c, packet)
	if c.World.BoatMooring == nil || c.World.BoatDock == nil {
		t.Fatal("failed to moor")
	}
	rows := rt.AdvanceBoats(testDivision, clock.now.UnixMilli(), []simulation.SessionView{{DivisionID: testDivision, WorldInstance: domain.DefaultWorldInstance, CharacterID: c.ID, World: simulation.SeedWorldState(c)}})
	if len(rows) != 1 || len(readTestShip(t, rows[0].Frames[0].Payload).Crew) != 0 || !readTestShip(t, rows[0].Frames[0].Payload).Board {
		t.Fatalf("missing anchored ship %v", rows)
	}
	rt.HandlePortal(testDivision, c, wire.NewWriter(9).U32(gid).U8(plankReport).U32(gid).Payload())
	if c.World.BoatMooring != nil || c.World.BoatVoyage != 100 || missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{}).X != hull.X {
		t.Fatal("failed to resume rental")
	}
}

func readTestShip(t *testing.T, b []byte) visibleBoat {
	t.Helper()
	u16 := func() uint16 { v := binary.LittleEndian.Uint16(b); b = b[2:]; return v }
	u32 := func() uint32 { v := binary.LittleEndian.Uint32(b); b = b[4:]; return v }
	coord := func() float64 { return float64(math.Float32frombits(u32())) }
	if u16() != 1 {
		t.Fatal("expected one ship")
	}
	s := visibleBoat{GID: u32()}
	n := u16()
	s.Name = string(b[:n])
	b = b[n:]
	s.Pose = simulation.Spawn{RegionID: u16(), X: coord(), Y: coord(), Z: coord(), Angle: u16()}
	flags := u16()
	s.Board = flags&32768 != 0
	for range int(flags & 32767) {
		m := deckStep{GID: u32(), X: int(int16(u16())), Z: int(int16(u16()))}
		state := u16()
		m.Walking = state&256 != 0
		s.Crew = append(s.Crew, m)
	}
	if len(b) != 0 {
		t.Fatal("trailing fleet bytes")
	}
	return s
}
