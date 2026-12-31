/*
===========================================================================

tradedelivery_observer_test.go - which trades the Trade Festival observer
sees, and the stars it reads

===========================================================================
*/
package action

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
deliveryRecorder

A TradeDeliveryObserver that records what it is told.
================
*/
type deliveryRecorder struct {
	loads  int
	stolen []stolenPickup
	sales  []domain.TradeDeliveryGoods
}

// stolenPickup is one StolenInDoor call's verdicts.
type stolenPickup struct{ fresh, theft bool }

func (r *deliveryRecorder) LoadedInDoor(string, *enterworld.Character, int64) {
	r.loads++
}

func (r *deliveryRecorder) StolenInDoor(_ string, _ *enterworld.Character, fresh, theft bool, _ int64) {
	r.stolen = append(r.stolen, stolenPickup{fresh: fresh, theft: theft})
}

func (r *deliveryRecorder) SoldInDoor(_ string, _ *enterworld.Character, goods domain.TradeDeliveryGoods, _ int64) {
	r.sales = append(r.sales, goods)
}

/*
================
deliveryFixture

traderFixture with a recorder installed and the trade door run in
memory.
================
*/
func deliveryFixture(t *testing.T, thief bool) (*Runtime, *enterworld.Character, *deliveryRecorder) {
	t.Helper()
	rt, c := traderFixture(t, thief)
	recorder := &deliveryRecorder{}
	rt.TradeDeliveryObserver = recorder
	pool := domain.TradeRewardPool{}
	rt.deps.(*enterworld.Deps).UpdateTrade = func(_ []*enterworld.Character, _ string, update func(*domain.TradeRewardPool) bool) bool {
		return update(&pool)
	}
	return rt, c, recorder
}

/*
================
TestIntercitySaleIsTold

A suited trader's foreign sale of its own goods is told once, with the
good and the count sold; the trade itself is the one the switch off
settles.
================
*/
func TestIntercitySaleIsTold(t *testing.T) {
	rt, c, recorder := deliveryFixture(t, false)
	plain, plainC := traderFixture(t, false)
	plainPool := domain.TradeRewardPool{}
	plain.deps.(*enterworld.Deps).UpdateTrade = func(_ []*enterworld.Character, _ string, update func(*domain.TradeRewardPool) bool) bool {
		return update(&plainPool)
	}
	q := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell, NpcGID: 17, SourceSlot: 13, Quantity: 2}
	observed := trade(t, rt, c, q)
	native := trade(t, plain, plainC, q)
	want := []domain.TradeDeliveryGoods{{Codename: "ITEM_ETC_TRADE_WC_01", Count: 2}}
	if !reflect.DeepEqual(recorder.sales, want) || recorder.loads != 0 {
		t.Fatalf("told sales %+v loads %d, want %+v", recorder.sales, recorder.loads, want)
	}
	if !reflect.DeepEqual(observed.Frames, native.Frames) || goldOf(c) != goldOf(plainC) || c.Job.Exp != plainC.Job.Exp || c.TradeDelivery != nil {
		t.Fatalf("the observer changed the trade: %+v / %+v", observed, native)
	}
}

/*
================
TestNonDeliveriesAreNotTold

A thief's sale of its own goods at the thieves' merchant, a sale at the
good's home shop,
an AI caravan actor's sale and a refused sale are never deliveries;
all but the refusal still settle.
================
*/
func TestNonDeliveriesAreNotTold(t *testing.T) {
	sale := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell, NpcGID: 17, SourceSlot: 13, Quantity: 2}
	cases := map[string]struct {
		thief bool
		setup func(rt *Runtime, c *enterworld.Character)
		q     wire.ItemMoveRequest
	}{
		"thief":     {thief: true, q: sale},
		"home shop": {setup: stockTheGood, q: sale},
		"ai caravan": {setup: func(_ *Runtime, c *enterworld.Character) {
			c.RuntimeOnly = true
		}, q: sale},
		"refused": {q: wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell, NpcGID: 17, SourceSlot: 13, Quantity: 5}},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			rt, c, recorder := deliveryFixture(t, tc.thief)
			if tc.setup != nil {
				tc.setup(rt, c)
			}
			trade(t, rt, c, tc.q)
			// Every case but the refusal settles: the trade ran, unseen.
			if sold := c.MissionInventory[1].StackCount == 1; sold != (name != "refused") {
				t.Fatalf("%s: goods left %d", name, c.MissionInventory[1].StackCount)
			}
			if len(recorder.sales) != 0 || recorder.loads != 0 {
				t.Fatalf("%s told sales %+v loads %d", name, recorder.sales, recorder.loads)
			}
		})
	}
}

/*
================
stockTheGood

The fixture's merchant stocks the sold good: its home shop.
================
*/
func stockTheGood(rt *Runtime, c *enterworld.Character) {
	ref, _ := rt.deps.ItemReferences().ItemRefByCodename(c.MissionInventory[1].Codename)
	rt.Commerce.Tabs[1] = []commerce.Offer{{Ref: ref, Stack: 40}}
}

