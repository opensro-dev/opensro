/*
===========================================================================

tradedelivery_thief_test.go - the Trade Festival observer and thieves:
which goods pickups it is told, whether they are a real theft, and the
thieves' sales it sees

===========================================================================
*/
package action

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// thiefAccount is the fixture thief's account.
	thiefAccount = "thief-account"
	// victimAlias is a player trader's job alias.
	victimAlias = "Merchant"
)

/*
================
thiefDeliveryFixture

A suited thief with an empty transport and the recorder installed, and
the division's roster with the given goods owners added.
================
*/
func thiefDeliveryFixture(t *testing.T, owners ...*enterworld.Character) (*Runtime, *enterworld.Character, *deliveryRecorder) {
	t.Helper()
	rt, c, recorder := deliveryFixture(t, true)
	c.AccountID = thiefAccount
	c.MissionInventory = c.MissionInventory[:1]
	deps := rt.deps.(*enterworld.Deps)
	roster := fixtureCharacters(deps.Characters)
	roster[testDivision] = append(roster[testDivision], owners...)
	return rt, c, recorder
}

/*
================
dropGoods

count of the fixture's good on the ground at the thief's feet.
================
*/
func dropGoods(rt *Runtime, c *enterworld.Character, count uint16, owner, lostTo, shedBy string) grounditem.Item {
	ref := rt.deps.ItemReferences().(cosTestItemSource).staticItemSource["ITEM_ETC_TRADE_WC_01"]
	spawn := simulation.SeedWorldState(c).Spawn
	return rt.Ground.Add(testDivision, grounditem.Item{
		RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: count,
		TradeOwner: owner, LostTo: lostTo, ShedBy: shedBy, DroppedAt: rt.Now(),
		Position: grounditem.Point{RegionID: spawn.RegionID, X: float32(spawn.X), Z: float32(spawn.Z)},
	})
}

/*
================
pickUp
================
*/
func pickUp(rt *Runtime, c *enterworld.Character, item grounditem.Item) {
	rt.grantPickup(testDivision, simulation.WorldKey(testDivision, c.Name), c, c.Snapshot(), item, rt.handlerDoors())
}

/*
================
playerTrader

A player trader of account carrying victimAlias.
================
*/
func playerTrader(account string) *enterworld.Character {
	return &enterworld.Character{ID: 51, Name: "Victim", AccountID: account, Job: domain.CharacterJob{Alias: victimAlias, Type: domain.JobTrader}}
}

/*
================
TestThiefPickupIsToldWithItsTheft

A thief's goods pickup is told: fresh into an empty transport, then
joining. It is a real theft only for a player trader's goods of another
account that the thief's own account killed for; an AI caravan's goods,
the thief's own account's trader, another killer's kill, goods no kill
dropped and an alias no character carries are not.
================
*/
func TestThiefPickupIsToldWithItsTheft(t *testing.T) {
	ai := &enterworld.Character{ID: 77, Name: "[AI]Trader_Jin", RuntimeOnly: true, Job: domain.CharacterJob{Alias: victimAlias, Type: domain.JobTrader}}
	cases := map[string]struct {
		owner  *enterworld.Character
		lostTo string
		theft  bool
	}{
		"player trader":      {owner: playerTrader("victim-account"), lostTo: thiefAccount, theft: true},
		"ai caravan":         {owner: ai, lostTo: thiefAccount},
		"own account":        {owner: playerTrader(thiefAccount), lostTo: thiefAccount},
		"another killer":     {owner: playerTrader("victim-account"), lostTo: "someone-else"},
		"no kill":            {owner: playerTrader("victim-account")},
		"alias nobody holds": {lostTo: thiefAccount},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			var owners []*enterworld.Character
			if tc.owner != nil {
				owners = append(owners, tc.owner)
			}
			rt, c, recorder := thiefDeliveryFixture(t, owners...)
			pickUp(rt, c, dropGoods(rt, c, 5, victimAlias, tc.lostTo, victimAlias))
			pickUp(rt, c, dropGoods(rt, c, 5, victimAlias, tc.lostTo, victimAlias))
			want := []stolenPickup{{fresh: true, theft: tc.theft}, {fresh: false, theft: tc.theft}}
			if len(c.ActiveCOS.Container.Rows) == 0 || !reflect.DeepEqual(recorder.stolen, want) {
				t.Fatalf("told %+v, want %+v (cargo %d rows)", recorder.stolen, want, len(c.ActiveCOS.Container.Rows))
			}
		})
	}
}

