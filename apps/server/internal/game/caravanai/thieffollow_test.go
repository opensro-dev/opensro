/*
===========================================================================

thieffollow_test.go - a hired Thief finds its way back to its hirer

===========================================================================
*/
package caravanai

import (
	"context"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
)

const (
	// farOut is how far down the road from a gate the hirer stands.
	farOut float64 = 2000
)

/*
================
hiredThief

One Thief hired in the Den by a player who then left for `at`.
================
*/
func hiredThief(t *testing.T, at Waypoint) (*Runtime, *hirePlayer, *AgentUnit) {
	t.Helper()
	den := TownWaypoint(TownThiefDen)
	hirer := &hirePlayer{at: offsetPoint(den, 90, 0), job: domain.JobThief, online: true}
	paid := map[string]int64{}
	rt := hireRuntime(t, map[string]*hirePlayer{"Rogue": hirer}, &paid)
	if reply := rt.HireAgent("division", "Rogue", domain.JobThief, "[AI]Thief_Wisp", 1000); !strings.Contains(reply, "joins you") {
		t.Fatalf("hire refused: %s", reply)
	}
	hirer.at = at
	return rt, hirer, rt.findAgentLocked("division", "[AI]Thief_Wisp")
}

func stepThief(rt *Runtime, nowMs int64) *AgentUnit {
	_, unit, _ := rt.StepAgent(context.Background(), "division", "[AI]Thief_Wisp", nil, nowMs)
	return unit
}

/*
================
TestHiredThiefFollowsItsHirerThroughASecondPortal

The Thief leaves the Den at the Jangan gate; its hirer then portals to the
Hotan road. The Thief moves to a gate near there once, never beside the
hirer, runs in at the catch-up speed and is back at its own speed after.
================
*/
func TestHiredThiefFollowsItsHirerThroughASecondPortal(t *testing.T) {
	rt, hirer, _ := hiredThief(t, waypointJanganFerry)
	first := position(stepThief(rt, 2000))
	hirer.at = offsetPoint(waypointDonwhangWestGate, -farOut, 0)
	if behind := WaypointDistance(first, hirer.at); behind < 2*farOut {
		t.Fatalf("the test needs a far second portal, got %.0f", behind)
	}
	now := int64(2100)
	last := position(stepThief(rt, now))
	if d := WaypointDistance(last, hirer.at); d > farOut+thiefRegroupGain || d < 500 {
		t.Fatalf("after the second portal the Thief is %.0f units from its hirer", d)
	}
	sprint := float64(ThiefCatchUpRunSpeed)/StepsPerSecond + 1
	for WaypointDistance(last, hirer.at) > EscortRoamRadius {
		now += int64(stepMs)
		unit := stepThief(rt, now)
		if unit.EscortPace != ThiefCatchUpRunSpeed {
			t.Fatalf("a chasing Thief shows speed %v, want %v", unit.EscortPace, ThiefCatchUpRunSpeed)
		}
		if d := WaypointDistance(last, position(unit)); d > sprint || d == 0 {
			t.Fatalf("a chasing Thief moved %.1f units in one step, want at most %.1f", d, sprint)
		}
		last = position(unit)
	}
	for i := 0; i < 100; i++ {
		now += int64(stepMs)
		stepThief(rt, now)
	}
	if unit := stepThief(rt, now+int64(stepMs)); unit.EscortPace > unit.RunSpeed {
		t.Fatalf("back with its hirer the Thief still shows speed %v", unit.EscortPace)
	}
}

