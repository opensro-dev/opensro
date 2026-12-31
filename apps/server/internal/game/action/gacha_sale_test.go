/*
===========================================================================
gacha_sale_test.go - a legitimate event seal sells once regardless of source
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/grounditem"
	"testing"
)

/*
================
TestEarnedCardAndOldSealVoucher
================
*/
func TestEarnedCardAndOldSealVoucher(t *testing.T) {
	for _, tier := range []string{"A", "B", "C"} {
		rt, c, request := gachaFixture(t)
		rt.GachaEarnSources = true
		card := rt.pickupItem(grounditem.Item{Codename: gacha.CardCodename}, 1)
		if !card.CharacterBound || card.RewardSale || !card.Body().CharacterBound {
			t.Fatal("unlocked card")
		}
		rt.GachaRoll = func() (uint32, error) { return 0, nil }
		if _, why := rt.HandleGachaRoll(testDivision, c, request); why != "" {
			t.Fatal(why)
		}
		v := &c.MissionInventory[0]
		if !v.CharacterBound || v.RewardSale {
			t.Fatal("voucher not bound")
		}
		v.CharacterBound = false
		ref, ok := rt.deps.ItemReferences().ItemRefByID(uint32(v.MagicOptions[0]))
		if !ok {
			t.Fatal("no prize")
		}
		ref.Codename = "ITEM_EVENT_CH_SWORD_09_" + tier + "_RARE"
		ref.TypeIDs = [4]int64{3, 1, 6, 2}
		if _, skip, err := rt.redeemGachaVoucher(c, boundGachaCardSlot); skip || err != nil {
			t.Fatalf("redemption %v", err)
		}
		if len(c.MissionInventory) != 1 || !commerce.RewardSaleAllowed(c.MissionInventory[0]) {
			t.Fatalf("no sale: %+v", c.MissionInventory)
		}
	}
}

/*
================
TestGachaInvalidTicketPreserved

A draw replaces a single card in place. Never burn a stack or consume
an operator-bound item while creating a tradeable reward.
================
*/
func TestGachaInvalidTicketPreserved(t *testing.T) {
	for _, forged := range []bool{false, true} {
		rt, c, request := gachaFixture(t)
		rt.GachaEarnSources = true
		row := &c.MissionInventory[0]
		row.ForgeBound = forged
		if !forged {
			row.StackCount = 2
		}
		count, code := row.StackCount, row.Codename
		rt.GachaRoll = func() (uint32, error) { t.Fatal("rolled invalid ticket"); return 0, nil }
		if _, why := rt.HandleGachaRoll(testDivision, c, request); why == "" || c.MissionInventory[0].StackCount != count || c.MissionInventory[0].Codename != code {
			t.Fatal("consumed invalid ticket")
		}
	}
}
