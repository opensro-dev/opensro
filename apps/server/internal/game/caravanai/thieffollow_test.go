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
