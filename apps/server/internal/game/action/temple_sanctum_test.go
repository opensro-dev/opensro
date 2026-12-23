/*
===========================================================================

temple_sanctum_test.go - the sanctum gates open, chain and close on the
shard's schedule

===========================================================================
*/

package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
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
sanctumTestKeeperNest

The authored nest shape a keeper stands at; only the fields the runtime
reads and the tests assert are filled.
================
*/
func sanctumTestKeeperNest(codename string) (monster.NestRow, bool) {
	nests := map[string]monster.NestRow{
		"MOB_SD_SELKIS": {SpawnPoint: monster.SpawnPoint{RegionID: 0x800A, X: -8055.81, Y: 32.08, Z: 3410.32}, MaxCount: 1, Radius: 1000},
		"MOB_SD_NEITH":  {SpawnPoint: monster.SpawnPoint{RegionID: 0x800B, X: -4686.42, Y: 58.35, Z: 3463.5}, MaxCount: 1, Radius: 1000},
		"MOB_SD_ANUBIS": {SpawnPoint: monster.SpawnPoint{RegionID: 0x800C, X: 291.52, Y: 43.59, Z: -3060.98}, MaxCount: 2, Radius: 800},
		"MOB_SD_ISIS":   {SpawnPoint: monster.SpawnPoint{RegionID: 0x800D, X: 2521.99, Y: 43.79, Z: -957.63}, MaxCount: 1, Radius: 800},
		"MOB_SD_SETH":   {SpawnPoint: monster.SpawnPoint{RegionID: 0x800F, X: 0.35, Y: -160.69, Z: 238.62}, MaxCount: 1, Radius: 1},
	}
	nest, ok := nests[codename]
	return nest, ok
}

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
	rt.sanctums.expire = monsters.expire
	rt.sanctums.keeperNest = func(codename string, region uint16) (monster.NestRow, bool) {
		nest, ok := sanctumTestKeeperNest(codename)
		if !ok || nest.RegionID != region {
			return monster.NestRow{}, false
		}
		return nest, true
	}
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
first pair closes as the second opens.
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
	if all := rt.QuestGateNpcs(testDivision, domain.DefaultWorldInstance); len(all) != 2 || len(sanctumGates(rt, testDivision)) != 1 {
		t.Fatalf("%d gates at 03:30, want Haroeris's two alone", len(all))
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
TestSanctumGatesOpenHalfAnHourIntoTheWindow

Nothing stands during the notice half hour. At the open, Haroeris's
enter gate stands in the Temple and his leave gate in his sanctum,
Haroeris spawns once at the wave's point for the rest of the window, and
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
	if len(temple) != 2 || len(gates[pharaohtemple.SethTeleporter]) != 0 {
		t.Fatalf("at the open: %d temple gates, %d Seth gates, want 2 and 0", len(temple), len(gates[pharaohtemple.SethTeleporter]))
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

Seth's enter gate (his own teleporter, in Haroeris's sanctum) and leave
gate stand on the tick after Haroeris dies, once.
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
	if gates := sanctumGates(rt, testDivision); len(gates) != 0 || len(monsters.spawned) != 0 {
		t.Fatalf("temple off: gates %v, %d spawns", gates, len(monsters.spawned))
	}
}

