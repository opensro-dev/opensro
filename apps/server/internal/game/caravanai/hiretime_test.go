package caravanai

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestHunterPoolKeepsTwoFree

Hunters hired in a town always leave HirePoolReserve free for other
players: the hire that would take one of the last two is refused, and the
hire window shows them as kept free.
================
*/
func TestHunterPoolKeepsTwoFree(t *testing.T) {
	players := map[string]*hirePlayer{}
	paid := map[string]int64{}
	rt := hireRuntime(t, players, &paid)
	rt.mu.Lock()
	free := rt.freeOfRoleLocked("division", RoleHunter, TownJangan)
	rt.mu.Unlock()
	if free <= HirePoolReserve {
		t.Skipf("only %d free Hunters in Jangan", free)
	}
	hired := 0
	for i, u := range rt.EnsureDivisionRoster("division") {
		if u.Role != RoleHunter {
			continue
		}
		rt.mu.Lock()
		home := rt.homeLocked(u)
		rt.mu.Unlock()
		if home != TownJangan {
			continue
		}
		player := fmt.Sprintf("P%d", i)
		players[player] = &hirePlayer{at: TownWaypoint(TownJangan), job: domain.JobTrader, online: true}
		reply := rt.HireAgent("division", player, domain.JobTrader, u.Name, 1000)
		if strings.Contains(reply, "joins you") {
			hired++
			continue
		}
		if !strings.Contains(reply, "stay for other players") {
			t.Fatalf("hire refused for another reason: %s", reply)
		}
		break
	}
	if hired != free-HirePoolReserve {
		t.Fatalf("hired %d of %d free Hunters, want all but %d", hired, free, HirePoolReserve)
	}
	players["Late"] = &hirePlayer{at: TownWaypoint(TownJangan), job: domain.JobTrader, online: true}
	kept := 0
	for _, row := range rt.HireRoster("division", "Late", domain.JobTrader, TownJangan, 1000) {
		if row.Role == RoleHunter && row.Town == TownJangan && row.Status == "Kept free for others" {
			kept++
		}
	}
	if kept != HirePoolReserve {
		t.Fatalf("the window shows %d Hunters kept free, want %d", kept, HirePoolReserve)
	}
}

/*
================
TestHunterHireHourWarnsEndsAndExtends

A Hunter's hire warns its hirer HireWarnMs before its hour runs out and
ends when it does; renewing at a shop adds an hour, never more than two
ahead.
================
*/
func TestHunterHireHourWarnsEndsAndExtends(t *testing.T) {
	players := map[string]*hirePlayer{"Boss": {at: TownWaypoint(TownJangan), job: domain.JobTrader, online: true}}
	paid := map[string]int64{}
	rt := hireRuntime(t, players, &paid)
	var notices []string
	var ended []HireEnd
	rt.hooks.OnHireNotice = func(_, _, text string) { notices = append(notices, text) }
	rt.hooks.OnHireEnded = func(_, _, _ string, end HireEnd, _ int64) { ended = append(ended, end) }
	step := func(now int64) *AgentUnit {
		_, unit, _ := rt.StepAgent(context.Background(), "division", "[AI]Hunter_Kwan", nil, now)
		return unit
	}
	rt.HireAgent("division", "Boss", domain.JobTrader, "[AI]Hunter_Kwan", 1000)
	step(1000 + HireDurationMs - HireWarnMs - 1)
	if len(notices) != 0 {
		t.Fatalf("warned early: %v", notices)
	}
	step(1000 + HireDurationMs - HireWarnMs)
	if len(notices) != 1 || !strings.Contains(notices[0], "ends in 5 minutes") {
		t.Fatalf("no warning before the hour ran out: %v", notices)
	}
	// Renewed: another hour; a second renewal now would go past two hours.
	if reply := rt.ExtendHire("division", "Boss", "[AI]Hunter_Kwan", 1000+HireDurationMs-HireWarnMs); !strings.Contains(reply, "extended") {
		t.Fatalf("renewal refused: %s", reply)
	}
	if reply := rt.ExtendHire("division", "Boss", "[AI]Hunter_Kwan", 1000+HireDurationMs-HireWarnMs); !strings.Contains(reply, "already hired") {
		t.Fatalf("renewed past two hours: %s", reply)
	}
	if unit := step(1000 + HireDurationMs); unit.HiredBy != "Boss" {
		t.Fatal("a renewed hire ended at its first hour")
	}
	if unit := step(1000 + 2*HireDurationMs); unit.HiredBy != "" || len(ended) != 1 || ended[0] != HireTimedOut {
		t.Fatalf("the renewed hour did not end the hire: %q %v", unit.HiredBy, ended)
	}
}