/*
================
TestStrandedThiefStaysWhenItShould

A Thief with goods, a transport, loot to take, a return scroll running or a
fresh wound is not moved; nor is one nobody hired, one whose hirer is in
the Den, or one that would gain little.
================
*/
func TestStrandedThiefStaysWhenItShould(t *testing.T) {
	const now int64 = 60_000
	far := offsetPoint(waypointDonwhangWestGate, -farOut, 0)
	cases := map[string]struct {
		leader Waypoint
		change func(u *AgentUnit)
		moves  bool
	}{
		"free":             {far, func(*AgentUnit) {}, true},
		"old wound":        {far, func(u *AgentUnit) { u.lastAttackedAtMs = now - thiefRegroupCalmMs }, true},
		"goods":            {far, func(u *AgentUnit) { u.carriesGoods = true }, false},
		"transport":        {far, func(u *AgentUnit) { u.transportOut = true }, false},
		"return scroll":    {far, func(u *AgentUnit) { u.thiefReturning = true }, false},
		"loot in reach":    {far, func(u *AgentUnit) { u.lootGID, u.lootUntilMs = 7, now+1 }, false},
		"loot given up":    {far, func(u *AgentUnit) { u.lootGID, u.lootUntilMs = 7, now }, true},
		"at a cargo pile":  {far, func(u *AgentUnit) { u.lootHoldUntilMs = now + 1 }, false},
		"fresh wound":      {far, func(u *AgentUnit) { u.lastAttackedAtMs = now - 1 }, false},
		"nobody's Thief":   {far, func(u *AgentUnit) { u.HiredBy = "" }, false},
		"looked just now":  {far, func(u *AgentUnit) { u.regroupAtMs = now + 1 }, false},
		"hirer in the Den": {TownWaypoint(TownThiefDen), func(*AgentUnit) {}, false},
		"small gain":       {offsetPoint(waypointJanganWestGate, -farOut, 0), func(*AgentUnit) {}, false},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			rt, _, wisp := hiredThief(t, tc.leader)
			rt.mu.Lock()
			defer rt.mu.Unlock()
			from := waypointJanganWestGate
			wisp.place(from, now)
			tc.change(wisp)
			rt.regroupThiefLocked(wisp, tc.leader, now)
			if moved := WaypointDistance(from, position(wisp)) > 0; moved != tc.moves {
				t.Fatalf("moved = %v, want %v", moved, tc.moves)
			}
		})
	}
}

/*
================
TestOldLootDoesNotStrandAThief

The world notes loot beside the Thief, then the hirer takes a portal. From
then on nothing refreshes or clears that note, because a Thief that must
rejoin is shown no loot. The Thief waits for as long as the walk to the loot
was allowed to take, then goes.
================
*/
func TestOldLootDoesNotStrandAThief(t *testing.T) {
	rt, hirer, _ := hiredThief(t, waypointJanganFerry)
	start := position(stepThief(rt, 2000))
	const seenAt int64 = 2100
	rt.NoteLootItem("division", "[AI]Thief_Wisp", 7, offsetPoint(start, 200, 0), true, seenAt)
	hirer.at = offsetPoint(waypointDonwhangWestGate, -farOut, 0)
	last := start
	for now := seenAt + int64(stepMs); now < seenAt+lootGiveUpMs; now += int64(stepMs) {
		here := position(stepThief(rt, now))
		if d := WaypointDistance(last, here); d > EscortTeleportDistance {
			t.Fatalf("the Thief left its loot %d ms after seeing it", now-seenAt)
		}
		last = here
	}
	if d := WaypointDistance(position(stepThief(rt, seenAt+lootGiveUpMs)), hirer.at); d > farOut+thiefRegroupGain {
		t.Fatalf("with the loot given up the Thief is still %.0f units behind", d)
	}
}

/*
================
TestThiefAlwaysLeavesTheDen

The Den has no road out: whatever else an empty Thief is doing, staying
there would lose its hirer for good.
================
*/
func TestThiefAlwaysLeavesTheDen(t *testing.T) {
	for name, change := range map[string]func(u *AgentUnit){
		"transport":     func(u *AgentUnit) { u.transportOut = true },
		"return scroll": func(u *AgentUnit) { u.thiefReturning = true },
		"fresh wound":   func(u *AgentUnit) { u.lastAttackedAtMs = 1999 },
	} {
		rt, _, wisp := hiredThief(t, waypointJanganFerry)
		rt.mu.Lock()
		change(wisp)
		rt.regroupThiefLocked(wisp, waypointJanganFerry, 2000)
		_, inTown := rt.placeAtLocked(position(wisp))
		rt.mu.Unlock()
		if inTown {
			t.Errorf("%s: the Thief stayed in the Den", name)
		}
	}
}