/*
================
TestThiefPickupsNotTold

The thief's own shed haul picked back up and Job War goods are not
told; neither is any pickup with the switch off.
================
*/
func TestThiefPickupsNotTold(t *testing.T) {
	rt, c, recorder := thiefDeliveryFixture(t, playerTrader("victim-account"))
	pickUp(rt, c, dropGoods(rt, c, 5, victimAlias, thiefAccount, c.Name))
	pickUp(rt, c, dropGoods(rt, c, 5, jobwar.Marker("run"), thiefAccount, victimAlias))
	if len(c.ActiveCOS.Container.Rows) == 0 || len(recorder.stolen) != 0 {
		t.Fatalf("told %+v", recorder.stolen)
	}
	rt.TradeDeliveryObserver = nil
	pickUp(rt, c, dropGoods(rt, c, 5, victimAlias, thiefAccount, victimAlias))
	if len(recorder.stolen) != 0 {
		t.Fatalf("told with the switch off: %+v", recorder.stolen)
	}
}

/*
================
TestThiefSaleOfStolenGoodsIsTold

A thief's sale of stolen goods at the thieves' merchant is told with the
good and the count sold.
================
*/
func TestThiefSaleOfStolenGoodsIsTold(t *testing.T) {
	rt, c, recorder := thiefDeliveryFixture(t, playerTrader("victim-account"))
	pickUp(rt, c, dropGoods(rt, c, 5, victimAlias, thiefAccount, victimAlias))
	source := rt.deps.ItemReferences().(cosTestItemSource)
	if _, err := enterworld.BuildCOSRecord(c.ActiveCOS, source.characters[c.ActiveCOS.Codename], source); err != nil {
		t.Fatal(err)
	}
	trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeCosShopSell, CosGID: c.ActiveCOS.GID, NpcGID: 17, SourceSlot: 0, Quantity: 2})
	want := []domain.TradeDeliveryGoods{{Codename: "ITEM_ETC_TRADE_WC_01", Count: 2}}
	if !reflect.DeepEqual(recorder.sales, want) {
		t.Fatalf("told sales %+v, want %+v", recorder.sales, want)
	}
}

/*
================
TestThiefDeliverySaleRules

The thief's delivery test alone: its own goods, Job War goods, another
merchant than the thieves', a trader's suit and an AI thief are never
deliveries.
================
*/
func TestThiefDeliverySaleRules(t *testing.T) {
	rt, c := traderFixture(t, true)
	npc := rt.NpcRoster[0]
	row := c.MissionInventory[1]
	stolen := inventory.Item{RefObjID: row.RefObjID, Codename: row.Codename, TypeFlags: row.TypeFlags, Quantity: 2, TradeOwner: victimAlias}
	if !thiefDeliverySale(c, npc, stolen) {
		t.Fatal("a sale of stolen goods at the thieves' merchant is not a delivery")
	}
	own := stolen
	own.TradeOwner = c.Job.Alias
	marked := stolen
	marked.TradeOwner = jobwar.Marker("run")
	plain := npc
	plain.TalkFlags = simulation.NpcTalkFlagSpecialTrade
	agent := *c
	agent.RuntimeOnly = true
	_, traderC := traderFixture(t, false)
	for name, delivered := range map[string]bool{
		"own goods":      thiefDeliverySale(c, npc, own),
		"job war goods":  thiefDeliverySale(c, npc, marked),
		"special trader": thiefDeliverySale(c, plain, stolen),
		"ai thief":       thiefDeliverySale(&agent, npc, stolen),
		"trader suit":    thiefDeliverySale(traderC, npc, stolen),
	} {
		if delivered {
			t.Errorf("%s is a delivery", name)
		}
	}
}
