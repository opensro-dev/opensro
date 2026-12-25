/*
===========================================================================

temple_union_gate_test.go - who passes a sanctum's enter gate

The union an opening decided is the only one through the Anubis & Isis
and Haroeris & Seth enter gates; Selkis & Neith and every leave gate
admit anyone.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
sanctumDefineOf

The schedule define whose opening decides an area's union.
================
*/
func sanctumDefineOf(area pharaohtemple.Area) int {
	if area == pharaohtemple.AreaHaroeris {
		return pharaohtemple.ScheduleHaroerisSeth
	}
	return pharaohtemple.ScheduleAnubisIsis
}

/*
================
gateAt

The gate standing exactly on a point; the zero gate when none does.
================
*/
func gateAt(rt *Runtime, point pharaohtemple.Point) questGate {
	rt.questGates.mu.Lock()
	defer rt.questGates.mu.Unlock()
	for _, gate := range rt.questGates.byGID {
		if gate.spawn == sanctumSpawn(point) {
			return gate
		}
	}
	return questGate{}
}

/*
================
sanctumOf

One sanctum's row by its group.
================
*/
func sanctumOf(t *testing.T, group string) pharaohtemple.Sanctum {
	t.Helper()
	for _, sanctum := range pharaohtemple.Sanctums() {
		if sanctum.Group == group {
			return sanctum
		}
	}
	t.Fatalf("no sanctum %s", group)
	return pharaohtemple.Sanctum{}
}

/*
================
sanctumEnterGate

Haroeris's enter gate; the zero gate when it does not stand.
================
*/
func sanctumEnterGate(rt *Runtime) questGate {
	for _, sanctum := range pharaohtemple.Sanctums() {
		if sanctum.Keeper == haroerisCodename {
			return gateAt(rt, sanctum.Enter)
		}
	}
	return questGate{}
}

/*
================
openSanctumsWith

The sanctum fixture with an area's two totals awarded, ticked at the
open of the area's window.
================
*/
func openSanctumsWith(t *testing.T, area pharaohtemple.Area, openAt time.Time, hunter, robber int32) (*Runtime, *enterworld.Character) {
	t.Helper()
	rt, clock, _, c := sanctumFixture(t)
	rt.ConfigureTempleReputation(true, nil, nil)
	for side, points := range map[pharaohtemple.Side]int32{pharaohtemple.SideTraderHunter: hunter, pharaohtemple.SideRobber: robber} {
		if points == 0 {
			continue
		}
		if err := rt.AwardTempleReputation(testDivision, area, side, points); err != nil {
			t.Fatal(err)
		}
	}
	clock.now = openAt
	sanctumTick(rt, clock)
	return rt, c
}

/*
================
useGateAs

Uses a standing gate as a character of one job and answers the region it
stands in afterwards with the frames.
================
*/
func useGateAs(rt *Runtime, c *enterworld.Character, job uint8, gate questGate) (uint16, OpResult) {
	c.Job.Type = job
	key := simulation.WorldKey(testDivision, c.Name)
	rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
		w.Spawn = gate.spawn
	})
	rt.Selected.Set(testDivision, c.Name, gate.gid)
	out := questGateTravel(rt, c, gate.gid, 0)
	return rt.liveSpawn(key, c, 0).RegionID, out
}