/*
================
TestOnlyAFreeHiredThiefSprints
================
*/
func TestOnlyAFreeHiredThiefSprints(t *testing.T) {
	thief := AgentUnit{Role: RoleThief, HiredBy: "Rogue", RunSpeed: 75}
	cases := map[string]struct {
		change func(u *AgentUnit)
		pace   float32
	}{
		"free":         {func(*AgentUnit) {}, ThiefCatchUpRunSpeed},
		"goods":        {func(u *AgentUnit) { u.carriesGoods = true }, 0},
		"transport":    {func(u *AgentUnit) { u.transportOut = true }, 0},
		"not hired":    {func(u *AgentUnit) { u.HiredBy = "" }, 0},
		"a Hunter":     {func(u *AgentUnit) { u.Role = RoleHunter }, 0},
		"faster still": {func(u *AgentUnit) { u.RunSpeed = 120 }, 0},
	}
	for name, tc := range cases {
		u := thief
		tc.change(&u)
		want := max(tc.pace, u.RunSpeed) / StepsPerSecond
		if step := u.catchUpStep(); step != want || u.EscortPace != tc.pace {
			t.Errorf("%s: step %v pace %v, want %v and %v", name, step, u.EscortPace, want, tc.pace)
		}
	}
}

// The river of the crossing tests runs north to south, this far down the
// road from the gate, and nobody walks over it.
const riverAt float64 = 1000

/*
================
riverThief

A hired Thief at the west gate and its hirer just short of the river.
================
*/
func riverThief(t *testing.T) (*Runtime, *hirePlayer, *AgentUnit) {
	t.Helper()
	gate := waypointDonwhangWestGate
	rt, hirer, unit := hiredThief(t, offsetPoint(gate, 60-riverAt, 0))
	bank := offsetPoint(gate, -riverAt, 0)
	west := func(at Waypoint) bool {
		return WaypointDistance(at, offsetPoint(bank, -farOut, 0)) < WaypointDistance(at, offsetPoint(bank, farOut, 0))
	}
	rt.hooks.Move = func(_ string, from, to Waypoint, distance float32) (Waypoint, bool) {
		region, x, z, arrived := StepWaypoint(from.RegionID, from.X, from.Z, to, distance)
		next := Waypoint{RegionID: region, X: x, Y: from.Y, Z: z}
		if west(from) != west(next) {
			return from, false
		}
		return next, arrived
	}
	unit.place(gate, 0)
	return rt, hirer, unit
}

/*
================
TestHiredThiefFollowsAcrossARiver

The hirer takes a ferry and runs on. The Thief cannot walk over the river. It
waits followStuckMs at the bank, goes on from the landing and catches up
once the hirer stops, on foot and never beside the hirer.
================
*/
func TestHiredThiefFollowsAcrossARiver(t *testing.T) {
	rt, hirer, _ := riverThief(t)
	landing := offsetPoint(waypointDonwhangWestGate, -riverAt-2*thiefTrailJump, 0)
	now := int64(1000)
	stepThief(rt, now)
	hirer.at = landing
	placed := 0
	last := position(stepThief(rt, now+int64(stepMs)))
	for i := 1; i < 600; i++ {
		now += int64(stepMs)
		if i < 200 {
			hirer.at = offsetPoint(landing, 0, float64(i)*5)
		}
		here := position(stepThief(rt, now))
		if WaypointDistance(last, here) > 50 {
			placed++
			if WaypointDistance(here, landing) > trailStep || WaypointDistance(here, hirer.at) < EscortRoamRadius {
				t.Fatalf("the Thief was put %.0f units from the landing and %.0f from its hirer", WaypointDistance(here, landing), WaypointDistance(here, hirer.at))
			}
		}
		last = here
	}
	if placed != 1 || WaypointDistance(last, hirer.at) > EscortRoamRadius {
		t.Fatalf("put on the trail %d times, and at the end %.0f units behind", placed, WaypointDistance(last, hirer.at))
	}
}

