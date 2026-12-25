/*
===========================================================================

temple_sanctum_test.go - the sanctum gates open, chain and close on the
shard's schedule

===========================================================================
*/

package action

import (
	"bytes"
	"errors"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
)

var (
	sanctumTestZone = time.FixedZone("shard", 0)
	// The Haroeris & Seth window that starts at 03:00 opens its gates at
	// 03:30 and ends at 05:00.
	sanctumTestWindow = time.Date(2026, 11, 24, 3, 0, 0, 0, sanctumTestZone)
	sanctumTestOpen   = sanctumTestWindow.Add(pharaohtemple.OpenAfter)
	sanctumTestEnd    = sanctumTestWindow.Add(2 * time.Hour)
	// A point inside the Temple, away from every gate.
	sanctumTestTemple = simulation.Spawn{RegionID: pharaohtemple.TempleRegionID, X: 100, Y: 41, Z: 100}
)

/*
================
sanctumFixture

A runtime with the sanctums on, both teleporter buildings in the
catalogue, the clock just before the Haroeris & Seth open and one
character standing in the Temple.
================
*/
func sanctumFixture(t *testing.T) (*Runtime, *fakeClock, *rocTestMonsters, *enterworld.Character) {
	t.Helper()
	c := instanceWorldTestCharacter(61, "Pilgrim")
	rt, clock := newInstanceWorldRuntime(t, c)
	rt.portals = &portalCatalog{teleporters: map[string]*questGateBuilding{
		pharaohtemple.TempleTeleporter: {code: pharaohtemple.TempleTeleporter, ref: 27760, tid: 0x130, height: 90, radius: 40},
		pharaohtemple.SethTeleporter:   {code: pharaohtemple.SethTeleporter, ref: 27759, tid: 0x130, height: 90, radius: 40},
	}}
	admitInstanceWorldCharacter(t, rt, c, 1, sanctumTestTemple)
	rt.ConfigureTempleSanctums(true)
	monsters := &rocTestMonsters{spawned: map[uint32]simulation.QuestMonsterSpawn{}, alive: map[uint32]bool{}}
	rt.sanctums.loc = sanctumTestZone
	rt.sanctums.spawn = monsters.spawn
	rt.sanctums.alive = func(_ string, gid uint32) bool { return monsters.alive[gid] }
	rt.sanctums.openKeeper = monsters.openKeeper
	rt.sanctums.closeKeeper = monsters.closeKeeper
	rt.sanctums.retireActor = monsters.retireActor
	clock.now = sanctumTestOpen.Add(-time.Second)
	return rt, clock, monsters, c
}

/*
================
sanctumGates

The Haroeris & Seth pair's gates standing in the division's open world,
by building code. The windows overlap (Anubis & Isis runs to 03:30), so
a gate counts only when it stands on one of this pair's gate points.
================
*/
func sanctumGates(rt *Runtime, division string) map[string][]simulation.NpcDef {
	points := map[simulation.Spawn]bool{}
	for _, sanctum := range pharaohtemple.Sanctums() {
		if sanctum.Schedule == pharaohtemple.ScheduleHaroerisSeth {
			points[sanctumSpawn(sanctum.Enter)] = true
			points[sanctumSpawn(sanctum.Leave)] = true
		}
	}
	out := map[string][]simulation.NpcDef{}
	for _, def := range rt.QuestGateNpcs(division, domain.DefaultWorldInstance) {
		if points[def.Spawn] {
			out[def.Codename] = append(out[def.Codename], def)
		}
	}
	return out
}

/*
================
TestOverlappingWindowsKeepTheirOwnGates

At 03:29 the Anubis & Isis pair (01:30-03:30) still stands its four
gates while the Haroeris & Seth pair waits for its open; at 03:30 the
first pair closes as the second opens with Haroeris's two gates and
Seth's leave gate.
================
*/
func TestOverlappingWindowsKeepTheirOwnGates(t *testing.T) {
	rt, clock, _, _ := sanctumFixture(t)
	sanctumTick(rt, clock)
	if all := rt.QuestGateNpcs(testDivision, domain.DefaultWorldInstance); len(all) != 4 {
		t.Fatalf("%d gates at 03:29, want Anubis's and Isis's four", len(all))
	}
	clock.now = sanctumTestOpen
	sanctumTick(rt, clock)
	if all := rt.QuestGateNpcs(testDivision, domain.DefaultWorldInstance); len(all) != 3 || len(sanctumGates(rt, testDivision)) != 1 {
		t.Fatalf("%d gates at 03:30, want Haroeris's two and Seth's leave gate alone", len(all))
	}
}

/*
================
sanctumTick
================
*/
func sanctumTick(rt *Runtime, clock *fakeClock) {
	rt.advanceTempleSanctums(clock.now.UnixMilli())
}