/*
================
TestHunterOnlyHireEndsAfterTwentyMinutesOut

Hired with no Trader, a Hunter's hire ends when its hirer is back in a
town after at least HireOutRunMs out; a shorter trip does not count.
================
*/
func TestHunterOnlyHireEndsAfterTwentyMinutesOut(t *testing.T) {
	field := Waypoint{RegionID: 25239, X: 900, Z: 900}
	players := map[string]*hirePlayer{"Boss": {at: TownWaypoint(TownJangan), job: domain.JobTrader, online: true}}
	paid := map[string]int64{}
	rt := hireRuntime(t, players, &paid)
	step := func(now int64) *AgentUnit {
		_, unit, _ := rt.StepAgent(context.Background(), "division", "[AI]Hunter_Kwan", nil, now)
		return unit
	}
	rt.HireAgent("division", "Boss", domain.JobTrader, "[AI]Hunter_Kwan", 1000)
	players["Boss"].at = field
	step(2000)
	players["Boss"].at = TownWaypoint(TownJangan)
	if unit := step(2000 + HireOutRunMs - 1000); unit.HiredBy != "Boss" {
		t.Fatal("a short trip out ended the hire")
	}
	players["Boss"].at = field
	step(3_000_000)
	players["Boss"].at = TownWaypoint(TownDonwhang)
	if unit := step(3_000_000 + HireOutRunMs); unit.HiredBy != "" {
		t.Fatal("the hire outlived a run of twenty minutes out")
	}
}

/*
================
TestTraderAndHunterCompleteTradeRunPastOneHourBeforeLeavingParty
================
*/
func TestTraderAndHunterCompleteTradeRunPastOneHourBeforeLeavingParty(t *testing.T) {
	field := Waypoint{RegionID: 25239, X: 900, Z: 900}
	donwhang := TownWaypoint(TownDonwhang)
	players := map[string]*hirePlayer{"Boss": {at: TownWaypoint(TownJangan), job: domain.JobTrader, online: true}}
	paid := map[string]int64{}
	expPaid := map[string]int64{}
	rt := hireRuntime(t, players, &paid)
	rt.hooks.OnHireJobExp = func(_, player string, exp int64) bool {
		expPaid[player] += exp
		return true
	}
	rt.hooks.CargoSaleReward = func(_, _ string, _ TownID) (int64, int64, bool) {
		return 233_734_200, 50_085_900, true
	}

	// 1. Trader + Hunter run lasting 1h 20m: both stay past 1h and leave only after selling in Donwhang.
	rt.HireAgent("division", "Boss", domain.JobTrader, "[AI]Trader_Jin", 1000)
	rt.HireAgent("division", "Boss", domain.JobTrader, "[AI]Hunter_Kwan", 1000)
	players["Boss"].at = field
	rt.mu.Lock()
	rt.findAgentLocked("division", "[AI]Trader_Jin").place(field, 2000)
	rt.findAgentLocked("division", "[AI]Hunter_Kwan").place(field, 2000)
	rt.mu.Unlock()

	overOneHour := int64(1000) + HireDurationMs + 20*60_000
	_, traderMid, _ := rt.StepAgent(context.Background(), "division", "[AI]Trader_Jin", nil, overOneHour)
	_, hunterMid, _ := rt.StepAgent(context.Background(), "division", "[AI]Hunter_Kwan", nil, overOneHour)
	if traderMid.HiredBy != "Boss" || hunterMid.HiredBy != "Boss" {
		t.Fatalf("trader or hunter abandoned active trade run past 1h: trader=%q hunter=%q", traderMid.HiredBy, hunterMid.HiredBy)
	}

	// Caravan arrives at Donwhang specialty shop at 1h 25m -> Trader sells (paying gold + Job EXP) and both leave party.
	paid["Boss"] = 0
	arriveAt := overOneHour + 5*60_000
	players["Boss"].at = donwhang
	rt.mu.Lock()
	rt.findAgentLocked("division", "[AI]Trader_Jin").place(donwhang, arriveAt)
	rt.findAgentLocked("division", "[AI]Hunter_Kwan").place(donwhang, arriveAt)
	rt.mu.Unlock()
	_, traderDone, _ := rt.StepAgent(context.Background(), "division", "[AI]Trader_Jin", nil, arriveAt)
	_, hunterDone, _ := rt.StepAgent(context.Background(), "division", "[AI]Hunter_Kwan", nil, arriveAt)
	if traderDone.HiredBy != "" || hunterDone.HiredBy != "" {
		t.Fatalf("expected trader and hunter to leave party after completing run, trader=%q hunter=%q", traderDone.HiredBy, hunterDone.HiredBy)
	}
	if paid["Boss"] != 233_734_200 || expPaid["Boss"] != 50_085_900 {
		t.Fatalf("expected sale gold and Job EXP paid to Boss, got gold=%d exp=%d", paid["Boss"], expPaid["Boss"])
	}

	// 2. Player-only trade run with hired Hunter lasting >1h on the road: Hunter stays until player reaches town.
	players["SoloTrader"] = &hirePlayer{at: TownWaypoint(TownJangan), job: domain.JobTrader, online: true}
	rt.HireAgent("division", "SoloTrader", domain.JobTrader, "[AI]Hunter_Wei", 10_000)
	players["SoloTrader"].at = field
	rt.StepAgent(context.Background(), "division", "[AI]Hunter_Wei", nil, 20_000)
	_, weiRoad, _ := rt.StepAgent(context.Background(), "division", "[AI]Hunter_Wei", nil, 10_000+HireDurationMs+15*60_000)
	if weiRoad.HiredBy != "SoloTrader" {
		t.Fatal("hunter abandoned player's own trade run on the highway at 1h")
	}
	players["SoloTrader"].at = donwhang
	_, weiTown, _ := rt.StepAgent(context.Background(), "division", "[AI]Hunter_Wei", nil, 10_000+HireDurationMs+16*60_000)
	if weiTown.HiredBy != "" {
		t.Fatal("hunter did not leave party after player completed >1h trade run into town")
	}
}

