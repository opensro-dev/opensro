package action

import (
	"fmt"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"testing"
	"time"
)

// Eleven simultaneous requests must reserve ten different berths. Once
// landed a ship stays unavailable, even after the approach lease expires.
func TestFleetMarinaReservations(t *testing.T) {
	var captains []*enterworld.Character
	for i := range 11 {
		c := rebirthTestCharacter(20, 100)
		c.Name = fmt.Sprintf("Skipper%d", i)
		c.ID = int64(i + 1)
		c.World.BoatDock = c.World.Spawn
		c.World.BoatVoyage = int64(i + 10)
		p := simulation.MarinaPoint(0, false)
		p.X += 120
		c.World.Spawn = worldSpawnFromMission(p)
		captains = append(captains, c)
	}
	rt, clock := newTestRuntime(captains[0], testItems())
	rt.BoatSurface = func(simulation.Spawn) (float64, bool) { return 50, true }
	f := rt.fleet(testDivision)
	f.updated = clock.now.UnixMilli()
	f.captains = make(map[uint32]*enterworld.Character)
	for _, c := range captains {
		f.captains[enterworld.ObjectIDForCharacter(c)] = c
	}
	ask := func(c *enterworld.Character) byte {
		req := wire.NewWriter(9).U32(enterworld.ObjectIDForCharacter(c)).U8(berthRequest).U32(1).Payload()
		result := rt.HandlePortal(testDivision, c, req)
		if len(result.Frames) != 1 || result.Frames[0].Opcode != berthAnswer {
			t.Fatalf("missing assignment for %s", c.Name)
		}
		return result.Frames[0].Payload[4]
	}
	held := map[byte]*enterworld.Character{}
	for i, c := range captains[:10] {
		slot := ask(c)
		if slot != []byte{1, 3, 5, 6, 2, 4, 8, 7, 9, 10}[i] {
			t.Fatalf("arrival %d unsafe berth %d", i+1, slot)
		}
		if slot == 0 || slot > 10 || held[slot] != nil {
			t.Fatalf("duplicate berth %d", slot)
		}
		held[slot] = c
	}
	if ask(captains[10]) != 0 {
		t.Fatal("overbooked")
	}
	for slot, c := range held {
		gid := enterworld.ObjectIDForCharacter(c)
		rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
			w.Spawn = simulation.MarinaPoint(int(slot)-1, false)
			w.SpawnSet = true
		})
		f.steps[gid] = deckStep{GID: gid, X: 51, voyage: c.World.BoatVoyage}
		rt.crossPlank(testDivision, c, 0)
		if c.World.BoatMooring == nil || simulation.WorldDistance2D(missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{}), simulation.MarinaPoint(int(slot)-1, true)) > 0.01 {
			t.Fatalf("wrong landing for berth %d", slot)
		}
	}
	clock.now = clock.now.Add(130000000000)
	f.updated = clock.now.UnixMilli()
	if ask(captains[10]) != 0 {
		t.Fatal("forgot parked hull")
	}
	for slot, c := range held {
		rt.crossPlank(testDivision, c, enterworld.ObjectIDForCharacter(c))
		if c.World.BoatMooring != nil || simulation.BerthIndex(missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{})) != int(slot)-1 {
			t.Fatalf("wrong reboarding for berth %d", slot)
		}
	}
	delete(f.captains, enterworld.ObjectIDForCharacter(held[8]))
	// The vacated opposite slot is still behind three occupied hulls.
	if ask(captains[10]) != 0 {
		t.Fatal("sent captain through occupied outer channel")
	}
	delete(f.captains, enterworld.ObjectIDForCharacter(held[10]))
	if ask(captains[10]) != 10 {
		t.Fatal("missing released berth")
	}
}

func TestMarinaSweptHull(t *testing.T) {
	rt, _ := newTestRuntime(rebirthTestCharacter(20, 100), testItems())
	p := simulation.MarinaPoint(4, false)
	rt.fleet(testDivision).traffic.Store(&[]harbourShip{{gid: 23, pose: p, moored: true}})
	clear := func(gid uint32, a, b simulation.Spawn) bool { return rt.ClearBerthLane(testDivision, gid, a, b) }
	a, b := simulation.MarinaPoint(2, false), simulation.MarinaPoint(5, false)
	if clear(17, a, b) || clear(17, b, a) {
		t.Fatal("sailed through occupied berth 5")
	}
	if !clear(17, simulation.MarinaPoint(6, false), simulation.MarinaPoint(9, false)) {
		t.Fatal("parallel lane blocked")
	}
	if !clear(23, simulation.MarinaPoint(4, false), b) {
		t.Fatal("owner unable to depart")
	}
	if clear(17, b, simulation.MarinaPoint(4, false)) {
		t.Fatal("manual click allowed duplicate parking")
	}
}

