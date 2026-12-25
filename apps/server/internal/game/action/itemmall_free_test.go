/*
===========================================================================

itemmall_free_test.go - an account's free goods, once each

===========================================================================
*/
package action

import (
	"encoding/json"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
freeGoodsTestAuthority
================
*/
type freeGoodsTestAuthority struct {
	*mallTestAuthority
	taken map[string]bool
}

func (a *freeGoodsTestAuthority) PurchaseMall(c *domain.Character, cost domain.MallBalance, grant func(rows []domain.InventoryRow, earnedOnly bool) ([]domain.InventoryRow, error)) (domain.MallBalance, error) {
	balance, err := a.mallTestAuthority.PurchaseMall(c, cost, grant)
	if err == nil && cost.FreeGood != "" {
		a.taken[cost.FreeGood] = true
	}
	return balance, err
}

/*
================
TestFreeGoods
================
*/
func TestFreeGoods(t *testing.T) {
	rt, c, plain, request := mallFixture()
	authority := &freeGoodsTestAuthority{mallTestAuthority: plain, taken: map[string]bool{}}
	rt.mallAuthority = authority
	offer := &rt.mallCatalog.Offers[0]
	offer.Code, offer.GiftSilk = "PACKAGE_X", 0
	listed := true
	rt.FreeGoods = func(string) bool { return listed }
	rt.FreeGoodsTaken = func(*domain.Character) (map[string]bool, error) { return authority.taken, nil }

	shown := rt.buyerMall(testDivision, c).Offers[0]
	if shown.Silk != 0 || shown.Worth != 30 || shown.PurchaseLimit != 1 || shown.PackageID == offer.PackageID {
		t.Fatalf("listed as %+v", shown)
	}
	if offer.Silk != 30 || offer.Worth != 0 {
		t.Fatal("the shard's own list changed")
	}
	var pushed mallProjection
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) {
		if err := json.Unmarshal(frames[0].Payload, &pushed); err != nil {
			t.Fatal(err)
		}
	}
	rt.PushMall(testDivision, c)
	if !pushed.Pushed || len(pushed.Offers) != 1 || pushed.Offers[0].Worth != 30 {
		t.Fatalf("pushed %+v", pushed)
	}
	request.Package, request.Quantity, request.Points = shown.PackageID, 1, 0
	buy := func() bool {
		payload, err := request.Encode()
		if err != nil {
			t.Fatal(err)
		}
		result := rt.HandleMallPurchase(testDivision, c, payload)
		return len(result.Frames) > 1
	}
	listed = false
	if buy() {
		t.Fatal("took it without being listed")
	}
	listed = true
	if !buy() || !authority.taken["PACKAGE_X"] || plain.balance.Silk != 100 {
		t.Fatalf("not taken for nothing: %+v, %+v", authority.taken, plain.balance)
	}
	if buy() {
		t.Fatal("took it twice")
	}
	if again := rt.buyerMall(testDivision, c).Offers[0]; again.Silk != 30 || again.Worth != 0 {
		t.Fatalf("after taking it: %+v", again)
	}
	offer.GiftSilk = 2
	authority.taken = map[string]bool{}
	if mixed := rt.buyerMall(testDivision, c).Offers[0]; mixed.Worth != 0 {
		t.Fatal("a price in two currencies became free")
	}
}

/*
================
TestFreeGoodNeverLeavesTheAccount

A free good is bound under every rule, also the one that lets earned Silk's
goods be traded, and no way to another player or to gold takes it.
================
*/
func TestFreeGoodNeverLeavesTheAccount(t *testing.T) {
	for _, paid := range []bool{false, true} {
		rt, c, plain, request := mallEarnedFixture(domain.MallBalance{Silk: 100, EarnedSilk: 100}, true)
		rt.PaidSilk = paid
		rt.mallAuthority = &freeGoodsTestAuthority{mallTestAuthority: plain, taken: map[string]bool{}}
		rt.mallCatalog.Offers[0].Code = "PACKAGE_X"
		rt.FreeGoods = func(string) bool { return true }
		rt.FreeGoodsTaken = func(*domain.Character) (map[string]bool, error) { return nil, nil }
		request.Package = rt.buyerMall(testDivision, c).Offers[0].PackageID
		payload, err := request.Encode()
		if err != nil {
			t.Fatal(err)
		}
		rt.HandleMallPurchase(testDivision, c, payload)
		row := boughtRow(t, c)
		slot := uint8(row.Slot)
		if !row.CharacterBound || !row.AccountSupply || row.EarnedBought || plain.balance.Silk != 100 {
			t.Fatalf("paid %v: delivered %+v for %+v", paid, row, plain.balance)
		}
		item := invItemsFromRowsWithin([]domain.InventoryRow{row}, int64(inventory.BagEnd(c)))[0]
		_, exchange := rt.exchangeOfferable(c, slot)
		_, stall := rt.stallOfferable(testDivision, c, slot)
		// The market asks with these arguments (public_market.go).
		market := rt.Tradeable(row.Codename, row.ForgeBound || row.CharacterBound, row.EarnedBought, row.Summon)
		if exchange == 0 || stall == 0 || market || rt.guildStorableItem(item) {
			t.Fatalf("paid %v: exchange %#x, stall %#x, market %v, guild storage %v", paid, exchange, stall, market, rt.guildStorableItem(item))
		}
		if inside := (&domain.COSContainer{Rows: []domain.InventoryRow{row}}); rt.carriedRowsTradeable(inside) {
			t.Fatalf("paid %v: a traded pet may carry it", paid)
		}
		if drops := rt.deathDropSlots(c); drops[slot].Droppable {
			t.Fatalf("paid %v: a killer may take it", paid)
		}
		rt.HandleItemMove(testDivision, c, encodeMove(t, wire.ItemMoveRequest{MovementType: wire.MoveTypeGroundDrop, SourceSlot: slot}))
		if kept := boughtRow(t, c); kept.Slot != row.Slot {
			t.Fatalf("paid %v: it moved to %d", paid, kept.Slot)
		}
	}
}