/*
================
TestThiefExpiryImmediateUnlessBanditTeleportingWithThirtyMinDenCap
================
*/
func TestThiefExpiryImmediateUnlessBanditTeleportingWithThirtyMinDenCap(t *testing.T) {
	den := TownWaypoint(TownThiefDen)
	field := Waypoint{RegionID: 25239, X: 900, Z: 900}
	players := map[string]*hirePlayer{
		"RogueA": {at: den, job: domain.JobThief, online: true},
		"RogueB": {at: den, job: domain.JobThief, online: true},
		"RogueC": {at: den, job: domain.JobThief, online: true},
	}
	paid := map[string]int64{}
	rt := hireRuntime(t, players, &paid)

	// 1. Thief NOT teleporting with Bandit leaves immediately at 1h (even if out in field carrying goods).
	rt.HireAgent("division", "RogueA", domain.JobThief, "[AI]Thief_Wisp", 1000)
	players["RogueA"].at = field
	rt.mu.Lock()
	rt.findAgentLocked("division", "[AI]Thief_Wisp").place(field, 2000)
	rt.mu.Unlock()
	rt.NoteThiefCargo("division", "[AI]Thief_Wisp", true)
	_, wispExpired, _ := rt.StepAgent(context.Background(), "division", "[AI]Thief_Wisp", nil, 1000+HireDurationMs)
	if wispExpired.HiredBy != "" {
		t.Fatalf("expected non-teleporting thief to leave immediately at 1h, got HiredBy=%q", wispExpired.HiredBy)
	}
	if hirer, sell := rt.ThiefDenSale("division", "[AI]Thief_Wisp"); !sell || hirer != "" {
		t.Fatalf("expected expired thief returning with goods to settle for itself, hirer=%q sell=%v", hirer, sell)
	}
	rt.CompleteThiefDenReturn("division", "[AI]Thief_Wisp", den, 1000+HireDurationMs)

	// 2. Thief teleporting with Bandit across 1h waits in Thief Den for owner, sells for owner, then leaves party.
	t2 := int64(5_000_000)
	if reply := rt.HireAgent("division", "RogueB", domain.JobThief, "[AI]Thief_Wisp", t2); !strings.Contains(reply, "joins you") {
		t.Fatalf("RogueB hire failed: %s", reply)
	}
	players["RogueB"].at = field
	rt.NoteThiefCargo("division", "[AI]Thief_Wisp", true)
	rt.NoteThiefReturning("division", "[AI]Thief_Wisp", true)
	expires := t2 + HireDurationMs
	_, kaelTeleporting, _ := rt.StepAgent(context.Background(), "division", "[AI]Thief_Wisp", nil, expires+5_000)
	if kaelTeleporting.HiredBy != "RogueB" {
		t.Fatal("thief left mid-Bandit teleport at 1h")
	}
	landedAt := expires + 10_000
	if sellNow := rt.ThiefLandedInDen("division", "[AI]Thief_Wisp", den, landedAt); sellNow {
		t.Fatal("hired thief sold haul before owner arrived in Thief Den")
	}
	// 20 minutes after landing (< 30m cap): still waiting for RogueB.
	_, kaelWaiting, _ := rt.StepAgent(context.Background(), "division", "[AI]Thief_Wisp", nil, landedAt+20*60_000)
	if kaelWaiting.HiredBy != "RogueB" {
		t.Fatal("thief stopped waiting in Thief Den before 30-minute limit")
	}
	// Owner arrives in Thief Den at 25 minutes -> haul sells for RogueB, then expired thief leaves party.
	players["RogueB"].at = den
	if hirer, sell := rt.ThiefDenSale("division", "[AI]Thief_Wisp"); !sell || hirer != "RogueB" {
		t.Fatalf("expected haul sold for RogueB, got hirer=%q sell=%v", hirer, sell)
	}
	_, kaelAfterSale, _ := rt.StepAgent(context.Background(), "division", "[AI]Thief_Wisp", nil, landedAt+25*60_000)
	if kaelAfterSale.HiredBy != "" {
		t.Fatal("expired thief did not leave party after settling Bandit Den sale")
	}

	// 3. Thief teleporting with Bandit across 1h waits no longer than 30 minutes if owner never comes to Thief Den.
	offers := rt.HireOffers("division", domain.JobThief)
	if len(offers) == 0 {
		t.Fatal("expected free hireable thief in Thief Den")
	}
	denThief := offers[0].Name
	if reply := rt.HireAgent("division", "RogueC", domain.JobThief, denThief, 1000); !strings.Contains(reply, "joins you") {
		t.Fatalf("RogueC hire failed: %s", reply)
	}
	players["RogueC"].at = field
	rt.NoteThiefCargo("division", denThief, true)
	rt.NoteThiefReturning("division", denThief, true)
	viperLandedAt := int64(1000) + HireDurationMs + 10_000
	rt.ThiefLandedInDen("division", denThief, den, viperLandedAt)
	_, viperBeforeCap, _ := rt.StepAgent(context.Background(), "division", denThief, nil, viperLandedAt+ThiefDenMaxWaitMs-1)
	if viperBeforeCap.HiredBy != "RogueC" {
		t.Fatal("thief gave up waiting before 30-minute cap")
	}
	_, viperAtCap, _ := rt.StepAgent(context.Background(), "division", denThief, nil, viperLandedAt+ThiefDenMaxWaitMs)
	if viperAtCap.HiredBy != "" {
		t.Fatal("thief waited longer than 30 minutes in Thief Den")
	}
	if hirer, sell := rt.ThiefDenSale("division", denThief); !sell || hirer != "" {
		t.Fatalf("expected timed-out thief to sell haul for itself, got hirer=%q sell=%v", hirer, sell)
	}
}

