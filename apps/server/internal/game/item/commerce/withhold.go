/*
===========================================================================

withhold.go - goods a port-only rule keeps off every NPC shelf

A shard rule that keeps an item out of NPC shops (progression.SunEventOnly)
removes its offers from the loaded catalogue once, before any shop reads
it, so the shop window, the purchase, the trade sale and the website's NPC
goods all agree. The removed offers' slots stay unused: every other offer
keeps the tab and slot the client's own refshopgoods gives it.

The Battle Arena store's tabs are left alone (owner 2026-11-26): that
store lists the later client's stock exactly, its degree-9 Seal of Sun
goods included, and what it lists is arenastore.go's one table.

===========================================================================
*/
package commerce

import "opensro.online/server/internal/game/enterworld"

/*
================
Catalog.WithholdGoods

Removes every offer whose item, or any item its package holds, excluded
names, outside the arena store's tabs; the count is the offers removed.
================
*/
func (c *Catalog) WithholdGoods(excluded func(*enterworld.ItemRef) bool) int {
	return c.withholdOffers(func(offer Offer) bool { return offerHolds(offer, excluded) })
}

/*
================
Catalog.WithholdEarnedGoods

Removes the earned goods (the Honor Shop's bound offers, honorgoods.go)
whose item the Item Mall sells for honor instead (mallhonor.go); the
count is the offers removed. A shop's own unbound stock of the same
item - a stable's horse - stays.
================
*/
func (c *Catalog) WithholdEarnedGoods(codenames map[string]bool) int {
	return c.withholdOffers(func(offer Offer) bool {
		return offer.CharacterBound && offer.Ref != nil && codenames[offer.Ref.Codename]
	})
}

/*
================
Catalog.Emptied

Whether a withholding pass took every good off the tab. No authored tab
is empty, so such a tab is only ever the port's doing, and the shop
window leaves it out rather than show an empty page.
================
*/
func (c *Catalog) Emptied(tab int32) bool {
	return c.emptied[tab]
}

/*
================
Catalog.withholdOffers

Removes every offer withheld names outside the arena store's tabs, and
notes each tab it leaves empty; the count is the offers removed.
================
*/
func (c *Catalog) withholdOffers(withheld func(Offer) bool) int {
	removed := 0
	arena := c.arenaStoreTabIDs()
	for tab, offers := range c.Tabs {
		if arena[tab] || len(offers) == 0 {
			continue
		}
		kept := offers[:0]
		for _, offer := range offers {
			if withheld(offer) {
				removed++
				continue
			}
			kept = append(kept, offer)
		}
		c.Tabs[tab] = kept
		if len(kept) == 0 {
			c.markEmptied(tab)
		}
	}
	return removed
}

/*
================
Catalog.markEmptied
================
*/
func (c *Catalog) markEmptied(tab int32) {
	if c.emptied == nil {
		c.emptied = map[int32]bool{}
	}
	c.emptied[tab] = true
}

/*
================
offerHolds
================
*/
func offerHolds(offer Offer, excluded func(*enterworld.ItemRef) bool) bool {
	if offer.Ref != nil && excluded(offer.Ref) {
		return true
	}
	for _, content := range offer.Contents {
		if content.Ref != nil && excluded(content.Ref) {
			return true
		}
	}
	return false
}

/*
================
MallCatalog.WithholdPackagesHolding

Removes every mall offer whose package holds an item excluded names; the
count is the offers removed. Like the NPC shelves above, the removed
offers' slots stay unused: every other good keeps its mall address, and
a purchase of a withheld address finds no offer and is refused.
================
*/
func (c *MallCatalog) WithholdPackagesHolding(excluded func(refObjID uint32) bool) int {
	kept, removed := c.Offers[:0], 0
	for _, offer := range c.Offers {
		if packageHolds(offer.ItemIDs, excluded) {
			removed++
			continue
		}
		kept = append(kept, offer)
	}
	c.Offers = kept
	return removed
}

/*
================
packageHolds
================
*/
func packageHolds(itemIDs []uint32, excluded func(refObjID uint32) bool) bool {
	for _, id := range itemIDs {
		if excluded(id) {
			return true
		}
	}
	return false
}