/*
================
rocTestMonsters keeper seams

The sanctum runtime activates and closes each keeper's nest through the
monster state; these record those calls for the action tests.
================
*/
func (m *rocTestMonsters) openKeeper(_ simulation.WorldPopulation, codename string, region uint16, _ int64) (int, bool) {
	if m.openedKeepers == nil {
		m.openedKeepers = map[string]int{}
	}
	if m.keeperRegions == nil {
		m.keeperRegions = map[string]uint16{}
	}
	m.openedKeepers[codename]++
	m.keeperRegions[codename] = region
	placed := 1
	if m.keeperPlaced != nil {
		if value, ok := m.keeperPlaced[codename]; ok {
			placed = value
		}
	}
	return placed, true
}

func (m *rocTestMonsters) closeKeeper(_ simulation.WorldPopulation, codename string, _ uint16, _ int64) bool {
	if m.closedKeepers == nil {
		m.closedKeepers = map[string]int{}
	}
	m.closedKeepers[codename]++
	return true
}

func (m *rocTestMonsters) retireActor(_ simulation.WorldPopulation, gid uint32) bool {
	m.retired = append(m.retired, gid)
	return true
}

/*
================
TestSanctumGatesOpenHalfAnHourIntoTheWindow

Nothing stands during the notice half hour. At the open, Haroeris's
enter gate stands in the Temple and his leave gate in his sanctum (with
Seth's leave gate in Seth's), Haroeris spawns once at the wave's point for the rest of the window, and
no other pair's gate stands. Another division sees none of it.
================
*/
func TestSanctumGatesOpenHalfAnHourIntoTheWindow(t *testing.T) {
	rt, clock, monsters, _ := sanctumFixture(t)
	sanctumTick(rt, clock)
	if gates := sanctumGates(rt, testDivision); len(gates) != 0 {
		t.Fatalf("gates before the open: %v", gates)
	}
	clock.now = sanctumTestOpen
	sanctumTick(rt, clock)
	sanctumTick(rt, clock)
	gates := sanctumGates(rt, testDivision)
	temple := gates[pharaohtemple.TempleTeleporter]
	if len(temple) != 3 || len(gates[pharaohtemple.SethTeleporter]) != 0 {
		t.Fatalf("at the open: %d temple gates, %d Seth gates, want 3 and 0", len(temple), len(gates[pharaohtemple.SethTeleporter]))
	}
	regions := map[uint16]bool{}
	for _, def := range temple {
		regions[def.Spawn.RegionID] = true
	}
	if !regions[pharaohtemple.TempleRegionID] || !regions[0x800E] {
		t.Fatalf("gates stand in %v, want the Temple and Haroeris's sanctum", regions)
	}
	if monsters.count(haroerisCodename) != 1 {
		t.Fatalf("%d Haroeris spawns, want once", monsters.count(haroerisCodename))
	}
	haroeris := monsters.spawned[monsters.gidOf(haroerisCodename)]
	if haroeris.Position != haroerisSpawn || !haroeris.FixedPosition || !haroeris.Aggressive {
		t.Fatalf("Haroeris at %+v (fixed %v, aggressive %v), want %+v, fixed and aggressive",
			haroeris.Position, haroeris.FixedPosition, haroeris.Aggressive, haroerisSpawn)
	}
	if want := sanctumTestEnd.Sub(sanctumTestOpen).Milliseconds(); haroeris.LifetimeMs != want {
		t.Fatalf("Haroeris lives %d ms, want the window's rest %d", haroeris.LifetimeMs, want)
	}
	if other := rt.QuestGateNpcs("another-division", domain.DefaultWorldInstance); len(other) != 0 {
		t.Fatalf("another division sees %v", other)
	}
}

/*
================
TestSethOpensWhenHaroerisDies

Seth's enter gate (his own teleporter, in Haroeris's sanctum) stands on
the tick after Haroeris dies, once; Seth's leave gate stands from the
open, so a restart that brings Haroeris back shuts no one in with Seth.
================
*/
func TestSethOpensWhenHaroerisDies(t *testing.T) {
	rt, clock, monsters, _ := sanctumFixture(t)
	clock.now = sanctumTestOpen
	sanctumTick(rt, clock)
	clock.now = clock.now.Add(time.Minute)
	sanctumTick(rt, clock)
	if seth := sanctumGates(rt, testDivision)[pharaohtemple.SethTeleporter]; len(seth) != 0 {
		t.Fatal("Seth's gate stands while Haroeris lives")
	}
	if leave := gateAt(rt, sanctumOf(t, "GROUP_TEMPLE_SETH").Leave); leave.gid == 0 {
		t.Fatal("Seth's leave gate does not stand while Haroeris lives")
	}
	monsters.alive[monsters.gidOf(haroerisCodename)] = false
	sanctumTick(rt, clock)
	sanctumTick(rt, clock)
	gates := sanctumGates(rt, testDivision)
	seth := gates[pharaohtemple.SethTeleporter]
	if len(seth) != 1 || seth[0].Spawn.RegionID != 0x800E || seth[0].Spawn.X != 9384 {
		t.Fatalf("Seth gates %+v, want one at (9384, 102, 23) in 0x800E", seth)
	}
	if len(gates[pharaohtemple.TempleTeleporter]) != 3 {
		t.Fatalf("%d temple gates, want Haroeris's two and Seth's leave gate", len(gates[pharaohtemple.TempleTeleporter]))
	}
}