func TestMarinaCrossing(t *testing.T) {
	a, b := simulation.MarinaPoint(2, false), simulation.MarinaPoint(5, false)
	c, d := simulation.MarinaPoint(4, false), simulation.MarinaPoint(8, false)
	c.X += 250
	c.Z -= 250
	along, across := sweptHull(a, b), sweptHull(c, d)
	if !along.overlaps(across) || !across.overlaps(along) {
		t.Fatal("crossing routes admitted together")
	}
	if along.overlaps(sweptHull(d, d)) {
		t.Fatal("crossing did not reopen")
	}
}

func TestMarinaMixedTraffic(t *testing.T) {
	// Departures 1, 2, 3, 5 and 6 are still at the quays. Do not send
	// the second west-bank arrival across the eastern inbound lane.
	rt, clock := newTestRuntime(rebirthTestCharacter(20, 100), testItems())
	f := rt.fleet(testDivision)
	f.captains = make(map[uint32]*enterworld.Character)
	f.updated = clock.now.UnixMilli()
	for i, slot := range []int{1, 2, 3, 5, 6, 4, 8, 7, 9, 10} {
		c := rebirthTestCharacter(20, 100)
		c.ID = int64(i + 1)
		c.Name = fmt.Sprintf("Mixed%d", i)
		c.World.BoatDock = c.World.Spawn
		c.World.BoatVoyage = int64(i + 1)
		p := simulation.MarinaPoint(slot-1, false)
		if i >= 5 {
			// Place the arrivals beyond the outer berth on their own bank.
			p = simulation.MarinaPoint(9, false)
			if i < 7 {
				p = simulation.MarinaPoint(7, false)
				p.X -= 350
				p.Z -= 350
			} else {
				p.X += 320
				p.Z += 320
			}
		}
		c.World.Spawn = worldSpawnFromMission(p)
		f.captains[enterworld.ObjectIDForCharacter(c)] = c
		if i >= 5 {
			result := rt.requestBerth(testDivision, c, 1)
			if len(result.Frames) != 1 || int(result.Frames[0].Payload[4]) != slot {
				t.Fatalf("arrival %d expected berth %d, got %v", i-4, slot, result.Frames)
			}
		}
	}
}

func TestMarinaLeaseCannotBeExtended(t *testing.T) {
	c := rebirthTestCharacter(20, 100)
	rt, clock := newTestRuntime(c, testItems())
	p := simulation.MarinaPoint(0, false)
	p.X += 120
	c.World.BoatDock = c.World.Spawn
	c.World.BoatVoyage = clock.now.UnixMilli()
	c.World.Spawn = worldSpawnFromMission(p)
	f := rt.fleet(testDivision)
	f.captains = map[uint32]*enterworld.Character{enterworld.ObjectIDForCharacter(c): c}
	ask := func() byte {
		f.updated = clock.now.UnixMilli()
		res := rt.requestBerth(testDivision, c, 1)
		if len(res.Frames) != 1 {
			t.Fatal("missing berth reply")
		}
		return res.Frames[0].Payload[4]
	}
	slot := ask()
	clock.now = clock.now.Add(80 * time.Second)
	if slot == 0 || ask() != slot {
		t.Fatal("lost original claim")
	}
	clock.now = clock.now.Add(11 * time.Second)
	if ask() != 0 {
		t.Fatal("repeat extended lease")
	}
	clock.now = clock.now.Add(30 * time.Second)
	if ask() == 0 {
		t.Fatal("claim still blocked after cooldown")
	}
}

func TestBoatResumeAfterDisconnect(t *testing.T) {
	for _, wet := range []bool{true, false} {
		c := rebirthTestCharacter(20, 100)
		c.ID = 1
		rt, clock := newTestRuntime(c, testItems())
		rt.BoatSurface = func(simulation.Spawn) (float64, bool) { return 50, wet }
		c.World.BoatDock = c.World.Spawn
		c.World.BoatOwned = true
		c.World.BoatVoyage = clock.now.UnixMilli()
		pos := simulation.MarinaPoint(0, false)
		c.World.Spawn = worldSpawnFromMission(pos)
		if wet {
			rt.holdSavedBerth(testDivision, c, clock.now.UnixMilli())
			f := rt.fleet(testDivision)
			if !rt.occupiedBerths(testDivision, f, 0, clock.now.UnixMilli())[0] {
				t.Fatal("disconnected hull lost berth immediately")
			}
			clock.now = clock.now.Add(46 * time.Second)
			if rt.occupiedBerths(testDivision, f, 0, clock.now.UnixMilli())[0] {
				t.Fatal("stale disconnect hold")
			}
			f.reservations[0] = reservation{captain: 12345, launch: true, until: clock.now.UnixMilli() + 1000}
			pos = simulation.MarinaPoint(0, true)
		}
		rt.resumeVoyage(testDivision, c)
		if c.World.BoatDock != nil || !c.World.BoatOwned || simulation.WorldDistance2D(missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{}), pos) > .01 {
			t.Fatalf("invalid resume (wet=%v)", wet)
		}
	}
}

