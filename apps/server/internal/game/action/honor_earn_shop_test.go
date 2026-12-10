/*
===========================================================================

honor_earn_shop_test.go - an earned good's purchase: gold, honor, bound

Port-only, custom (wave 1 slice 3, commerce/honorgoods.go). A pet on the
Honor Shop costs gold and Activity Honor together: a short honor balance
refuses with the native 0xD4 and moves nothing, a paid purchase debits
both, and the delivered item is bound to its buyer.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
)

// The test pet's price: gold and honor rows.
const (
	earnShopGold  = 300
	earnShopHonor = 30
	earnShopPurse = 1000
)

/*
================
TestEarnedGoodPaysGoldAndHonorAndBinds
================
*/
func TestEarnedGoodPaysGoldAndHonorAndBinds(t *testing.T) {
	rt, c := merchantFixture(t)
	gold := int64(earnShopPurse)
	c.Gold = &gold
	c.MissionInventory = nil
	offer := rt.Commerce.Tabs[1][0]
	offer.Price, offer.Currency, offer.HonorPrice, offer.GuildPointPrice = earnShopGold, commerce.PaymentGold, earnShopHonor, 0
	offer.CharacterBound = true
	rt.Commerce.Tabs[1][0] = offer
	wallet := &recordingWallet{}
	rt.HonorWallet = wallet
	rt.HonorPoints = func(string, *domain.Character) uint32 { return uint32(wallet.balance) }
	buy := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopTab: 0, ShopSlot: 2, Quantity: 1}

	wallet.balance = earnShopHonor - 1
	res := trade(t, rt, c, buy)
	if len(res.Frames) != 1 || len(res.Frames[0].Payload) != 2 || res.Frames[0].Payload[1] != wire.ErrCodeNotEnoughHonor {
		t.Fatalf("short honor response = %+v, want {2, 0xD4}", res.Frames)
	}
	if goldOf(c) != earnShopPurse || wallet.balance != earnShopHonor-1 || len(c.MissionInventory) != 0 {
		t.Fatalf("short honor mutated state: gold=%d honor=%d inv=%d", goldOf(c), wallet.balance, len(c.MissionInventory))
	}

	wallet.balance = earnShopHonor
	trade(t, rt, c, buy)
	if goldOf(c) != earnShopPurse-earnShopGold || wallet.balance != 0 || len(c.MissionInventory) != 1 {
		t.Fatalf("settled: gold=%d honor=%d inv=%d", goldOf(c), wallet.balance, len(c.MissionInventory))
	}
	if !c.MissionInventory[0].CharacterBound {
		t.Fatalf("delivered %+v, want it bound to the buyer", c.MissionInventory[0])
	}
}