/*
================
TestSanctumGateTravelsToItsTarget

The Temple-side gate moves the selecting character into Haroeris's
sanctum, to the enter target the group config names.
================
*/
func TestSanctumGateTravelsToItsTarget(t *testing.T) {
	rt, clock, _, c := sanctumFixture(t)
	clock.now = sanctumTestOpen
	sanctumTick(rt, clock)
	var gid uint32
	for _, def := range sanctumGates(rt, testDivision)[pharaohtemple.TempleTeleporter] {
		if def.Spawn.RegionID == pharaohtemple.TempleRegionID {
			gid = def.ObjectID
		}
	}
	key := simulation.WorldKey(testDivision, c.Name)
	rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
		w.Spawn = simulation.Spawn{RegionID: pharaohtemple.TempleRegionID, X: 7770, Y: 112, Z: 26}
	})
	rt.Selected.Set(testDivision, c.Name, gid)
	out := questGateTravel(rt, c, gid, 0)
	if len(out.Frames) > 0 && bytes.Equal(out.Frames[0].Payload, portalFailure(errCodeGateMoveFailed).Frames[0].Payload) {
		t.Fatal("the gate refused the move")
	}
	if pose := rt.liveSpawn(key, c, 0); pose.RegionID != 0x800E || pose.X != 8240 || pose.Z != 37 {
		t.Fatalf("arrived at %+v, want (8240, 102, 37) in 0x800E", pose)
	}
}

/*
================
TestSanctumCloseTakesTheGatesDownAndEmptiesTheSanctums

At the window's end every gate of the pair comes down and a character
still in Seth's sanctum leaves to its leave target in the Temple; one
standing in the Temple stays where it is.
================
*/
func TestSanctumCloseTakesTheGatesDownAndEmptiesTheSanctums(t *testing.T) {
	rt, clock, monsters, c := sanctumFixture(t)
	clock.now = sanctumTestOpen
	sanctumTick(rt, clock)
	monsters.alive[monsters.gidOf(haroerisCodename)] = false
	sanctumTick(rt, clock)
	key := simulation.WorldKey(testDivision, c.Name)
	rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
		w.Spawn = simulation.Spawn{RegionID: 0x800F, X: 4, Y: -143, Z: -815}
	})
	clock.now = sanctumTestEnd
	sanctumTick(rt, clock)
	if gates := sanctumGates(rt, testDivision); len(gates) != 0 {
		t.Fatalf("gates after the close: %v", gates)
	}
	if pose := rt.liveSpawn(key, c, 0); pose.RegionID != pharaohtemple.TempleRegionID || pose.X != 7696 || pose.Z != 26 {
		t.Fatalf("after the close at %+v, want Seth's leave target (7696, 112, 26) in the Temple", pose)
	}
	rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
		w.Spawn = sanctumTestTemple
	})
	clock.now = sanctumTestEnd.Add(time.Minute)
	sanctumTick(rt, clock)
	if pose := rt.liveSpawn(key, c, 0); pose != sanctumTestTemple {
		t.Fatalf("a character in the Temple moved to %+v", pose)
	}
}

/*
================
TestSanctumsOffStandNothing

With the temple off no gate ever stands and nothing spawns.
================
*/
func TestSanctumsOffStandNothing(t *testing.T) {
	rt, clock, monsters, _ := sanctumFixture(t)
	rt.ConfigureTempleSanctums(false)
	clock.now = sanctumTestOpen
	sanctumTick(rt, clock)
	if gates := sanctumGates(rt, testDivision); len(gates) != 0 || len(monsters.spawned) != 0 || len(monsters.openedKeepers) != 0 {
		t.Fatalf("temple off: gates %v, %d spawns, %v keepers", gates, len(monsters.spawned), monsters.openedKeepers)
	}
}