// Ten captains remaining at the wheel cannot hold all slips indefinitely.
// Each client gets a same-world transfer, followed by an empty fleet view.
func TestMarinaFullOccupiedHarbourReleases(t *testing.T) {
	var players []*enterworld.Character
	var views []simulation.SessionView
	for i := range simulation.Berths {
		c := rebirthTestCharacter(20, 100)
		c.ID = int64(2*i + 1)
		c.Name = fmt.Sprintf("Docked%d", i)
		c.World.BoatOwned = true
		c.World.BoatDock = c.World.Spawn
		c.World.BoatVoyage = int64(i + 1)
		c.World.Spawn = worldSpawnFromMission(simulation.MarinaPoint(i, false))
		rider := rebirthTestCharacter(20, 100)
		rider.ID = c.ID + 1
		rider.Name = fmt.Sprintf("Rider%d", i)
		rider.World.BoatOwned = false
		rider.World.BoatCaptain = enterworld.ObjectIDForCharacter(c)
		rider.World.BoatVoyage = c.World.BoatVoyage
		rider.World.BoatDock = c.World.BoatDock
		rider.World.Spawn = c.World.Spawn
		players = append(players, c, rider)
	}
	for _, c := range players {
		views = append(views, simulation.SessionView{DivisionID: testDivision, WorldInstance: domain.DefaultWorldInstance, CharacterID: c.ID, World: simulation.SeedWorldState(c)})
	}
	rt, clock := newTestRuntime(players[0], testItems())
	rt.BoatSurface = func(simulation.Spawn) (float64, bool) { return 50, true }
	rt.deps.(*enterworld.Deps).Characters = enterworld.StaticCharacterSource{testDivision: players}
	tick := func() []simulation.DivisionFrames { return rt.AdvanceBoats(testDivision, clock.NowMs(), views) }
	tick()
	f := rt.fleet(testDivision)
	clock.now = clock.now.Add(time.Hour - time.Millisecond)
	tick()
	if len(f.captains) != 10 {
		t.Fatal("berth released too early")
	}
	clock.now = clock.now.Add(time.Millisecond)
	rows := tick()
	if len(f.captains) != 0 || len(*f.traffic.Load()) != 0 {
		t.Fatal("expired hulls still block fairway")
	}
	landed := map[int64]int{}
	for _, row := range rows {
		if len(row.Frames) > 0 && row.Frames[0].Opcode == passengerOpcode {
			landed[row.OnlyCharacterID]++
		}
	}
	taken := rt.occupiedBerths(testDivision, f, 0, clock.NowMs())
	for n, c := range players {
		i := n / 2
		if taken[i] || landed[c.ID] != 1 || c.World.BoatDock != nil || c.World.BoatOwned != (n%2 == 0) {
			t.Fatalf("berth %d transfer failed", i)
		}
		got := missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{})
		x, z := simulation.InnLocal(got)
		b := simulation.Berths[i]
		for _, prev := range players[:n] {
			if simulation.WorldDistance2D(got, missionSpawnFromWorld(prev.World.Spawn, simulation.Spawn{})) < 20 {
				t.Fatalf("%s overlaps %s", c.Name, prev.Name)
			}
		}
		if !simulation.Quay(x, z) || x < b.X-6 || x > b.X+6 || z < b.Z-35 || z > b.Z-25 || got.Y != 78 {
			t.Fatalf("wrong landing for berth %d: %v", i, got)
		}
	}
}

func TestBerthStayFollowsParkingNotPassengers(t *testing.T) {
	f := new(boatFleet)
	f.observeBerth(1, 2, 0, 100, false)
	f.observeBerth(1, 2, 0, 900, false)
	if f.stays[0].until != 100+voyageHourMs {
		t.Fatal("stationary ship renewed its berth")
	}
	f.observeBerth(1, 2, -1, 1000, true)
	if f.stays[0].captain != 0 {
		t.Fatal("sailing did not vacate berth")
	}
	f.observeBerth(1, 2, 0, 3000, false)
	if f.stays[0].until != 3000+voyageHourMs {
		t.Fatal("returning ship lost parking time")
	}
}

