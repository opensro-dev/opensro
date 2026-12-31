/*
===========================================================================

honor_cap_shop_test.go - an earned good's daily cap at the counter

Port-only, custom (wave 1 slice 3, commerce/honorcaps.go). Three Gacha
Cards a day: the fourth buy is refused with a private notice and moves
nothing; the spends are noted under the card's own source; an unbound
copy of the same item (an ordinary shop) is not capped.

===========================================================================
*/
package action

import (
	"bytes"
	"fmt"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
)

// The card's price and the fixture's balances.
const (
	capShopCard      = "ITEM_MALL_GACHA_CARD"
	capShopCardHonor = 8
	capShopDaily     = 3
	capShopHonor     = 100
	capShopGold      = 1000
)

/*
================
capShopFixture

A merchant whose first offer is the Gacha Card for honor, bound or not.
================
*/
func capShopFixture(t *testing.T, bound bool) (*Runtime, *enterworld.Character, *recordingWallet) {
	t.Helper()
	rt, c := merchantFixture(t)
	gold := int64(capShopGold)
	c.Gold = &gold
	c.MissionInventory = nil
	offer := rt.Commerce.Tabs[1][0]
	ref := *offer.Ref
	ref.Codename = capShopCard
	offer.Ref = &ref
	offer.Price, offer.Currency, offer.HonorPrice, offer.GuildPointPrice = capShopCardHonor, commerce.PaymentHonor, 0, 0
	offer.CharacterBound = bound
	rt.Commerce.Tabs[1][0] = offer
	wallet := &recordingWallet{balance: capShopHonor}
	rt.HonorWallet = wallet
	rt.HonorPoints = func(string, *domain.Character) uint32 { return uint32(wallet.balance) }
	return rt, c, wallet
}

/*
================
TestEarnedCardCapRefusesTheFourth
================
*/
func TestEarnedCardCapRefusesTheFourth(t *testing.T) {
	rt, c, wallet := capShopFixture(t, true)
	buy := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopTab: 0, ShopSlot: 2, Quantity: 1}
	for i := 0; i < capShopDaily; i++ {
		trade(t, rt, c, buy)
	}
	source := commerce.HonorShopSource(capShopCard)
	if wallet.bySource[source] != capShopDaily*capShopCardHonor {
		t.Fatalf("spends by source = %v, want %d under %s", wallet.bySource, capShopDaily*capShopCardHonor, source)
	}
	balance, items := wallet.balance, len(c.MissionInventory)
	res := trade(t, rt, c, buy)
	if wallet.balance != balance || len(c.MissionInventory) != items {
		t.Fatalf("the fourth card moved state: honor %d -> %d, rows %d -> %d", balance, wallet.balance, items, len(c.MissionInventory))
	}
	want := wire.StatusNotificationFrame(fmt.Sprintf(honorCapAccountNotice, capShopDaily, "Gacha Cards"))
	noticed := false
	for _, frame := range res.Frames {
		noticed = noticed || (frame.Opcode == want.Opcode && bytes.Equal(frame.Payload, want.Payload))
	}
	if !noticed {
		t.Fatalf("refusal frames %+v name no cap", res.Frames)
	}
}

/*
================
TestUnboundCardIsNotCapped
================
*/
func TestUnboundCardIsNotCapped(t *testing.T) {
	rt, c, wallet := capShopFixture(t, false)
	buy := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopTab: 0, ShopSlot: 2, Quantity: 1}
	for i := 0; i <= capShopDaily; i++ {
		trade(t, rt, c, buy)
	}
	if wallet.spent != (capShopDaily+1)*capShopCardHonor {
		t.Fatalf("spent %d, want %d: an unbound card was capped", wallet.spent, (capShopDaily+1)*capShopCardHonor)
	}
}

/*
================
TestAccountsCardsCountAgainstEachCharacter

The account's other character already bought two today: one is left, and
the next buy moves nothing.
================
*/
func TestAccountsCardsCountAgainstEachCharacter(t *testing.T) {
	rt, c, wallet := capShopFixture(t, true)
	wallet.altSpent = map[string]uint64{commerce.HonorShopSource(capShopCard): (capShopDaily - 1) * capShopCardHonor}
	buy := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopTab: 0, ShopSlot: 2, Quantity: 1}
	for range capShopDaily {
		trade(t, rt, c, buy)
	}
	if wallet.spent != capShopCardHonor {
		t.Fatalf("spent %d, want one card's %d", wallet.spent, capShopCardHonor)
	}
}

/*
================
TestBoosterCapStaysTheCharacters
================
*/
func TestBoosterCapStaysTheCharacters(t *testing.T) {
	const booster = "ITEM_MALL_100_EXP_SCROLL_1TIME"
	cap, _, capped := commerce.HonorDailyCapFor(booster)
	if !capped || cap.PerAccount {
		t.Fatalf("booster cap %+v (capped %t), want one per character", cap, capped)
	}
	rt, c, wallet := capShopFixture(t, true)
	wallet.altSpent = map[string]uint64{commerce.HonorShopSource(booster): capShopHonor}
	if used, err := rt.honorCapUsed(c, cap); err != nil || used != 0 {
		t.Fatalf("used %d (%v): another character's boosters count", used, err)
	}
}