/*
================
TestSanctumGateOpenOpensTempleReputationPeriod

Ten minutes into the Haroeris & Seth window its totals are still kept
and its state is 0; when its gates open at 03:30 the Haroeris state is
computed from those totals and they reset. The Anubis window ends at
03:30, so awards made after its own gate open keep their totals while
its state returns to 0. A second tick in the same window does not reset
the new Haroeris totals again; the next Haroeris gate open at 13:00
computes from them.
================
*/
func TestSanctumGateOpenOpensTempleReputationPeriod(t *testing.T) {
	rt, clock, _, _ := sanctumFixture(t)
	rt.ConfigureTempleReputation(true, nil, nil)
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideTraderHunter, 100); err != nil {
		t.Fatal(err)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideRobber, 500); err != nil {
		t.Fatal(err)
	}
	clock.now = sanctumTestWindow.Add(10 * time.Minute)
	sanctumTick(rt, clock)
	beforeOpen := rt.TempleReputationSnapshot(testDivision)
	if beforeOpen.Haroeris.State != pharaohtemple.EntranceNone || beforeOpen.Haroeris.Hunter != 100 || beforeOpen.Haroeris.Robber != 500 {
		t.Fatalf("Haroeris before the gate open = %+v, want kept totals 100/500 and state 0", beforeOpen.Haroeris)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaAnubis, pharaohtemple.SideTraderHunter, 400); err != nil {
		t.Fatal(err)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaAnubis, pharaohtemple.SideRobber, 300); err != nil {
		t.Fatal(err)
	}
	clock.now = sanctumTestOpen
	sanctumTick(rt, clock)
	snapshot := rt.TempleReputationSnapshot(testDivision)
	if snapshot.Anubis.State != pharaohtemple.EntranceNone || snapshot.Anubis.Hunter != 400 || snapshot.Anubis.Robber != 300 {
		t.Fatalf("Anubis at Haroeris gate open = %+v, want untouched totals 400/300 and state 0", snapshot.Anubis)
	}
	if snapshot.Haroeris.State != pharaohtemple.EntranceThief || snapshot.Haroeris.Hunter != 0 || snapshot.Haroeris.Robber != 0 {
		t.Fatalf("Haroeris at gate open = %+v, want state 2 and zero totals", snapshot.Haroeris)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideTraderHunter, 200); err != nil {
		t.Fatal(err)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideRobber, 100); err != nil {
		t.Fatal(err)
	}
	clock.now = clock.now.Add(time.Minute)
	sanctumTick(rt, clock)
	still := rt.TempleReputationSnapshot(testDivision).Haroeris
	if still.State != pharaohtemple.EntranceThief || still.Hunter != 200 || still.Robber != 100 {
		t.Fatalf("Haroeris later in the same window = %+v, want state 2 kept with totals 200/100", still)
	}
	clock.now = time.Date(2026, 11, 24, 13, 0, 0, 0, sanctumTestZone)
	sanctumTick(rt, clock)
	next := rt.TempleReputationSnapshot(testDivision).Haroeris
	if next.State != pharaohtemple.EntranceHunter || next.Hunter != 0 || next.Robber != 0 {
		t.Fatalf("Haroeris at next gate open = %+v, want state 1 and zero totals", next)
	}
}

/*
================
TestSanctumUnionNoticesCarryStateStampsAndClose

The union entrance notice (0x3058 kind 0x17) goes out once when the
pair's gates open, carrying the native pair byte, the computed state and
the area's two schedule stamps; the close at the window's end sends the
silent close (kind 0x19) with state 0 and resets the memory state byte.
Repeated ticks send neither again.
================
*/
func TestSanctumUnionNoticesCarryStateStampsAndClose(t *testing.T) {
	rt, clock, _, _ := sanctumFixture(t)
	rt.ConfigureTempleReputation(true, nil, nil)
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideTraderHunter, 200); err != nil {
		t.Fatal(err)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideRobber, 100); err != nil {
		t.Fatal(err)
	}
	clock.now = sanctumTestOpen
	frames := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli()))
	start, end := pharaohtemple.ReputationStamps(pharaohtemple.AreaHaroeris, clock.now, sanctumTestZone)
	want := []byte{0x17, pharaohtemple.UnionPairHaroeris, pharaohtemple.EntranceHunter}
	want = append(want, start[:]...)
	want = append(want, end[:]...)
	if len(frames) != 1 || frames[0].Opcode != 0x3058 || !bytes.Equal(frames[0].Payload, want) {
		t.Fatalf("at gate open: %v, want one union notice %v", frames, want)
	}
	if again := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli())); len(again) != 0 {
		t.Fatalf("repeated open tick: %v, want none", again)
	}
	clock.now = sanctumTestEnd
	frames = sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli()))
	wantClose := []byte{0x19, pharaohtemple.UnionPairHaroeris, pharaohtemple.EntranceNone}
	if len(frames) != 1 || frames[0].Opcode != 0x3058 || !bytes.Equal(frames[0].Payload, wantClose) {
		t.Fatalf("at window end: %v, want one close notice %v", frames, wantClose)
	}
	if state := rt.TempleReputationSnapshot(testDivision).Haroeris.State; state != pharaohtemple.EntranceNone {
		t.Fatalf("state after close = %d, want 0", state)
	}
	if again := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli())); len(again) != 0 {
		t.Fatalf("repeated close tick: %v, want none", again)
	}
}

