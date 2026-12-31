/*
===========================================================================

participation_test.go - guard purchase and participation boundaries

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"testing"
	"time"
)

/*
================
TestMallGoldCheckoutAndWarehouseReplay
================
*/
func TestMallGoldCheckoutAndWarehouseReplay(t *testing.T) {
	for _, warehouse := range []bool{false, true} {
		rt, c, wallet, authority := mallHonorFixture(t)
		storage := &memoryStorage{}
		rt.storageAuthority = storage
		p := &rt.mallCatalog.Offers[1]
		p.HonorPrice = 0
		if warehouse {
			p.SecondHonor = 33
		}
		buyMallSlot(t, rt, c, 1)
		if len(c.MissionInventory) != 1 || !c.MissionInventory[0].CharacterBound || wallet.balance != mallHonorBalance || authority.calls != 0 || goldOf(c) != mallHonorGold-mallHonorTicketGld || storage.room.WarehouseDiscountUsed != warehouse {
			t.Fatalf("bad settlement %+v", c.MissionInventory)
		}
		if warehouse {
			buyMallSlot(t, rt, c, 1)
			if goldOf(c) != mallHonorGold-mallHonorTicketGld || wallet.balance != mallHonorBalance || rt.buyerMall(testDivision, c).Offers[1].HonorPrice != 33 {
				t.Fatal("stale confirmation spent funds")
			}
		}
	}
}

/*
================
TestDuelHonorRequiresTwoActiveSides
================
*/
func TestDuelHonorRequiresTwoActiveSides(t *testing.T) {
	a := &pvpDuelFighter{account: "a", id: 1, activeRounds: 2, damage: 5000}
	b := &pvpDuelFighter{account: "b", id: 2, activeRounds: 2, damage: 5000, side: 1}
	m := &pvpDuelMatch{fighters: []*pvpDuelFighter{a, b}}
	if len(duelBonuses(m, 0)) != 0 {
		t.Fatal("forfeit")
	}
	m.completed = true
	if got := duelBonuses(m, 0); len(got) != 2 || got[0].points != 2 || got[1].points != 1 {
		t.Fatal(got)
	}
	b.activeRounds = 1
	if len(duelBonuses(m, 0)) != 0 {
		t.Fatal("idle side")
	}
	b.activeRounds = 2
	b.account = "A"
	if len(duelBonuses(m, 0)) != 0 {
		t.Fatal("same account")
	}
}

/*
================
TestDuelSupportHonor
================
*/
func TestDuelSupportHonor(t *testing.T) {
	healer, ally, rival := honorCharacter(1, "healer"), honorCharacter(2, "ally"), honorCharacter(3, "rival")
	h := &pvpDuelFighter{id: 1, account: "healer"}
	a := &pvpDuelFighter{id: 2, account: "ally"}
	b := &pvpDuelFighter{id: 3, account: "rival", side: 1}
	m := &pvpDuelMatch{round: 1, phase: wire.PvpDuelPhaseFight, fighters: []*pvpDuelFighter{h, a, b}}
	rt := &Runtime{HonorAwards: &fakeHonorAwards{}, pvpDuel: &pvpDuelEvent{fighting: map[int64]*pvpDuelMatch{1: m, 2: m, 3: m}}}
	for round := uint8(1); round <= 2; round++ {
		m.round = round
		rt.noteDuelEffort(healer, ally, 9000, duelHeal)
		rt.noteDuelEffort(ally, rival, 3000, duelAttack)
		rt.noteDuelEffort(rival, ally, 3000, duelAttack)
		rt.noteDuelEffort(healer, rival, 9000, duelHeal)
		rt.noteDuelEffort(ally, ally, 9000, duelHeal)
		rt.noteDuelEffort(healer, ally, 2500, duelHeal)
	}
	m.completed = true
	if h.healing != 5000 || a.healing != 0 || len(duelBonuses(m, 0)) != 3 {
		t.Fatal(h, a)
	}
}

/*
================
TestCaravanHonorRequiresRealDamageAndSale
================
*/
func TestCaravanHonorRequiresRealDamageAndSale(t *testing.T) {
	now := time.Date(2026, 12, 12, 13, 0, 0, 0, time.UTC)
	rt := honorRuntime(t, now)
	awards := &fakeHonorAwards{}
	rt.HonorAwards = awards
	trader := honorDressed(1, "trader", domain.JobTrader)
	thief := honorDressed(2, "thief", domain.JobThief)
	hunter := honorDressed(3, "hunter", domain.JobHunter)
	rt.openHonorRun(trader)
	rt.scoreTradeSale(trader, domain.JobTrader, 600000, false, now)
	if len(awards.awards) != 0 {
		t.Fatal("uncontested sale")
	}
	rt.openHonorRun(trader)
	rt.noteHonorCaravanAttack(thief, trader, now.UnixMilli())
	rt.contestCaravan(thief, trader, contestedDamage)
	rt.noteHonorEscortDamage(hunter, thief, contestedDamage, now.UnixMilli())
	rt.scoreTradeSale(trader, domain.JobTrader, 600000, false, now)
	rt.payHonorEscorts(testDivision, trader, false, now)
	rt.scoreTradeSale(trader, domain.JobTrader, 600000, false, now)
	rt.payHonorEscorts(testDivision, trader, false, now)
	if len(awards.awards) != 2 {
		t.Fatal(awards.awards)
	}
	rt.openStealRun(thief, honorAccountVictim(trader.AccountID), thief.AccountID, "", now)
	rt.scoreTradeSale(thief, domain.JobThief, 600000, false, now)
	for i := 1; i <= 5; i++ {
		at := now.Add(time.Duration(i) * time.Second)
		rt.openStealRun(thief, honorAccountVictim(trader.AccountID), thief.AccountID, "", at)
		rt.scoreTradeSale(thief, domain.JobThief, 600000, false, at)
		rt.scoreTradeSale(thief, domain.JobThief, 600000, false, at)
		if len(awards.awards) != 3+i || awards.awards[i+2].Ref == awards.awards[i+1].Ref {
			t.Fatal("repeat delivery", i, awards.awards)
		}
	}
	rt.openStealRun(thief, honorAccountVictim(trader.AccountID), "", "", now)
	rt.scoreTradeSale(thief, domain.JobThief, 600000, false, now)
	if len(awards.awards) != 8 {
		t.Fatal(awards.awards)
	}
}