/*
================
TestHireStartsWithoutTheLastHiresOutRunClock

#6277: a Thief whose last hire ended while that hirer was out of town
keeps the hirer-out clock it was running. The next player hires it in
the Den: bindHire must start the out-run clock fresh, or the Den counts
as the hirer's return from a long run and the paid hire completes on
its first step (BR-261212-0947-2FDF, 1,500,000 gold for nothing). The
same holds for the expiry warning.
================
*/
func TestHireStartsWithoutTheLastHiresOutRunClock(t *testing.T) {
	den := TownWaypoint(TownThiefDen)
	players := map[string]*hirePlayer{"Rogue": {at: den, job: domain.JobThief, online: true}}
	paid := map[string]int64{}
	rt := hireRuntime(t, players, &paid)
	rt.mu.Lock()
	wisp := rt.findAgentLocked("division", "[AI]Thief_Wisp")
	wisp.hirerOutAtMs, wisp.expiryWarned = 1, true
	rt.mu.Unlock()
	start := HireOutRunMs + 1000
	if reply := rt.HireAgent("division", "Rogue", domain.JobThief, "[AI]Thief_Wisp", start); !strings.Contains(reply, "joins you") {
		t.Fatalf("hire refused: %q", reply)
	}
	for now := start + 100; now < start+10_000; now += 100 {
		_, unit, _ := rt.StepAgent(context.Background(), "division", "[AI]Thief_Wisp", nil, now)
		if unit == nil || unit.HiredBy != "Rogue" {
			t.Fatalf("the paid hire ended %d ms after it started", now-start)
		}
	}
	rt.mu.Lock()
	warned := wisp.expiryWarned
	rt.mu.Unlock()
	if warned {
		t.Fatal("the new hire inherited the last hire's expiry warning")
	}
}