/*
================
TestIntercityTraderSaleRules

The delivery test alone: a hunter's suit, another owner's goods, Job War
goods and a merchant that is not a special trader are never deliveries.
================
*/
func TestIntercityTraderSaleRules(t *testing.T) {
	rt, c := traderFixture(t, false)
	npc := rt.NpcRoster[0]
	row := c.MissionInventory[1]
	item := inventory.Item{RefObjID: row.RefObjID, Codename: row.Codename, TypeFlags: row.TypeFlags, Quantity: 2, TradeOwner: c.Job.Alias}
	if !rt.intercityTraderSale(c, npc, item) {
		t.Fatal("the fixture's foreign sale is not a delivery")
	}
	marked := item
	marked.TradeOwner = jobwar.Marker("run")
	other := item
	other.TradeOwner = "Someone"
	plain := npc
	plain.TalkFlags = 0
	hunter := *c
	hunter.MissionInventory = append([]domain.InventoryRow{{Slot: 8, RefObjID: 200, Codename: "SUIT", TypeFlags: wire.PackTypeFlags(3, 1, 7, domain.JobHunter), StackCount: 1}}, c.MissionInventory[1:]...)
	for name, delivered := range map[string]bool{
		"job war goods":   rt.intercityTraderSale(c, npc, marked),
		"another owner":   rt.intercityTraderSale(c, npc, other),
		"plain merchant":  rt.intercityTraderSale(c, plain, item),
		"thieves' market": rt.intercityTraderSale(c, simulation.NpcDef{TalkFlags: simulation.NpcTalkFlagSpecialTrade | simulation.NpcTalkFlagThiefBuy}, item),
		"hunter suit":     rt.intercityTraderSale(&hunter, npc, item),
	} {
		if delivered {
			t.Errorf("%s is a delivery", name)
		}
	}
}

/*
================
TestTransportLoadIsTold

A goods purchase into the summoned transport is told as a load.
================
*/
func TestTransportLoadIsTold(t *testing.T) {
	rt, c, recorder := deliveryFixture(t, false)
	ref, _ := rt.deps.ItemReferences().ItemRefByCodename(c.MissionInventory[1].Codename)
	rt.Commerce.Tabs[1] = []commerce.Offer{{Slot: 2, Ref: ref, Price: 60, Stack: 40}}
	trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeCosShopBuy, NpcGID: 17, ShopSlot: 2, Quantity: 3, CosGID: c.ActiveCOS.GID})
	if len(c.ActiveCOS.Container.Rows) != 1 || recorder.loads != 1 || len(recorder.sales) != 0 {
		t.Fatalf("rows %+v, loads %d, sales %+v", c.ActiveCOS.Container.Rows, recorder.loads, recorder.sales)
	}
}

/*
================
TestDeliveryTierIsTheCaravanTier

A run's goods, one entry per good with its cumulative count, rate as
the same goods aboard as stacks would (caravanTierRows), with the flag
off and on; on, a brim-full load is five stars and 7/10 of it four. A
saturated count rates without overflow.
================
*/
func TestDeliveryTierIsTheCaravanTier(t *testing.T) {
	for _, tiers := range []bool{false, true} {
		rt, c := traderFixture(t, false)
		rt.TradeTiers = tiers
		ref, _ := rt.deps.ItemReferences().ItemRefByCodename("ITEM_ETC_TRADE_WC_01")
		c.ActiveCOS.Container.Capacity = 4
		for _, count := range []int64{1, 39, 40, 111, 112, 159, 160} {
			var stacks []domain.InventoryRow
			for left := count; left > 0; left -= 40 {
				stacks = append(stacks, domain.InventoryRow{RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: min(left, 40)})
			}
			want, _ := rt.caravanTierRows(c, stacks)
			got := rt.TradeDeliveryTier(c, []domain.TradeDeliveryGoods{{Codename: ref.Codename, Count: count}})
			if got != want {
				t.Fatalf("tiers=%v count %d: delivery tier %d, caravan tier %d", tiers, count, got, want)
			}
		}
		if !tiers {
			continue
		}
		for count, want := range map[int64]uint8{160: 5, 112: 4, 111: 3, domain.TradeDeliveryMaxCount: 5} {
			if got := rt.TradeDeliveryTier(c, []domain.TradeDeliveryGoods{{Codename: ref.Codename, Count: count}}); got != want {
				t.Fatalf("count %d: %d stars, want %d", count, got, want)
			}
		}
	}
}

/*
================
TestDeliveryTierNeedsGoodsAndATransport

Nothing to rate reads no stars: no transport bag, no goods, or only
goods without a reference (never the transport's own cargo).
================
*/
func TestDeliveryTierNeedsGoodsAndATransport(t *testing.T) {
	rt, c := traderFixture(t, false)
	rt.TradeTiers = true
	ref, _ := rt.deps.ItemReferences().ItemRefByCodename("ITEM_ETC_TRADE_WC_01")
	c.ActiveCOS.Container.Rows = []domain.InventoryRow{{RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 40}}
	if tier, _ := rt.caravanTier(c); tier == 0 {
		t.Fatal("fixture: the transport's own cargo rates no stars")
	}
	for name, goods := range map[string][]domain.TradeDeliveryGoods{
		"no goods":     nil,
		"unknown good": {{Codename: "ITEM_ETC_TRADE_UNKNOWN", Count: 160}},
	} {
		if got := rt.TradeDeliveryTier(c, goods); got != 0 {
			t.Errorf("%s: %d stars", name, got)
		}
	}
	c.ActiveCOS.Container = nil
	if got := rt.TradeDeliveryTier(c, []domain.TradeDeliveryGoods{{Codename: ref.Codename, Count: 160}}); got != 0 {
		t.Errorf("no transport bag: %d stars", got)
	}
}