/*
================
TestSanctumUnionNoticeSelkisStaysShowAll

Selkis & Neith has no association state: its open sends the union
notice with native pair 2 and Show all (3) and no schedule stamps.
================
*/
func TestSanctumUnionNoticeSelkisStaysShowAll(t *testing.T) {
	rt, clock, _, _ := sanctumFixture(t)
	clock.now = time.Date(2026, 11, 24, 0, 30, 0, 0, sanctumTestZone)
	frames := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli()))
	want := []byte{0x17, pharaohtemple.UnionPairSelkis, pharaohtemple.EntranceAll}
	if len(frames) != 1 || frames[0].Opcode != 0x3058 || !bytes.Equal(frames[0].Payload, want) {
		t.Fatalf("at Selkis open: %v, want one union notice %v", frames, want)
	}
	if again := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli())); len(again) != 0 {
		t.Fatalf("repeated Selkis tick: %v, want none", again)
	}
}

/*
================
TestSanctumRestartInsideOpenWindowSendsNoUnionNotice

A server rebuilt while the Haroeris gates are open keeps the saved
period start (the open already happened), stands its gates again for the
union that won that opening, and sends no second union notice.
================
*/
func TestSanctumRestartInsideOpenWindowSendsNoUnionNotice(t *testing.T) {
	saved := map[string]pharaohtemple.Standing{}
	load := func(division string) pharaohtemple.Standing { return saved[division] }
	save := func(division string, standing pharaohtemple.Standing) error {
		saved[division] = standing
		return nil
	}
	rt, clock, _, _ := sanctumFixture(t)
	rt.ConfigureTempleReputation(true, load, save)
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideTraderHunter, 200); err != nil {
		t.Fatal(err)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideRobber, 100); err != nil {
		t.Fatal(err)
	}
	clock.now = sanctumTestOpen
	if frames := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli())); len(frames) != 1 {
		t.Fatalf("first open: notices %v, want one union notice", frames)
	}
	restarted, clock2, _, _ := sanctumFixture(t)
	restarted.ConfigureTempleReputation(true, load, save)
	clock2.now = sanctumTestOpen.Add(40 * time.Minute)
	if frames := sanctumNotices(restarted.advanceTempleSanctums(clock2.now.UnixMilli())); len(frames) != 0 {
		t.Fatalf("restart inside open window: notices %v, want none", frames)
	}
	if gate := sanctumEnterGate(restarted); gate.union != pharaohtemple.EntranceHunter {
		t.Fatalf("restart enter gate = %+v, want the Hunter Guild's", gate)
	}
	if state := restarted.TempleReputationSnapshot(testDivision).Haroeris.State; state != pharaohtemple.EntranceHunter {
		t.Fatalf("restart state = %d, want the opening's 1", state)
	}
}

/*
================
TestSanctumLegacyWindowStartPeriodKeepsTotalsAndOpensNextWindow

A standing saved by main with the window-start period key (30 minutes
before the gate open) is the same window for the new open-time key: the
first tick after the update keeps the area's totals and sends no fresh
announcement, and the next distinct window still opens and announces
once.
================
*/
func TestSanctumLegacyWindowStartPeriodKeepsTotalsAndOpensNextWindow(t *testing.T) {
	saved := map[string]pharaohtemple.Standing{
		testDivision: {
			HaroerisTraderHunter:  200,
			HaroerisRobber:        100,
			HaroerisPeriodStartMs: sanctumTestWindow.UnixMilli(),
		},
	}
	load := func(division string) pharaohtemple.Standing { return saved[division] }
	save := func(division string, standing pharaohtemple.Standing) error {
		saved[division] = standing
		return nil
	}
	rt, clock, _, _ := sanctumFixture(t)
	rt.ConfigureTempleReputation(true, load, save)
	clock.now = sanctumTestOpen.Add(5 * time.Minute)
	if frames := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli())); len(frames) != 0 {
		t.Fatalf("legacy window start announced a fresh opening: %v", frames)
	}
	snapshot := rt.TempleReputationSnapshot(testDivision).Haroeris
	if snapshot.State != pharaohtemple.EntranceNone || snapshot.Hunter != 200 || snapshot.Robber != 100 {
		t.Fatalf("Haroeris after legacy update = %+v, want state 0 and kept totals 200/100", snapshot)
	}
	clock.now = sanctumTestEnd
	if frames := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli())); len(frames) != 1 || frames[0].Payload[0] != 0x19 {
		t.Fatalf("at legacy window close: %v, want one close notice", frames)
	}
	clock.now = sanctumTestWindow.Add(10 * time.Hour)
	frames := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli()))
	start, end := pharaohtemple.ReputationStamps(pharaohtemple.AreaHaroeris, clock.now, sanctumTestZone)
	want := []byte{0x17, pharaohtemple.UnionPairHaroeris, pharaohtemple.EntranceHunter}
	want = append(want, start[:]...)
	want = append(want, end[:]...)
	if len(frames) != 1 || frames[0].Opcode != 0x3058 || !bytes.Equal(frames[0].Payload, want) {
		t.Fatalf("next window open: %v, want one union notice %v", frames, want)
	}
	if got := saved[testDivision].HaroerisPeriodStartMs; got != clock.now.UnixMilli() {
		t.Fatalf("saved period start after next window = %d, want %d", got, clock.now.UnixMilli())
	}
	if again := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli())); len(again) != 0 {
		t.Fatalf("repeated next window tick: %v, want none", again)
	}
}