func TestBoatResumeOldVoyageAtNewMooring(t *testing.T) {
	captain := rebirthTestCharacter(20, 100)
	captain.ID = 1
	rider := rebirthTestCharacter(20, 100)
	rider.ID = 2
	rider.Name = "Shipmate"
	rt, clock := newTestRuntime(captain, testItems())
	rt.BoatSurface = func(p simulation.Spawn) (float64, bool) { return 50, simulation.BerthIndex(p) >= 0 }
	rt.deps.(*enterworld.Deps).Characters = enterworld.StaticCharacterSource{testDivision: {captain, rider}}
	gid := enterworld.ObjectIDForCharacter(captain)
	captain.World.BoatDock = captain.World.Spawn
	captain.World.BoatMooring = worldSpawnFromMission(simulation.MarinaPoint(0, false))
	captain.World.Spawn = worldSpawnFromMission(gullPlank)
	captain.World.BoatVoyage = clock.now.Add(-59 * time.Minute).UnixMilli()
	rider.World.BoatDock = rider.World.Spawn
	rider.World.Spawn = captain.World.BoatMooring
	rider.World.BoatCaptain = gid
	rider.World.BoatVoyage = captain.World.BoatVoyage
	tick := func(players ...*enterworld.Character) {
		var views []simulation.SessionView
		for _, p := range players {
			views = append(views, simulation.SessionView{DivisionID: testDivision, WorldInstance: domain.DefaultWorldInstance, CharacterID: p.ID, World: simulation.SeedWorldState(p)})
		}
		rt.AdvanceBoats(testDivision, clock.NowMs(), views)
	}
	tick(captain, rider)
	until := rt.fleet(testDivision).stays[0].until
	clock.now = clock.now.Add(2 * time.Minute)
	tick(rider)
	clock.now = clock.now.Add(time.Second)
	rt.resumeVoyage(testDivision, captain)
	tick(captain, rider)
	clock.now = clock.now.Add(6 * time.Second)
	tick(captain, rider)
	if captain.World.BoatMooring == nil || rider.World.BoatCaptain != gid || rt.fleet(testDivision).stays[0].until != until {
		t.Fatal("captain reconnect ended an occupied voyage or reset its parking deadline")
	}
	tick(captain)
	if captain.World.BoatDock != nil {
		t.Fatal("empty expired voyage survived")
	}
}

func TestMarinaPartialLandingRetriesOnlyRemainingCrew(t *testing.T) {
	captain := rebirthTestCharacter(20, 100)
	captain.ID = 1
	rt, clock := newTestRuntime(captain, testItems())
	gid := enterworld.ObjectIDForCharacter(captain)
	now := clock.NowMs()
	hull := simulation.MarinaPoint(0, false)
	captain.World.BoatDock = captain.World.Spawn
	captain.World.Spawn = worldSpawnFromMission(hull)
	captain.World.BoatVoyage = now - voyageHourMs
	rider := rebirthTestCharacter(20, 100)
	rider.Name = "Shipmate"
	rider.ID = 2
	rider.World.BoatDock = rider.World.Spawn
	rider.World.Spawn = worldSpawnFromMission(hull)
	rider.World.BoatCaptain = gid
	rider.World.BoatVoyage = captain.World.BoatVoyage
	rid := enterworld.ObjectIDForCharacter(rider)
	rt.deps.(*enterworld.Deps).Characters = enterworld.StaticCharacterSource{testDivision: {captain, rider}}
	f := rt.fleet(testDivision)
	f.captains = map[uint32]*enterworld.Character{gid: captain}
	f.stays[0] = berthStay{gid, captain.World.BoatVoyage, now}
	ships := map[uint32]*visibleBoat{gid: {GID: gid, Pose: hull, Crew: []deckStep{{GID: gid}, {GID: rid}}}}
	online := map[uint32]*enterworld.Character{gid: captain, rid: rider}
	poses := map[uint32]simulation.Spawn{gid: hull, rid: hull}
	for i := uint32(1); i <= 100; i++ {
		spot, ok := simulation.FreeQuaySpot(0, poses)
		if !ok {
			break
		}
		poses[i] = spot
	}
	delete(poses, 1)
	release := func() []simulation.DivisionFrames {
		return rt.releaseOverdueBerths(testDivision, now, f, ships, online, poses, nil)
	}
	first := release()
	if len(first) != 2 || first[0].OnlyCharacterID != rider.ID || aboardShip(rider) || !aboardShip(captain) || ships[gid] == nil || len(ships[gid].Crew) != 1 {
		t.Fatal("only the passenger should land")
	}
	if len(release()) != 0 || ships[gid] == nil {
		t.Fatal("occupied dock spot reused")
	}
	delete(poses, 2)
	last := release()
	if len(last) != 2 || last[0].OnlyCharacterID != captain.ID || aboardShip(captain) || ships[gid] != nil || len(release()) != 0 {
		t.Fatal("failed to release exactly once")
	}
}
