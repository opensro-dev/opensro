/*
===========================================================================

arenastore.go - paying the Battle Arena store in arena coins

Port-only, not native to v1.150 (#3910), live only while SRO_BATTLE_ARENA
stocks the store (commerce/arenastore.go): no other offer carries a coin
price, so with the switch off nothing here runs.

The store charges each package's gold row and its arena coin row
together. The coins are items: the v1.188 server counts every bag stack
of ITEM_ETC_ARENA_COIN (its shop token-slot finder), refuses a short
count with 0x184D (its shop-payment check, after gold's 0x180F, as the
purchase checks here) and takes the price from those stacks. A transport
cannot pay: its bag holds trade goods, and the store sells none.

INFERENCE: the goods take their slots before the coins leave, so a
stack the price empties never makes room for the purchase (the
reference server's spend runs on the payment rows its check gathered;
its order against the grant is not read). The shop inventory frame
names the emptied slots (emptiedSlots), and the coin offers travel
apart from the native stock (shopProjection.ArenaOffers), because a
client built before them refuses the unknown coin row and loses its
session on it, as the token goods do.

===========================================================================
*/
package action

import (
	"math"

	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
)

/*
================
arenaCoinPrice

The coins quantity packages of offer cost; false when the product
overflows.
================
*/
func arenaCoinPrice(offer commerce.Offer, quantity uint16) (uint64, bool) {
	if quantity == 0 || offer.ArenaCoinPrice > math.MaxUint32/uint64(quantity) {
		return 0, false
	}
	return offer.ArenaCoinPrice * uint64(quantity), true
}

/*
================
arenaCoinAdmission

The payment check's coin leg: 0 when the offer has no coin row or the
buyer's bag holds the price, else the refusal to answer. A COS buy, or
a price past the counter, answers the silent generic code the retail
client cannot compose.
================
*/
func arenaCoinAdmission(inv *inventory.Inventory, offer commerce.Offer, quantity uint16, isCOS bool) uint8 {
	if offer.ArenaCoinPrice == 0 {
		return 0
	}
	price, valid := arenaCoinPrice(offer, quantity)
	if isCOS || !valid {
		return wire.ErrCodeInvalidRequest
	}
	if inv.BagCount(battlearena.CoinCodename) < price {
		return wire.ErrCodeNotEnoughArenaCoin
	}
	return 0
}

/*
================
spendArenaCoins

Takes the price from the bag's coin stacks, lowest slot first; true
with nothing taken for an offer with no coin row, false (nothing taken)
when the bag no longer holds the price.
================
*/
func spendArenaCoins(inv *inventory.Inventory, offer commerce.Offer, quantity uint16) bool {
	if offer.ArenaCoinPrice == 0 {
		return true
	}
	price, valid := arenaCoinPrice(offer, quantity)
	if !valid {
		return false
	}
	_, spent := inv.SpendFromBag(battlearena.CoinCodename, price)
	return spent
}

/*
================
emptiedSlots

The slots before held a row in and items no longer does, in before's
order: what a transaction took out whole (a buy's coin stacks).
================
*/
func emptiedSlots(items []inventory.Item, before []inventory.Item) []uint8 {
	held := map[uint8]bool{}
	for _, item := range items {
		held[item.Slot] = true
	}
	var emptied []uint8
	for _, old := range before {
		if !held[old.Slot] {
			emptied = append(emptied, old.Slot)
		}
	}
	return emptied
}