/*
================
TestSanctumFailedPeriodSaveAnnouncesOnRetry

A failed period save has decided no union, so the pair's gates wait; the
tick whose save succeeds computes the state, resets the totals, stands
the gates and sends the union notice once for both association areas.
Repeated ticks stay silent.
================
*/
func TestSanctumFailedPeriodSaveAnnouncesOnRetry(t *testing.T) {
	cases := []struct {
		name   string
		window time.Time
		area   pharaohtemple.Area
		pair   byte
	}{
		{"Anubis & Isis", time.Date(2026, 11, 24, 1, 30, 0, 0, sanctumTestZone), pharaohtemple.AreaAnubis, pharaohtemple.UnionPairAnubis},
		{"Haroeris & Seth", sanctumTestWindow, pharaohtemple.AreaHaroeris, pharaohtemple.UnionPairHaroeris},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			failure := errors.New("store closed")
			failPeriod := true
			saved := map[string]pharaohtemple.Standing{}
			load := func(division string) pharaohtemple.Standing { return saved[division] }
			save := func(division string, standing pharaohtemple.Standing) error {
				if failPeriod && standing.PeriodStart(tc.area) != 0 {
					return failure
				}
				saved[division] = standing
				return nil
			}
			rt, clock, _, _ := sanctumFixture(t)
			rt.ConfigureTempleReputation(true, load, save)
			if err := rt.AwardTempleReputation(testDivision, tc.area, pharaohtemple.SideTraderHunter, 200); err != nil {
				t.Fatal(err)
			}
			if err := rt.AwardTempleReputation(testDivision, tc.area, pharaohtemple.SideRobber, 100); err != nil {
				t.Fatal(err)
			}
			openAt := tc.window.Add(pharaohtemple.OpenAfter)
			clock.now = openAt
			if frames := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli())); len(frames) != 0 {
				t.Fatalf("failed save sent a notice: %v", frames)
			}
			if pair := rt.sanctums.divisions[testDivision].open[sanctumDefineOf(tc.area)]; pair != nil {
				t.Fatalf("failed save opened the pair: %+v", pair)
			}
			failPeriod = false
			clock.now = openAt.Add(time.Minute)
			frames := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli()))
			start, end := pharaohtemple.ReputationStamps(tc.area, clock.now, sanctumTestZone)
			want := []byte{0x17, tc.pair, pharaohtemple.EntranceHunter}
			want = append(want, start[:]...)
			want = append(want, end[:]...)
			if len(frames) != 1 || frames[0].Opcode != 0x3058 || !bytes.Equal(frames[0].Payload, want) {
				t.Fatalf("successful retry: %v, want one union notice %v", frames, want)
			}
			snapshot := rt.TempleReputationSnapshot(testDivision).Row(tc.area)
			if snapshot.State != pharaohtemple.EntranceHunter || snapshot.Hunter != 0 || snapshot.Robber != 0 {
				t.Fatalf("after successful retry = %+v, want state 1 and zero totals", snapshot)
			}
			if got := saved[testDivision].PeriodStart(tc.area); got != openAt.UnixMilli() {
				t.Fatalf("saved period start = %d, want %d", got, openAt.UnixMilli())
			}
			if pair := rt.sanctums.divisions[testDivision].open[sanctumDefineOf(tc.area)]; pair == nil {
				t.Fatal("the successful retry opened no pair")
			}
			clock.now = clock.now.Add(time.Minute)
			if again := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli())); len(again) != 0 {
				t.Fatalf("repeated tick after retry: %v, want none", again)
			}
		})
	}
}

/*
================
sanctumNotices

The event-notice frames one advance pass queued for the test division.
================
*/
func sanctumNotices(out []simulation.DivisionFrames) []simulation.Frame {
	var frames []simulation.Frame
	for _, division := range out {
		if division.DivisionID == testDivision {
			frames = append(frames, division.Frames...)
		}
	}
	return frames
}

