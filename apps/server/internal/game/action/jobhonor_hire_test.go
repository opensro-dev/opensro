/*
===========================================================================

jobhonor_hire_test.go - job honor for a hired AI Thief's Den sale

The hirer scores a hired Thief's haul as a player Thief's own sale would:
only the Thief's own kill, never the hirer's own account's goods, the
per-victim decay shared with the hirer's own steals, the run cap; an AI
kill stamps the agent's identity, which a player's pickup never matches.

===========================================================================
*/
package action

import (
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

const (
	hireTestThiefID  = 9001
	hireTestHirerID  = 1
	hireTestAccount  = "hirer-account"
	hireTestVictim   = "account:victim-account"
	hireTestThiefTag = "HiredThief"
)

// hireTestFullProfit is a haul's profit that scores a whole run.
const hireTestFullProfit = int64(honorRunPointCap) * honorThiefGoldPerPoint

/*
================
hiredThief

An AI Thief agent: runtime-only, no account.
================
*/
func hiredThief() *enterworld.Character {
	return &enterworld.Character{ID: hireTestThiefID, Name: hireTestThiefTag, RuntimeOnly: true}
}

/*
================
hireHaul

The Thief picks up victim's goods lost to lostTo, then sells them for
the hirer.
================
*/
func hireHaul(rt *Runtime, thief, hirer *enterworld.Character, victim, lostTo string, at time.Time) int {
	rt.openStealRun(thief, victim, lostTo, strings.TrimPrefix(victim, honorAgentPrefix), at)
	return rt.scoreHiredHaul(thief, hirer, hireTestFullProfit, at)
}

func TestAnAgentsHonorAccountIsItsOwnIdentity(t *testing.T) {
	if got := honorAccount(nil); got != "" {
		t.Fatalf("no character keyed %q", got)
	}
	if got := honorAccount(honorCharacter(1, "player-account")); got != "player-account" {
		t.Fatalf("a player keyed %q", got)
	}
	if got := honorAccount(hiredThief()); got != honorAgentPrefix+"hiredthief" {
		t.Fatalf("an agent keyed %q", got)
	}
}

/*
================
TestAHiredThiefsOwnKillScoresForItsHirer

The #general report (2026-12-16): a hired Thief's Den sale paid its hirer
gold and job EXP but no job honor. The Thief's own kill now scores the
whole run, then half, then nothing from that victim for the day.
================
*/
func TestAHiredThiefsOwnKillScoresForItsHirer(t *testing.T) {
	at := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	rt := honorRuntime(t, at)
	thief := hiredThief()
	hirer := honorDressed(hireTestHirerID, hireTestAccount, domain.JobThief)
	for i, want := range []int{honorRunPointCap, honorRunPointCap / 2, 0} {
		if got := hireHaul(rt, thief, hirer, hireTestVictim, honorAccount(thief), at); got != want {
			t.Fatalf("hired haul %d kept %d, want %d", i+1, got, want)
		}
	}
	if got := hireHaul(rt, thief, hirer, "account:other", honorAccount(thief), at); got != honorRunPointCap {
		t.Fatalf("another victim kept %d", got)
	}
}

func TestAHiredHaulScoresOnlyARealSteal(t *testing.T) {
	at := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	rt := honorRuntime(t, at)
	thief := hiredThief()
	hirer := honorDressed(hireTestHirerID, hireTestAccount, domain.JobThief)
	// Goods a monster's or a player's kill dropped cost the Thief nothing.
	for _, lostTo := range []string{"", "someone-else", hireTestAccount} {
		if got := hireHaul(rt, thief, hirer, hireTestVictim, lostTo, at); got != 0 {
			t.Fatalf("goods lost to %q kept %d", lostTo, got)
		}
	}
	// Free goods mixed into a real haul spoil it.
	rt.openStealRun(thief, hireTestVictim, honorAccount(thief), "", at)
	if got := hireHaul(rt, thief, hirer, hireTestVictim, "", at); got != 0 {
		t.Fatalf("a spoiled haul kept %d", got)
	}
	// None of those spent the victim's decay.
	if got := hireHaul(rt, thief, hirer, hireTestVictim, honorAccount(thief), at); got != honorRunPointCap {
		t.Fatalf("the first real steal kept %d", got)
	}
}

func TestAHirerNeverScoresTheirOwnAccountsGoods(t *testing.T) {
	at := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	rt := honorRuntime(t, at)
	thief := hiredThief()
	hirer := honorDressed(hireTestHirerID, hireTestAccount, domain.JobThief)
	if got := hireHaul(rt, thief, hirer, honorAccountVictim(hireTestAccount), honorAccount(thief), at); got != 0 {
		t.Fatalf("the hirer's own trader's goods kept %d", got)
	}
}

func TestAHiredSaleWithNoHirerSellsTheRun(t *testing.T) {
	at := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	rt := honorRuntime(t, at)
	thief := hiredThief()
	hirer := honorDressed(hireTestHirerID, hireTestAccount, domain.JobThief)
	rt.openStealRun(thief, hireTestVictim, honorAccount(thief), "", at)
	if got := rt.scoreHiredHaul(thief, nil, hireTestFullProfit, at); got != 0 {
		t.Fatalf("no hirer kept %d", got)
	}
	// The haul is gone with that sale: nothing left to score twice.
	if got := rt.scoreHiredHaul(thief, hirer, hireTestFullProfit, at); got != 0 {
		t.Fatalf("a sold run kept %d", got)
	}
}

func TestAHirersStealsShareOneDecay(t *testing.T) {
	at := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	rt := honorRuntime(t, at)
	hirer := honorDressed(hireTestHirerID, hireTestAccount, domain.JobThief)
	// The hirer's own steal of the victim first...
	rt.openStealRun(hirer, hireTestVictim, hireTestAccount, "", at)
	if got := rt.scoreTradeSale(hirer, domain.JobThief, hireTestFullProfit, false, at); got != honorRunPointCap {
		t.Fatalf("the hirer's own steal kept %d", got)
	}
	// ...then two hired Thieves: half, then nothing.
	first, second := hiredThief(), &enterworld.Character{ID: hireTestThiefID + 1, Name: "Other", RuntimeOnly: true}
	if got := hireHaul(rt, first, hirer, hireTestVictim, honorAccount(first), at); got != honorRunPointCap/2 {
		t.Fatalf("the first hired steal kept %d, want half", got)
	}
	if got := hireHaul(rt, second, hirer, hireTestVictim, honorAccount(second), at); got != 0 {
		t.Fatalf("a second hired Thief kept %d from a spent victim", got)
	}
}

func TestAPlayerThiefNeverScoresAnAgentsKill(t *testing.T) {
	at := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	rt := honorRuntime(t, at)
	player := honorCharacter(2, "player-account")
	rt.openStealRun(player, hireTestVictim, honorAccount(hiredThief()), "", at)
	if got := rt.scoreTradeSale(player, domain.JobThief, hireTestFullProfit, false, at); got != 0 {
		t.Fatalf("goods an AI Thief killed for kept %d for a player", got)
	}
}

/*
================
TestRobbingOnesOwnHiredTraderScoresNothing

A hired AI Trader carries goods its hirer paid for, under the agent's own
alias. Those goods are the hirer's: neither a Thief the hirer hired nor
the hirer's own Thief scores robbing them, while a Trader someone else
hired, or no one, is still a victim.
================
*/
func TestRobbingOnesOwnHiredTraderScoresNothing(t *testing.T) {
	at := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	agentTrader := func(id int64, name string) *enterworld.Character {
		c := &enterworld.Character{ID: id, Name: name, RuntimeOnly: true}
		c.Job.Alias = name
		return c
	}
	hirer := honorDressed(hireTestHirerID, hireTestAccount, domain.JobThief)
	hirer.Name = "Hirer"
	rival := honorCharacter(2, "rival-account")
	rival.Name = "Rival"
	rt := cosOwnerIndexRuntime(map[string][]*enterworld.Character{testDivision: {
		hirer, rival, agentTrader(21, "MyTrader"), agentTrader(22, "TheirTrader"), agentTrader(23, "FreeTrader"),
	}})
	rt.JobHonor = honorRuntime(t, at).JobHonor
	hires := map[string]string{"mytrader": "Hirer", "theirtrader": "Rival"}
	rt.AgentHirer = func(_, agent string, _ int64) (string, bool) { return hires[strings.ToLower(agent)], true }
	if got := rt.goodsVictim(testDivision, "MyTrader", time.Time{}); got != honorAccountVictim(hireTestAccount) {
		t.Fatalf("the hirer's own hired Trader keyed %q", got)
	}
	thief := hiredThief()
	if got := hireHaul(rt, thief, hirer, rt.goodsVictim(testDivision, "MyTrader", time.Time{}), honorAccount(thief), at); got != 0 {
		t.Fatalf("a hired Thief robbing its hirer's own Trader kept %d", got)
	}
	own := honorDressed(3, hireTestAccount, domain.JobThief)
	rt.openStealRun(own, rt.goodsVictim(testDivision, "MyTrader", time.Time{}), own.AccountID, "", at)
	if got := rt.scoreTradeSale(own, domain.JobThief, hireTestFullProfit, false, at); got != 0 {
		t.Fatalf("the hirer's own Thief robbing their hired Trader kept %d", got)
	}
	for _, alias := range []string{"TheirTrader", "FreeTrader"} {
		if got := hireHaul(rt, thief, hirer, rt.goodsVictim(testDivision, alias, time.Time{}), honorAccount(thief), at); got != honorRunPointCap {
			t.Fatalf("robbing %s kept %d, want a whole run", alias, got)
		}
	}
	// With AI caravans off no agent is hired: an agent's goods key by alias.
	rt.AgentHirer = nil
	if got := rt.goodsVictim(testDivision, "MyTrader", time.Time{}); got != "alias:mytrader" {
		t.Fatalf("with no hire lookup the agent's goods keyed %q", got)
	}
}