/*
================
TestSanctumWindowStartOpensTempleReputationPeriod

At the Haroeris & Seth window's start the Haroeris gate state is
computed from its totals and those totals reset; the Anubis area, whose
window started earlier than its own gate job's half hour, keeps its
totals and state. A second tick in the same window does not reset the
new totals again; the next Haroeris window computes from them.
================
*/
func TestSanctumWindowStartOpensTempleReputationPeriod(t *testing.T) {
	rt, clock, _, _ := sanctumFixture(t)
	rt.ConfigureTempleReputation(true, nil, nil)
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaAnubis, pharaohtemple.SideTraderHunter, 400); err != nil {
		t.Fatal(err)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaAnubis, pharaohtemple.SideRobber, 300); err != nil {
		t.Fatal(err)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideTraderHunter, 100); err != nil {
		t.Fatal(err)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideRobber, 500); err != nil {
		t.Fatal(err)
	}
	clock.now = sanctumTestWindow.Add(time.Minute)
	sanctumTick(rt, clock)
	snapshot := rt.TempleReputationSnapshot(testDivision)
	if snapshot.Anubis.State != pharaohtemple.EntranceNone || snapshot.Anubis.Hunter != 400 || snapshot.Anubis.Robber != 300 {
		t.Fatalf("Anubis at Haroeris window start = %+v, want untouched totals 400/300 and state 0", snapshot.Anubis)
	}
	if snapshot.Haroeris.State != pharaohtemple.EntranceThief || snapshot.Haroeris.Hunter != 0 || snapshot.Haroeris.Robber != 0 {
		t.Fatalf("Haroeris at window start = %+v, want state 2 and zero totals", snapshot.Haroeris)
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
	clock.now = time.Date(2026, 11, 24, 12, 30, 0, 0, sanctumTestZone)
	sanctumTick(rt, clock)
	next := rt.TempleReputationSnapshot(testDivision).Haroeris
	if next.State != pharaohtemple.EntranceHunter || next.Hunter != 0 || next.Robber != 0 {
		t.Fatalf("Haroeris at next window start = %+v, want state 1 and zero totals", next)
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
stays quiet once the gates have opened. The payload is the 0x3058 kind
0x18, the pair byte in schedule order and the minutes.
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
TestSanctumKeepersLiveOnlyWhileTheirSanctumIsOpen

An opened pair spawns its keepers at their authored nests for the rest
of the window (Anubis's nest carries two), and the window's end expires
every one of them. No other pair's keeper stands before its open.
================
*/
func TestSanctumKeepersLiveOnlyWhileTheirSanctumIsOpen(t *testing.T) {
	cases := []struct {
		name string
		at   time.Time
		end  time.Time
		want map[string]int
	}{
		{
			name: "Selkis & Neith",
			at:   time.Date(2026, 11, 24, 1, 0, 0, 0, sanctumTestZone),
			end:  time.Date(2026, 11, 24, 2, 0, 0, 0, sanctumTestZone),
			want: map[string]int{"MOB_SD_SELKIS": 1, "MOB_SD_NEITH": 1},
		},
		{
			name: "Anubis & Isis",
			at:   time.Date(2026, 11, 24, 2, 30, 0, 0, sanctumTestZone),
			end:  time.Date(2026, 11, 24, 3, 30, 0, 0, sanctumTestZone),
			want: map[string]int{"MOB_SD_ANUBIS": 2, "MOB_SD_ISIS": 1},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, clock, monsters, _ := sanctumFixture(t)
			clock.now = tc.at
			sanctumTick(rt, clock)
			wantTotal := 0
			for codename, count := range tc.want {
				wantTotal += count
				if got := monsters.count(codename); got != count {
					t.Fatalf("%s: %d spawned, want %d", codename, got, count)
				}
				nest, _ := sanctumTestKeeperNest(codename)
				for _, request := range monsters.spawned {
					if request.Codename != codename {
						continue
					}
					if !request.FixedPosition || request.Position.RegionID != nest.RegionID ||
						request.Position.X != nest.X || request.Position.Z != nest.Z {
						t.Fatalf("%s at %+v, want the authored nest", codename, request.Position)
					}
					if request.LifetimeMs != tc.end.Sub(tc.at).Milliseconds() {
						t.Fatalf("%s lives %d ms, want the window's rest %d", codename, request.LifetimeMs, tc.end.Sub(tc.at).Milliseconds())
					}
					if request.TacticsFrom == nil || request.NestRadius != nest.Radius {
						t.Fatalf("%s lost its nest tactics or radius: %+v", codename, request)
					}
				}
			}
			if len(monsters.spawned) != wantTotal || monsters.count(haroerisCodename) != 0 {
				t.Fatalf("%d spawns, want only the pair's %d keepers", len(monsters.spawned), wantTotal)
			}
			sanctumTick(rt, clock)
			if len(monsters.spawned) != wantTotal {
				t.Fatalf("a repeated tick spawned again: %d spawns", len(monsters.spawned))
			}
			gids := make([]uint32, 0, len(monsters.spawned))
			for gid := range monsters.spawned {
				gids = append(gids, gid)
			}
			clock.now = tc.end
			sanctumTick(rt, clock)
			for _, gid := range gids {
				if monsters.expired[gid] != tc.end.UnixMilli() || monsters.alive[gid] {
					t.Fatalf("keeper gid %d outlived its window: expired=%d alive=%v", gid, monsters.expired[gid], monsters.alive[gid])
				}
			}
		})
	}
}

/*
================
TestSanctumSethKeeperSpawnsWithSethGate

Seth's keeper is not spawned with the Haroeris window: it spawns with
Seth's gate once Haroeris is dead, lives the window's rest and leaves
when the window closes.
================
*/
func TestSanctumSethKeeperSpawnsWithSethGate(t *testing.T) {
	rt, clock, monsters, _ := sanctumFixture(t)
	clock.now = sanctumTestOpen
	sanctumTick(rt, clock)
	if monsters.count(haroerisCodename) != 1 || monsters.count("MOB_SD_SETH") != 0 {
		t.Fatalf("at the open Haroeris %d, Seth %d; want 1 and 0", monsters.count(haroerisCodename), monsters.count("MOB_SD_SETH"))
	}
	monsters.alive[monsters.gidOf(haroerisCodename)] = false
	clock.now = sanctumTestOpen.Add(time.Minute)
	sanctumTick(rt, clock)
	if got := monsters.count("MOB_SD_SETH"); got != 1 {
		t.Fatalf("%d Seth keepers after Haroeris died, want 1", got)
	}
	gid := monsters.gidOf("MOB_SD_SETH")
	request := monsters.spawned[gid]
	if request.LifetimeMs != sanctumTestEnd.Sub(clock.now).Milliseconds() {
		t.Fatalf("Seth lives %d ms, want the window's rest %d", request.LifetimeMs, sanctumTestEnd.Sub(clock.now).Milliseconds())
	}
	if request.TacticsFrom == nil || request.NestRadius != 1 {
		t.Fatalf("Seth lost his nest tactics or radius: %+v", request)
	}
	clock.now = sanctumTestEnd
	sanctumTick(rt, clock)
	if monsters.expired[gid] != sanctumTestEnd.UnixMilli() || monsters.alive[gid] {
		t.Fatalf("Seth outlived his window: expired=%d alive=%v", monsters.expired[gid], monsters.alive[gid])
	}
}