/*
================
TestSanctumCountdownNoticesFollowTheNativeTimeline

A pair announces the minutes left until its gates open at the three
native instants (the window start, +20 and +25 minutes), once each, and
stays quiet once the gates have opened. The payload keeps the existing
0x3058 kind 0x18 (the port's countdown, compatible with the v1.150
client), the schedule-order pair byte and the minutes.
================
*/
func TestSanctumCountdownNoticesFollowTheNativeTimeline(t *testing.T) {
	rt, clock, _, _ := sanctumFixture(t)
	clock.now = sanctumTestWindow
	want := []struct {
		at      time.Duration
		minutes byte
	}{
		{0, 30},
		{1199 * time.Second, 0},
		{1200 * time.Second, 10},
		{1500 * time.Second, 5},
		{1500 * time.Second, 0},
		{1799 * time.Second, 0},
		{pharaohtemple.OpenAfter, 0},
	}
	for _, step := range want {
		clock.now = sanctumTestWindow.Add(step.at)
		frames := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli()))
		if step.minutes == 0 {
			if len(frames) != 0 {
				t.Fatalf("at +%v: notices %v, want none", step.at, frames)
			}
			continue
		}
		if len(frames) != 1 || frames[0].Opcode != 0x3058 {
			t.Fatalf("at +%v: %v, want one event notice", step.at, frames)
		}
		payload := frames[0].Payload
		if len(payload) != 3 || payload[0] != 0x18 || payload[1] != pharaohtemple.PairHaroerisSeth || payload[2] != step.minutes {
			t.Fatalf("at +%v: payload %v, want [0x18 %d %d]", step.at, payload, pharaohtemple.PairHaroerisSeth, step.minutes)
		}
	}
}

/*
================
TestSanctumCountdownNoticesUseTheTimeActuallyLeft

A fresh division that first ticks late in the window announces the time
actually left, rounded up, not the minutes of the offset it entered on:
+19 minutes reports 11 minutes, +29:59 reports 1 minute, and the exact
open reports nothing. Repeated ticks send nothing twice.
================
*/
func TestSanctumCountdownNoticesUseTheTimeActuallyLeft(t *testing.T) {
	cases := []struct {
		at      time.Duration
		minutes byte
	}{
		{19 * time.Minute, 11},
		{29*time.Minute + 59*time.Second, 1},
		{pharaohtemple.OpenAfter, 0},
	}
	for _, c := range cases {
		rt, clock, _, _ := sanctumFixture(t)
		clock.now = sanctumTestWindow.Add(c.at)
		frames := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli()))
		if c.minutes == 0 {
			if len(frames) != 0 {
				t.Fatalf("fresh at +%v: notices %v, want none", c.at, frames)
			}
		} else {
			if len(frames) != 1 || frames[0].Opcode != 0x3058 {
				t.Fatalf("fresh at +%v: %v, want one event notice", c.at, frames)
			}
			payload := frames[0].Payload
			if len(payload) != 3 || payload[0] != 0x18 || payload[1] != pharaohtemple.PairHaroerisSeth || payload[2] != c.minutes {
				t.Fatalf("fresh at +%v: payload %v, want [0x18 %d %d]", c.at, payload, pharaohtemple.PairHaroerisSeth, c.minutes)
			}
		}
		if again := sanctumNotices(rt.advanceTempleSanctums(clock.now.UnixMilli())); len(again) != 0 {
			t.Fatalf("fresh at +%v repeated: notices %v", c.at, again)
		}
	}
}

