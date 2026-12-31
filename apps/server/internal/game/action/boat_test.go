/*
===========================================================================
boat_test.go - ferry transactions (port-only, not native)
===========================================================================
*/
package action

import (
	"bytes"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"testing"
	"time"
)

/*
================
TestBoatFerryTransaction
================
*/
func TestBoatFerryTransaction(t *testing.T) {
	rt, c, _, _ := returnFixture(t, 30000)
	c.Gold = testInt64(1000)
	dock := missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{})
	rt.NpcRoster = []simulation.NpcDef{{ObjectID: 2001, RefObjID: 2011, Codename: "NPC_CH_FERRY", TalkFlags: 0x80, AuthoredSpawn: true, Spawn: dock}}
	rt.NpcSpawn.Enabled = true
	rt.portals = &portalCatalog{sources: map[uint32]uint32{2011: 3}, destinations: map[uint32]portalDestination{3: {code: "GATE_NPC_CH_FERRY"}}}
	hire := wire.NewWriter(9).U32(2001).U8(2).U32(hireBoat).Payload()
	rt.Selected.Set(testDivision, c.Name, 2001)
	rt.HandlePortal(testDivision, c, hire)
	if *c.Gold != 1000 || c.World.BoatDock != nil {
		t.Fatal("disabled hire")
	}
	rt.BoatSurface = func(p simulation.Spawn) (float64, bool) { return dock.Y - 10, p.X > dock.X+20 }
	deps := rt.deps.(*enterworld.Deps)
	deps.BoatSurface = rt.BoatSurface
	rt.portals.links = map[[2]uint32]portalLink{{3, 4}: {}}
	rt.PrepareBoatLaunches()
	c.Gold = testInt64(499)
	rt.HandlePortal(testDivision, c, hire)
	if *c.Gold != 499 || c.World.BoatDock != nil {
		t.Fatal("insufficient funds admitted")
	}
	c.Gold = testInt64(1000)
	rt.deps = portalRejectEntry{deps}
	rt.HandlePortal(testDivision, c, hire)
	if *c.Gold != 1000 || c.World.BoatDock != nil || c.World.BoatOwned || *c.World.Spawn.X != dock.X {
		t.Fatal("failed entry charged or moved")
	}
	rt.deps = deps
	out := rt.HandlePortal(testDivision, c, hire)
	if !c.World.BoatOwned || *c.Gold != 500 || c.World.BoatDock == nil || *c.World.Spawn.Y != dock.Y-10 {
		t.Fatalf("hire failed: %+v", out.Frames[0])
	}
	// A fresh entry must not rescue a legitimate captain to land.
	deps.RelocateStrandedSpawn = func(p simulation.Spawn) (simulation.Spawn, bool, bool) { return dock, true, true }
	packets, ok := deps.ReentryPackets(testDivision, c.Name)
	if !ok || len(packets) < 2 || !bytes.Contains(packets[1].Payload, []byte(`"boatOwned":true`)) || !bytes.Contains(packets[1].Payload, []byte(`"boat":2`)) {
		t.Fatal("re-entry lost the rental")
	}
	deps.RelocateStrandedSpawn = nil
	rt.HandlePortal(testDivision, c, hire)
	if *c.Gold != 500 {
		t.Fatal("duplicate fare")
	}
	back := wire.NewWriter(9).U32(enterworld.ObjectIDForCharacter(c)).U8(2).U32(returnBoat).Payload()
	rt.HandlePortal(testDivision, c, back)
	if *c.Gold != 500 || c.World.BoatDock != nil || missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{}) != dock {
		t.Fatal("did not return to dock")
	}
	for _, ref := range []uint32{2119, 2056, 2120, 2011} {
		rt.NpcRoster[0].RefObjID = ref
		rt.portals.sources[ref] = 3
		rt.Selected.Set(testDivision, c.Name, 2001)
		c.Gold = testInt64(ownerFare)
		rt.HandlePortal(testDivision, c, hire)
		if c.World.BoatDock == nil || *c.Gold != 0 || !c.World.BoatOwned {
			t.Fatalf("owner launch failed at %d", ref)
		}
		rt.HandlePortal(testDivision, c, back)
		if c.World.BoatDock != nil || !c.World.BoatOwned {
			t.Fatal("lost ownership on return")
		}
	}
}

func TestBoatChinaLaunchSites(t *testing.T) {
	v := movement.NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t))
	rt := Runtime{BoatSurface: v.BoatSurface}
	for name, p := range map[string]simulation.Spawn{
		"NPC_CH_FERRY":  {RegionID: 24993, X: 362.3, Y: 72.5, Z: 1761.3},
		"NPC_CH_FERRY2": {RegionID: 24734, X: 330.3, Y: 61.9, Z: 1606.7},
		"NPC_WC_FERRY":  {RegionID: 25761, X: 513.2, Y: 89.6, Z: 1281.3},
		"NPC_WC_FERRY2": {RegionID: 25244, X: 919.7, Y: 69.4, Z: 366.9},
	} {
		if dest, ok := rt.boatLaunch(p); !ok {
			t.Errorf("no launch at %s", name)
		} else {
			t.Log(name, dest)
		}
	}
}

