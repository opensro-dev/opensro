/*
===========================================================================
thief_wallet_test.go - a player delivering stolen AI cargo at the Den.
===========================================================================
*/
package action

import (
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const walletTrader = "[AI]Trader_Jin"

/*
================
TestAITraderCargoPaysPlayerThiefAtDen

Use the real transport pickup, trade quotation and committed Den sale.
One unit and two units at 83,334 each score 16 and 33 whole rank
points. Their combined value still crosses 250,000 for the wallet.
A failed sale and the remaining units must not give an extra credit.
================
*/
func TestAITraderCargoPaysPlayerThiefAtDen(t *testing.T) {
	rt, c := traderFixture(t, true)
	c.AccountID = "thief-account"
	c.MissionInventory = c.MissionInventory[:1]
	deps := rt.deps.(*enterworld.Deps)
	agent := &enterworld.Character{ID: 77, Name: walletTrader, RuntimeOnly: true, Job: domain.CharacterJob{Alias: walletTrader, Type: domain.JobTrader}}
	roster := fixtureCharacters(deps.Characters)
	roster[testDivision] = append(roster[testDivision], agent)
	at := rt.Now()
	rt.AgentHirer = func(division, name string, dropped int64) (string, bool) {
		return "", division == testDivision && name == walletTrader && dropped == at.UnixMilli()
	}
	pool := domain.TradeRewardPool{}
	deps.UpdateTrade = func(_ []*enterworld.Character, _ string, update func(*domain.TradeRewardPool) bool) bool {
		return update(&pool)
	}
	rt.JobHonor = honorRuntime(t, at).JobHonor
	awards := &fakeHonorAwards{}
	rt.HonorAwards = awards
	ref := rt.deps.ItemReferences().(cosTestItemSource).staticItemSource["ITEM_ETC_TRADE_WC_01"]
	ref.NativeFields = enterworld.NewNativeFields(map[string]float64{"price": 83334, "sellPrice": 50, "maxStack": 40, "canSell": 1})
	spawn := simulation.SeedWorldState(c).Spawn
	heap := rt.Ground.Add(testDivision, grounditem.Item{
		RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 5,
		TradeOwner: walletTrader, LostTo: c.AccountID, ShedBy: walletTrader, DroppedAt: at,
		Position: grounditem.Point{RegionID: spawn.RegionID, X: float32(spawn.X), Z: float32(spawn.Z)},
	})
	rt.grantPickup(testDivision, simulation.WorldKey(testDivision, c.Name), c, c.Snapshot(), heap, rt.handlerDoors())
	if len(c.ActiveCOS.Container.Rows) != 1 || len(awards.awards) != 0 {
		t.Fatal("pickup must grant cargo only")
	}
	source := rt.deps.ItemReferences().(cosTestItemSource)
	if _, err := enterworld.BuildCOSRecord(c.ActiveCOS, source.characters[c.ActiveCOS.Codename], source); err != nil {
		t.Fatal(err)
	}
	sell := func(quantity uint16) {
		trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeCosShopSell, CosGID: c.ActiveCOS.GID, NpcGID: 17, SourceSlot: 0, Quantity: quantity})
	}
	sell(6)
	if pool.Thieves != 0 || len(awards.awards) != 0 {
		t.Fatal("rejected sale gave credit")
	}
	sell(1)
	if len(awards.awards) != 0 || pool.Thieves == 0 {
		t.Fatal("first stack should sell below the bonus threshold")
	}
	sell(2)
	if len(awards.awards) != 1 {
		t.Fatalf("F10 after second stack: %+v", awards.awards)
	}
	award := awards.awards[0]
	if award.Points != 2 || award.CharacterID != c.ID || !award.Unranked || award.Source != honor.SourceCaravan || !strings.Contains(award.Ref, "/thief-ai/") {
		t.Fatalf("wrong wallet credit %+v", award)
	}
	sell(2)
	if len(c.ActiveCOS.Container.Rows) != 0 || len(awards.awards) != 1 {
		t.Fatal("a split sale repeated the bonus")
	}
}

/*
================
TestAITraderWalletRejectsUnprovenCargo
================
*/
func TestAITraderWalletRejectsUnprovenCargo(t *testing.T) {
	at := time.Date(2026, 12, 17, 13, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name, payer, lostTo, shedBy, owner string
		known                              bool
	}{
		{"unregistered alias", "", "me", walletTrader, walletTrader, false},
		{"self hire", "Mine", "me", walletTrader, walletTrader, true},
		{"unknown payer", "Gone", "me", walletTrader, walletTrader, true},
		{"another killer", "", "other", walletTrader, walletTrader, true},
		{"unclaimed cargo", "", "", walletTrader, walletTrader, true},
		{"recycled by another thief", "", "me", "Another", walletTrader, true},
		{"different stack sold", "", "me", walletTrader, "Other", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := honorDressed(1, "me", domain.JobThief)
			c.Name = "Mine"
			agent := &enterworld.Character{ID: 77, Name: walletTrader, RuntimeOnly: true, Job: domain.CharacterJob{Alias: walletTrader}}
			rt := cosOwnerIndexRuntime(map[string][]*enterworld.Character{testDivision: {c, agent}})
			rt.AgentHirer = func(string, string, int64) (string, bool) { return tc.payer, tc.known }
			rt.JobHonor = honorRuntime(t, at).JobHonor
			awards := &fakeHonorAwards{}
			rt.HonorAwards = awards
			rt.openCargoRun(c, rt.goodsVictim(testDivision, walletTrader, at), tc.lostTo, tc.shedBy, walletTrader, at)
			r := rt.tradeSaleReceipt(c, domain.JobThief, 500000, false, tc.owner, at)
			if r.wallet != 0 || len(awards.awards) != 0 || r.reason == "" {
				t.Fatalf("unverified credit %+v", r)
			}
		})
	}
}