/*
================
TestSanctumEnterGateAdmitsTheUnionThatWon

Every job at every opening result: the winning union passes, the other
union and a character of no job answer 0x1C2F and stay in the Temple, and
equal Anubis totals admit anyone. The joined job decides, not the suit.
================
*/
func TestSanctumEnterGateAdmitsTheUnionThatWon(t *testing.T) {
	anubisOpen := time.Date(2026, 11, 24, 2, 0, 0, 0, sanctumTestZone)
	const none = uint8(0)
	cases := []struct {
		name           string
		group          string
		area           pharaohtemple.Area
		openAt         time.Time
		hunter, robber int32
		admitted       map[uint8]bool
	}{
		{"Anubis hunters", "GROUP_TEMPLE_ANUB", pharaohtemple.AreaAnubis, anubisOpen, 200, 100,
			map[uint8]bool{none: false, domain.JobTrader: true, domain.JobThief: false, domain.JobHunter: true}},
		{"Isis thieves", "GROUP_TEMPLE_ISIS", pharaohtemple.AreaAnubis, anubisOpen, 100, 200,
			map[uint8]bool{none: false, domain.JobTrader: false, domain.JobThief: true, domain.JobHunter: false}},
		{"Anubis tie", "GROUP_TEMPLE_ANUB", pharaohtemple.AreaAnubis, anubisOpen, 0, 0,
			map[uint8]bool{none: true, domain.JobTrader: true, domain.JobThief: true, domain.JobHunter: true}},
		{"Haroeris hunters", "GROUP_TEMPLE_HARO", pharaohtemple.AreaHaroeris, sanctumTestOpen, 200, 100,
			map[uint8]bool{none: false, domain.JobTrader: true, domain.JobThief: false, domain.JobHunter: true}},
		{"Haroeris thieves", "GROUP_TEMPLE_HARO", pharaohtemple.AreaHaroeris, sanctumTestOpen, 100, 200,
			map[uint8]bool{none: false, domain.JobTrader: false, domain.JobThief: true, domain.JobHunter: false}},
	}
	refusal := portalFailure(errCodeGateNoRight).Frames[0].Payload
	for _, tc := range cases {
		sanctum := sanctumOf(t, tc.group)
		for job, admitted := range tc.admitted {
			rt, c := openSanctumsWith(t, tc.area, tc.openAt, tc.hunter, tc.robber)
			gate := gateAt(rt, sanctum.Enter)
			if gate.gid == 0 {
				t.Fatalf("%s: no enter gate stands", tc.name)
			}
			region, out := useGateAs(rt, c, job, gate)
			refused := len(out.Frames) == 1 && bytes.Equal(out.Frames[0].Payload, refusal)
			if admitted && (refused || region != sanctum.Region) {
				t.Errorf("%s, job %d: in %#x, refused %v, want inside %#x", tc.name, job, region, refused, sanctum.Region)
			}
			if !admitted && (!refused || region != pharaohtemple.TempleRegionID) {
				t.Errorf("%s, job %d: in %#x, refused %v, want 0x1C2F and still in the Temple", tc.name, job, region, refused)
			}
		}
	}
}

/*
================
TestHaroerisTieStandsNoEnterGate

Equal Haroeris totals admit no one: no enter gate stands, while the way
out does, so a character left inside is never shut in.
================
*/
func TestHaroerisTieStandsNoEnterGate(t *testing.T) {
	rt, c := openSanctumsWith(t, pharaohtemple.AreaHaroeris, sanctumTestOpen, 100, 100)
	if gate := sanctumEnterGate(rt); gate.gid != 0 {
		t.Fatalf("a tie stood the enter gate %+v", gate)
	}
	leave := gateAt(rt, sanctumOf(t, "GROUP_TEMPLE_HARO").Leave)
	if leave.gid == 0 {
		t.Fatal("a tie stood no leave gate")
	}
	if region, _ := useGateAs(rt, c, domain.JobThief, leave); region != pharaohtemple.TempleRegionID {
		t.Fatalf("the leave gate left the character in %#x", region)
	}
}

/*
================
TestSanctumGatesWithoutAUnionAdmitAnyone

The leave gate of a sanctum the hunters won lets a thief out, Seth's gate
asks nothing (only those let in to Haroeris reach it), and Selkis &
Neith, which no association decides, admit a character of no job.
================
*/
func TestSanctumGatesWithoutAUnionAdmitAnyone(t *testing.T) {
	rt, clock, monsters, c := sanctumFixture(t)
	rt.ConfigureTempleReputation(true, nil, nil)
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideTraderHunter, 1); err != nil {
		t.Fatal(err)
	}
	clock.now = sanctumTestOpen
	sanctumTick(rt, clock)
	if region, _ := useGateAs(rt, c, domain.JobThief, gateAt(rt, sanctumOf(t, "GROUP_TEMPLE_HARO").Leave)); region != pharaohtemple.TempleRegionID {
		t.Fatalf("a thief stayed in %#x, want out", region)
	}
	monsters.alive[monsters.gidOf(haroerisCodename)] = false
	sanctumTick(rt, clock)
	seth := sanctumOf(t, "GROUP_TEMPLE_SETH")
	if region, _ := useGateAs(rt, c, 0, gateAt(rt, seth.Enter)); region != seth.Region {
		t.Fatalf("Seth's gate left the character in %#x", region)
	}

	rt, clock, _, c = sanctumFixture(t)
	rt.ConfigureTempleReputation(true, nil, nil)
	clock.now = time.Date(2026, 11, 24, 0, 30, 0, 0, sanctumTestZone)
	sanctumTick(rt, clock)
	selkis := sanctumOf(t, "GROUP_TEMPLE_SELK")
	if region, _ := useGateAs(rt, c, 0, gateAt(rt, selkis.Enter)); region != selkis.Region {
		t.Fatalf("Selkis's gate left the character in %#x", region)
	}
}