/*
================
TestSanctumKeepersOpenAndCloseWithTheirSanctum

Each opened pair activates its keeper nests at their authored regions
for the rest of the window, and the window's end closes them. No other
pair's keeper opens, and repeated ticks neither reopen nor reclose.
================
*/
func TestSanctumKeepersOpenAndCloseWithTheirSanctum(t *testing.T) {
	cases := []struct {
		name string
		at   time.Time
		end  time.Time
		want map[string]uint16
	}{
		{
			name: "Selkis & Neith",
			at:   time.Date(2026, 11, 24, 1, 0, 0, 0, sanctumTestZone),
			end:  time.Date(2026, 11, 24, 2, 0, 0, 0, sanctumTestZone),
			want: map[string]uint16{"MOB_SD_SELKIS": 0x800A, "MOB_SD_NEITH": 0x800B},
		},
		{
			name: "Anubis & Isis",
			at:   time.Date(2026, 11, 24, 2, 30, 0, 0, sanctumTestZone),
			end:  time.Date(2026, 11, 24, 3, 30, 0, 0, sanctumTestZone),
			want: map[string]uint16{"MOB_SD_ANUBIS": 0x800C, "MOB_SD_ISIS": 0x800D},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, clock, monsters, _ := sanctumFixture(t)
			clock.now = tc.at
			sanctumTick(rt, clock)
			if len(monsters.openedKeepers) != len(tc.want) {
				t.Fatalf("opened keepers = %v, want %v", monsters.openedKeepers, tc.want)
			}
			for codename, region := range tc.want {
				if monsters.openedKeepers[codename] != 1 {
					t.Fatalf("%s opened %d times, want 1", codename, monsters.openedKeepers[codename])
				}
				if monsters.keeperRegions[codename] != region {
					t.Fatalf("%s opened in %#x, want %#x", codename, monsters.keeperRegions[codename], region)
				}
			}
			if len(monsters.closedKeepers) != 0 || len(monsters.retired) != 0 {
				t.Fatalf("closed %v, retired %v before the window ended", monsters.closedKeepers, monsters.retired)
			}
			sanctumTick(rt, clock)
			for codename := range tc.want {
				if monsters.openedKeepers[codename] != 1 {
					t.Fatalf("repeated tick reopened %s: %d opens", codename, monsters.openedKeepers[codename])
				}
			}
			clock.now = tc.end
			sanctumTick(rt, clock)
			for codename := range tc.want {
				if monsters.closedKeepers[codename] != 1 {
					t.Fatalf("%s closed %d times at the window end, want 1", codename, monsters.closedKeepers[codename])
				}
			}
			sanctumTick(rt, clock)
			for codename := range tc.want {
				if monsters.closedKeepers[codename] != 1 {
					t.Fatalf("repeated close tick closed %s again: %d", codename, monsters.closedKeepers[codename])
				}
			}
		})
	}
}

/*
================
TestSanctumKeeperArmedWithNoKeeperStillCloses

An armed keeper nest with no keeper placed yet is still part of the
pair's window: it stays registered until the close parks it again.
================
*/
func TestSanctumKeeperArmedWithNoKeeperStillCloses(t *testing.T) {
	rt, clock, monsters, _ := sanctumFixture(t)
	monsters.keeperPlaced = map[string]int{"MOB_SD_SELKIS": 0, "MOB_SD_NEITH": 0}
	clock.now = time.Date(2026, 11, 24, 1, 0, 0, 0, sanctumTestZone)
	sanctumTick(rt, clock)
	if len(monsters.openedKeepers) != 2 {
		t.Fatalf("armed keeper nests = %v, want Selkis and Neith", monsters.openedKeepers)
	}
	if len(monsters.closedKeepers) != 0 {
		t.Fatalf("closed before the window ended: %v", monsters.closedKeepers)
	}
	clock.now = time.Date(2026, 11, 24, 2, 0, 0, 0, sanctumTestZone)
	sanctumTick(rt, clock)
	for _, codename := range []string{"MOB_SD_SELKIS", "MOB_SD_NEITH"} {
		if monsters.closedKeepers[codename] != 1 {
			t.Fatalf("%s closed %d times, want 1", codename, monsters.closedKeepers[codename])
		}
	}
}

/*
================
TestSanctumSethKeeperOpensAndClosesWithSethGate

Seth's keeper nest is not activated with the Haroeris window: it opens
with Seth's gate once Haroeris is dead. At the window's end the nest
closes and Haroeris leaves silently with it.
================
*/
func TestSanctumSethKeeperOpensAndClosesWithSethGate(t *testing.T) {
	rt, clock, monsters, _ := sanctumFixture(t)
	clock.now = sanctumTestOpen
	sanctumTick(rt, clock)
	if len(monsters.openedKeepers) != 0 {
		t.Fatalf("keepers opened with Haroeris: %v", monsters.openedKeepers)
	}
	monsters.alive[monsters.gidOf(haroerisCodename)] = false
	clock.now = sanctumTestOpen.Add(time.Minute)
	sanctumTick(rt, clock)
	if monsters.openedKeepers["MOB_SD_SETH"] != 1 || len(monsters.openedKeepers) != 1 {
		t.Fatalf("opened keepers after Haroeris died = %v, want Seth alone", monsters.openedKeepers)
	}
	if monsters.keeperRegions["MOB_SD_SETH"] != 0x800F {
		t.Fatalf("Seth opened in %#x, want 0x800F", monsters.keeperRegions["MOB_SD_SETH"])
	}
	haroeris := monsters.gidOf(haroerisCodename)
	if len(monsters.retired) != 0 {
		t.Fatalf("Haroeris retired before the window end: %v", monsters.retired)
	}
	clock.now = sanctumTestEnd
	sanctumTick(rt, clock)
	if monsters.closedKeepers["MOB_SD_SETH"] != 1 {
		t.Fatalf("Seth closed %d times at the window end, want 1", monsters.closedKeepers["MOB_SD_SETH"])
	}
	if len(monsters.retired) != 1 || monsters.retired[0] != haroeris {
		t.Fatalf("retired actors = %v, want Haroeris gid %d", monsters.retired, haroeris)
	}
}