func TestHarbourmasterAndOccupiedExpiry(t *testing.T) {
	rt, c, clock, _ := returnFixture(t, 30000)
	c.ID = 1
	c.Gold = testInt64(1000)
	dock := missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{})
	rider := rebirthTestCharacter(20, 100)
	rider.Gold = testInt64(1000)
	rider.Name = "Shipmate"
	rider.ID = 2
	rider.World.Spawn = worldSpawnFromMission(gullPlank)
	deps := rt.deps.(*enterworld.Deps)
	deps.Characters = enterworld.StaticCharacterSource{testDivision: {c, rider}}
	rt.NpcRoster = []simulation.NpcDef{{ObjectID: harbourmaster, RefObjID: 2011, Codename: "NPC_TAVERN_LIN", TalkFlags: 2, AuthoredSpawn: true, Spawn: dock}}
	rt.NpcSpawn.Enabled = true
	rt.portals = &portalCatalog{sources: map[uint32]uint32{2011: 3}, destinations: map[uint32]portalDestination{3: {code: "GATE_NPC_CH_FERRY"}}}
	rt.BoatSurface = func(p simulation.Spawn) (float64, bool) { return 50, simulation.BerthIndex(p) >= 0 }
	deps.BoatSurface = rt.BoatSurface
	hire := wire.NewWriter(9).U32(harbourmaster).U8(2).U32(hireBoat).Payload()
	rt.HandlePortal(testDivision, c, hire)
	if *c.Gold != 1000 {
		t.Fatal("unselected hire")
	}
	rt.Selected.Set(testDivision, c.Name, harbourmaster)
	f := rt.fleet(testDivision)
	start := clock.now.UnixMilli()
	for i := range f.reservations {
		f.reservations[i] = reservation{captain: 999, until: start + 30000, launch: true}
	}
	rt.HandlePortal(testDivision, c, hire)
	if *c.Gold != 1000 || c.World.BoatDock != nil {
		t.Fatal("charged with full harbour")
	}
	f.reservations[0] = reservation{}
	rt.HandlePortal(testDivision, c, hire)
	if c.World.BoatVoyage != start || c.World.BoatOwned || *c.Gold != 500 || simulation.BerthIndex(missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{})) != 0 {
		t.Fatal("expected rental at berth one")
	}
	gid := enterworld.ObjectIDForCharacter(c)
	tick := func() {
		views := []simulation.SessionView{}
		for _, p := range []*enterworld.Character{c, rider} {
			views = append(views, simulation.SessionView{DivisionID: testDivision, WorldInstance: domain.DefaultWorldInstance, CharacterID: p.ID, World: simulation.SeedWorldState(p)})
		}
		rt.AdvanceBoats(testDivision, clock.now.UnixMilli(), views)
	}
	tick()
	f.steps[gid] = deckStep{GID: gid, X: 51, voyage: start}
	rt.crossPlank(testDivision, c, 0)
	if c.World.BoatMooring == nil {
		t.Fatal("captain did not disembark")
	}
	clock.now = clock.now.Add(time.Hour - time.Millisecond)
	tick()
	if c.World.BoatDock == nil {
		t.Fatal("early expiry")
	}
	rt.crossPlank(testDivision, rider, gid)
	if rider.World.BoatCaptain != gid {
		t.Fatal("gangway boarding failed")
	}
	clock.now = clock.now.Add(time.Millisecond)
	tick()
	if c.World.BoatDock == nil {
		t.Fatal("expired under passenger")
	}
	rt.crossPlank(testDivision, rider, 0)
	tick()
	if rider.World.BoatCaptain != 0 || c.World.BoatMooring != nil || c.World.BoatDock != nil || c.World.BoatVoyage != 0 || f.captains[gid] != nil || len(*f.traffic.Load()) != 0 {
		t.Fatal("empty expired ship still present")
	}
	if *c.Gold != 500 {
		t.Fatal("wrong fare")
	}
}

func TestBoatVoyageEndsOnTownArrival(t *testing.T) {
	setVoyage := func(c *enterworld.Character, captain uint32) {
		c.World.BoatOwned = true
		c.World.BoatDock = worldSpawnFromMission(simulation.ChinaStartProfile())
		c.World.BoatCaptain = captain
		c.World.BoatVoyage = 1234
		c.World.RebirthPoint = worldSpawnFromMission(simulation.EuropeStartProfile())
	}
	check := func(t *testing.T, c *enterworld.Character) {
		t.Helper()
		w := c.World
		if w.BoatDock != nil || w.BoatMooring != nil || w.BoatCaptain != 0 || w.BoatVoyage != 0 || !w.BoatOwned {
			t.Fatal("town arrival must clear the voyage and retain ownership")
		}
	}
	t.Run("passenger return scroll", func(t *testing.T) {
		rt, c, clock, _ := returnFixture(t, 5000)
		setVoyage(c, 42)
		useReturn(rt, c)
		if c.World.BoatCaptain != 42 || c.NativeTeleportMode == 0 {
			t.Fatal("casting must keep the passenger aboard until arrival")
		}
		clock.Advance(5 * time.Second)
		rt.TickHook()(clock.NowMs())
		rt.processReturnArrivals()
		check(t, c)
	})
	t.Run("captain town rebirth", func(t *testing.T) {
		c := rebirthTestCharacter(20, 0)
		setVoyage(c, 0)
		rt, _ := newTestRuntime(c, testItems())
		rt.HandleLocalRebirth(testDivision, c, []byte{1})
		check(t, c)
	})
}
