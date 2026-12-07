/*
===========================================================================

nasrun_shop_test.go - the Devil's Spirit goods' purchase

Port-only, not native (#3456 step 3b, folded in #5860). The goods price
in Activity Honor since the fold: an honor purchase checks and debits
the permanent balance inside its own door, refused with the native 0xD4
when short, never touches gold for the honor row, and the goods travel
in the ordinary offers list — a client built before the port reads the
native stock alone because no unknown payment kind is on the wire.

===========================================================================
*/
package action

import (
	"encoding/json"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestSpiritOfferSpendsHonorNotGold
================
*/
func TestSpiritOfferSpendsHonorNotGold(t *testing.T) {
	rt, c := merchantFixture(t)
	gold := int64(1000)
	c.Gold = &gold
	c.MissionInventory = nil
	offer := rt.Commerce.Tabs[1][0]
	offer.Price, offer.Currency, offer.HonorPrice, offer.GuildPointPrice = 60, commerce.PaymentHonor, 0, 0
	rt.Commerce.Tabs[1][0] = offer
	wallet := &recordingWallet{}
	rt.HonorWallet = wallet
	rt.HonorPoints = func(string, *domain.Character) uint32 { return uint32(wallet.balance) }

	// Short (50 < 60): the native not-enough-honor refusal, and
	// nothing moves.
	wallet.balance = 50
	res := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopTab: 0, ShopSlot: 2, Quantity: 1})
	if len(res.Frames) != 1 || len(res.Frames[0].Payload) != 2 || res.Frames[0].Payload[1] != wire.ErrCodeNotEnoughHonor {
		t.Fatalf("short honor response = %+v, want {2, 0xD4}", res.Frames)
	}
	if goldOf(c) != 1000 || wallet.balance != 50 || len(c.MissionInventory) != 0 {
		t.Fatalf("short honor mutated state: gold=%d honor=%d inv=%d", goldOf(c), wallet.balance, len(c.MissionInventory))
	}

	// Enough (130 >= 60): the honor pays, gold is untouched, and the
	// buyer is told the new balance.
	wallet.balance = 130
	res = trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopTab: 0, ShopSlot: 2, Quantity: 1})
	if goldOf(c) != 1000 || wallet.balance != 70 || len(c.MissionInventory) != 1 {
		t.Fatalf("settled state: gold=%d honor=%d inv=%d, want 1000/70/1", goldOf(c), wallet.balance, len(c.MissionInventory))
	}
	notified := false
	for _, frame := range res.Frames {
		if frame.Opcode == wire.NotificationFrame("").Opcode {
			notified = true
		}
	}
	if !notified {
		t.Fatal("the buyer was not told the new balance")
	}
}

/*
================
TestSpiritGoodsTravelWithTheStock

A client built before the Devil's Spirit goods must read the native
stock alone, so no unknown payment rides the wire: since the #5860 fold
the goods carry the native honor kind and travel in offers like any
honor price.
================
*/
func TestSpiritGoodsTravelWithTheStock(t *testing.T) {
	rt, c := merchantFixture(t)
	gold := rt.Commerce.Tabs[1][0]
	spirit := gold
	spirit.Slot, spirit.Price, spirit.Currency = 3, 60, commerce.PaymentHonor
	rt.Commerce.Tabs[1] = append(rt.Commerce.Tabs[1], spirit)
	var p shopProjection
	if err := json.Unmarshal(rt.shopCatalog(testDivision, c, 17).Payload, &p); err != nil {
		t.Fatal(err)
	}
	if len(p.Offers) != 2 {
		t.Fatalf("offers = %+v, want the gold offer and the honor spirit together", p.Offers)
	}
	// The fixture's gold row carries no kind byte; the spirit must
	// carry the native honor kind (32), never a port-only one.
	for _, o := range p.Offers {
		if o.Slot == 3 && o.Currency != commerce.PaymentHonor {
			t.Fatalf("spirit offer currency %d, want the honor kind %d", o.Currency, commerce.PaymentHonor)
		}
	}
}

/*
================
TestAMerchantBuysASpiritForNothing

A Spirit is bought with honor; selling it for gold would turn honor
into gold. The merchant takes it (owner, 2026-12-06: a second Spirit
must be sellable) but pays 0, even when its row names a price.
================
*/
func TestAMerchantBuysASpiritForNothing(t *testing.T) {
	rt, c := merchantFixture(t)
	gold := int64(1000)
	c.Gold = &gold
	c.MissionInventory = nil
	offer := rt.Commerce.Tabs[1][0]
	// The item source's own row is the offer's, so the bag row the buy
	// makes and the sale's lookup agree that it is a Spirit (3/1/14).
	offer.Ref.TypeIDs = [4]int64{3, 1, 14, 1}
	offer.Price, offer.Stack = 100, 1
	rt.Commerce.Tabs[1][0] = offer
	trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: 17, ShopSlot: 2, Quantity: 1})
	if len(c.MissionInventory) != 1 || goldOf(c) != 900 {
		t.Fatalf("setup buy: inv=%d gold=%d", len(c.MissionInventory), goldOf(c))
	}
	slot := c.MissionInventory[0].Slot
	res := trade(t, rt, c, wire.ItemMoveRequest{MovementType: 9, NpcGID: 17, SourceSlot: uint8(slot), Quantity: 1})
	if len(res.Frames) == 0 || res.Frames[0].Payload[0] != 1 {
		t.Fatalf("sale = %+v, want success", res.Frames)
	}
	if len(c.MissionInventory) != 0 || goldOf(c) != 900 {
		t.Fatalf("a Spirit sold for gold: inv=%d gold=%d", len(c.MissionInventory), goldOf(c))
	}
}