/*
================
TestThiefWaitsForAHirerAtTheLanding

The hirer takes the ferry and stays about, walking a little to and fro. The
Thief stays on its bank rather than appear beside the hirer, and comes once
the hirer has gone on.
================
*/
func TestThiefWaitsForAHirerAtTheLanding(t *testing.T) {
	rt, hirer, _ := riverThief(t)
	landing := offsetPoint(waypointDonwhangWestGate, -riverAt-2*thiefTrailJump, 0)
	now := int64(1000)
	stepThief(rt, now)
	for ; now < 1000+4*followStuckMs; now += int64(stepMs) {
		hirer.at = offsetPoint(landing, 0, float64(now/int64(stepMs)%10)*20)
		if here := position(stepThief(rt, now)); WaypointDistance(here, hirer.at) < EscortRoamRadius {
			t.Fatalf("the Thief appeared %.0f units from its waiting hirer", WaypointDistance(here, hirer.at))
		}
	}
	for walked := 0.0; walked < 3*EscortRoamRadius; walked += 5 {
		now += int64(stepMs)
		hirer.at = offsetPoint(landing, 0, walked)
		stepThief(rt, now)
	}
	last := hirer.at
	for i := 0; i < 300; i++ {
		now += int64(stepMs)
		last = position(stepThief(rt, now))
	}
	if d := WaypointDistance(last, hirer.at); d > EscortRoamRadius {
		t.Fatalf("after the hirer went on the Thief is %.0f units behind", d)
	}
}

/*
================
TestBusyThiefIsNotPutOnTheTrail

A Thief with goods, a transport or a fresh wound stays where it is.
================
*/
func TestBusyThiefIsNotPutOnTheTrail(t *testing.T) {
	for name, change := range map[string]func(u *AgentUnit, nowMs int64){
		"goods":       func(u *AgentUnit, _ int64) { u.carriesGoods = true },
		"transport":   func(u *AgentUnit, _ int64) { u.transportOut = true },
		"fresh wound": func(u *AgentUnit, nowMs int64) { u.lastAttackedAtMs = nowMs },
	} {
		t.Run(name, func(t *testing.T) {
			rt, _, unit := riverThief(t)
			across := offsetPoint(waypointDonwhangWestGate, -riverAt-600, 0)
			unit.noteThiefTrail(across)
			for now := int64(1000); now < 1000+3*followStuckMs; now += int64(stepMs) {
				change(unit, now)
				rt.stepThiefCatchUpLocked(unit, across, now)
			}
			if WaypointDistance(position(unit), across) < 500 {
				t.Fatal("a busy Thief crossed the river")
			}
		})
	}
}

/*
================
TestThiefTrail

The trail keeps the last 150m, starts anew after a ferry or a portal, and
leaves towns and caves out.
================
*/
func TestThiefTrail(t *testing.T) {
	unit := &AgentUnit{Role: RoleThief}
	road := offsetPoint(waypointDonwhangWestGate, -farOut, 0)
	for i := 0; i < 2*thiefTrailMax; i++ {
		unit.noteThiefTrail(offsetPoint(road, 0, float64(i)*trailStep))
	}
	newest := offsetPoint(road, 0, float64(2*thiefTrailMax-1)*trailStep)
	if n := len(unit.trail); n != thiefTrailMax || WaypointDistance(unit.trail[n-1], newest) > 1 || WaypointDistance(unit.trail[0], newest) > EscortTeleportDistance {
		t.Fatalf("the trail keeps %d footsteps", n)
	}
	unit.onTrail = true
	unit.noteThiefTrail(road)
	if len(unit.trail) != 1 || unit.onTrail {
		t.Fatalf("after a jump the trail has %d footsteps, on it %v", len(unit.trail), unit.onTrail)
	}
	unit.noteThiefTrail(TownWaypoint(TownHotan))
	if len(unit.trail) != 0 {
		t.Fatal("the trail leads into a town")
	}
	unit.noteThiefTrail(Waypoint{RegionID: dungeonRegionBit | 1})
	if len(unit.trail) != 0 {
		t.Fatal("the trail leads into a cave")
	}
}
