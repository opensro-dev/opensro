package caravanai

import (
	"context"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestAgentsWalkToLootAndPickItUp

A Thief on the road walks to the item it was shown and picks it up when
it stands there; a Trader under a parley truce leaves its goods be.
================
*/
func TestAgentsWalkToLootAndPickItUp(t *testing.T) {
	paid := map[string]int64{}
	rt := hireRuntime(t, map[string]*hirePlayer{}, &paid)
	var picked []uint32
	rt.hooks.PickUp = func(_, _ string, gid uint32) bool { picked = append(picked, gid); return true }
	field := Waypoint{RegionID: 25239, X: 1000, Z: 1000}
	loot := offsetPoint(field, 60, 0)
	rt.mu.Lock()
	crow := rt.findAgentLocked("division", "[AI]Thief_Crow")
	crow.place(field, 0)
	crow.State, crow.RunSpeed = StateTraveling, 50
	rt.mu.Unlock()
	if !rt.LootSought("division", "[AI]Thief_Crow", 1000) {
		t.Fatal("a Thief on the road does not look for loot")
	}
	rt.NoteLoot("division", "[AI]Thief_Crow", 77, loot, 1000)
	now := int64(1000)
	for i := 0; i < 40 && len(picked) == 0; i++ {
		rt.StepAgent(context.Background(), "division", "[AI]Thief_Crow", nil, now)
		now += 100
	}
	if len(picked) != 1 || picked[0] != 77 {
		t.Fatalf("the Thief did not pick the loot up: %v", picked)
	}

	rt.mu.Lock()
	jin := rt.findAgentLocked("division", "[AI]Trader_Jin")
	jin.place(field, 0)
	jin.State = StateTraveling
	rt.mu.Unlock()
	rt.parleys.StartParley("division", "[AI]Trader_Jin", "Bandit", field.RegionID, 3, 300, 1000)
	if rt.LootSought("division", "[AI]Trader_Jin", 2000) {
		t.Fatal("a Trader recovers its goods during the truce it paid for")
	}
	if !rt.LootSought("division", "[AI]Trader_Jin", 1000+60_000) {
		t.Fatal("a Trader does not look for its goods after the truce")
	}
}

/*
================
TestHunterCallsHuntersAndAvengesItself

A Hunter below half HP calls the Hunters around (chat and a call only
Hunters answer); a Hunter killed by a Thief rallies idle Hunters of its
town and goes back after that Thief.
================
*/
func TestHunterCallsHuntersAndAvengesItself(t *testing.T) {
	paid := map[string]int64{}
	rt := hireRuntime(t, map[string]*hirePlayer{}, &paid)
	var said []string
	rt.hooks.OnAgentChat = func(_, agent string, _ uint16, text string) { said = append(said, agent+": "+text) }
	field := Waypoint{RegionID: 25239, X: 1000, Z: 1000}
	rt.mu.Lock()
	lei := rt.findAgentLocked("division", "[AI]Hunter_Lei")
	lei.place(field, 0)
	lei.State = StateTraveling
	rt.findAgentLocked("division", "[AI]Thief_Crow").place(offsetPoint(field, 40, 0), 0)
	rt.mu.Unlock()

	rt.RecordPlayerAttack("division", "[AI]Hunter_Lei", "[AI]Thief_Crow", lei.MaxHP*6/10, 1000)
	rt.mu.Lock()
	call, ok := rt.distress["division"]
	rt.mu.Unlock()
	if !ok || !call.Hunter || call.TraderName != "[AI]Hunter_Lei" {
		t.Fatalf("no Hunter call for help: %+v", call)
	}
	rt.flushOutbox("division")
	if len(said) == 0 || !strings.Contains(said[0], "Hunters, to me") {
		t.Fatalf("the Hunter said nothing: %v", said)
	}

	rt.RecordPlayerAttack("division", "[AI]Hunter_Lei", "[AI]Thief_Crow", lei.MaxHP, 2000)
	rt.StepAgent(context.Background(), "division", "[AI]Hunter_Lei", nil, 2000+GroupedRespawnMs)
	rt.mu.Lock()
	defer rt.mu.Unlock()
	if lei.Vengeance != "[AI]Thief_Crow" || lei.RunKind != RunVengeance {
		t.Fatalf("the killed Hunter does not hunt its killer: %q %q", lei.Vengeance, lei.RunKind)
	}
	gang := 0
	for _, u := range rt.agents["division"] {
		if u.RunKind == RunVengeance && u.EscortingTrader == lei.Name {
			if u.Role != RoleHunter {
				t.Fatalf("%s joined a Hunter's hunt", u.Name)
			}
			gang++
		}
	}
	if gang == 0 {
		t.Fatal("no idle Hunter answered")
	}
}

/*
================
TestFiveHunterEscortsPrioritizeCaravanAttackersAndThievesSweepLootWithoutRunningBack
================
*/
func TestFiveHunterEscortsPrioritizeCaravanAttackersAndThievesSweepLootWithoutRunningBack(t *testing.T) {
	den := TownWaypoint(TownThiefDen)
	field := Waypoint{RegionID: 25239, X: 1000, Z: 1000}
	players := map[string]*hirePlayer{"Rogue": {at: den, job: domain.JobThief, online: true}}
	paid := map[string]int64{}
	rt := hireRuntime(t, players, &paid)

	// 1. Standing escorted runs dispatch 5 Hunters per AI Trader.
	rt.mu.Lock()
	rt.manualRuns = false
	rt.scheduleRunsLocked("division", 1000)
	rt.manualRuns = true
	var escortedTrader *AgentUnit
	for _, u := range rt.agents["division"] {
		if u.Role == RoleTrader && u.RunKind == RunEscorted {
			escortedTrader = u
			break
		}
	}
	if escortedTrader == nil {
		rt.mu.Unlock()
		t.Fatal("expected an active escorted Trader run")
	}
	if got := rt.assignedEscortCountLocked(escortedTrader); got != EscortsPerRun || EscortsPerRun < 5 {
		rt.mu.Unlock()
		t.Fatalf("escorted Trader %s has %d Hunters, want EscortsPerRun=%d (>=5)", escortedTrader.Name, got, EscortsPerRun)
	}
	var guard *AgentUnit
	for _, u := range rt.agents["division"] {
		if u.Role == RoleHunter && u.EscortingTrader == escortedTrader.Name {
			guard = u
			break
		}
	}
	escortedTrader.place(field, 1000)
	guard.place(offsetPoint(field, 20, 0), 1000)
	rt.mu.Unlock()

	// 2. When CaravanRaider strikes the caravan's Buffalo transport (damage=0, fatal=false)
	// while PassiveScout stands closer to the Hunter with a deep vendetta score,
	// the escorting Hunter still prioritizes CaravanRaider first.
	rt.RecordPlayerStrike("division", escortedTrader.Name, "CaravanRaider", 0, false, 1500)
	rt.memories.RecordRobberyOrKill("division", guard.Name, "PassiveScout", 5_000_000, field.RegionID, "old feud", 500)
	dec, _, _ := rt.StepAgent(context.Background(), "division", guard.Name, []ObservedPlayer{
		{Name: "PassiveScout", JobType: domain.JobThief, HPPercent: 100, Distance: 35},
		{Name: "CaravanRaider", JobType: domain.JobThief, HPPercent: 100, Distance: 110},
	}, 1600)
	if dec.Action != ActionAttackTarget || dec.TargetName != "CaravanRaider" {
		t.Fatalf("Hunter decision = %+v, want ActionAttackTarget on CaravanRaider", dec)
	}

	// 3. A hired Thief looting a multi-stack cargo pile holds at the pile between
	// pickups instead of running back toward its hirer between stacks.
	if reply := rt.HireAgent("division", "Rogue", domain.JobThief, "[AI]Thief_Wisp", 2000); !strings.Contains(reply, "joins you") {
		t.Fatalf("hire refused: %s", reply)
	}
	var picked []uint32
	rt.hooks.PickUp = func(_, _ string, gid uint32) bool {
		picked = append(picked, gid)
		return true
	}
	pile := offsetPoint(field, 400, 0)
	players["Rogue"].at = field
	rt.mu.Lock()
	wisp := rt.findAgentLocked("division", "[AI]Thief_Wisp")
	wisp.place(pile, 2000)
	rt.mu.Unlock()

	now := int64(2100)
	for _, gid := range []uint32{501, 502, 503, 504, 505} {
		rt.NoteLootItem("division", wisp.Name, gid, pile, true, now)
		_, snapped, _ := rt.StepAgent(context.Background(), "division", wisp.Name, nil, now)
		if WaypointDistance(position(snapped), pile) > 5 {
			t.Fatalf("Thief ran away from loot pile on stack %d: %+v", gid, position(snapped))
		}
		now += 100
		// Even on an un-refreshed intermediate tick before NoteLootItem runs, lootHoldUntilMs keeps it at the pile.
		_, held, _ := rt.StepAgent(context.Background(), "division", wisp.Name, nil, now)
		if WaypointDistance(position(held), pile) > 5 {
			t.Fatalf("Thief ran back toward hirer between loot stacks: dist from pile = %.1f", WaypointDistance(position(held), pile))
		}
		now += 100
	}
	if len(picked) != 5 {
		t.Fatalf("picked %d stacks, want 5", len(picked))
	}
}
