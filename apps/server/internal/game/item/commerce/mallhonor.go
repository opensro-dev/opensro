/*
===========================================================================

mallhonor.go - the Honor Shop's mall goods back in the Item Mall

Port-only, custom (owner 2026-12-11). While SRO_HONOR_EARN_GOODS lists
the earned goods, the switches that keep goods off the silk mall
(SRO_MALL_POWER_ITEMS_OFF, SRO_MALL_P2W_SCROLLS_OFF and the earned
goods' own pets and vehicles) left the Item Mall without them and the
Honor Shop's alchemy stone tab full of them. The owner moved them back:
"put them back, but they are available at same price as in storage
honor shops. Activity honor + gold how it is now."

So a package a withholding pass removed is listed again, at its own
mall address, when the Honor Shop sells every item it holds: priced as
the Honor Shop prices those items, Activity Honor and gold, and never
for silk. The Honor Shop then drops the goods the mall sells
(Catalog.WithholdEarnedGoods). A package the silk mall still sells is
the rule's to move or keep (mallhonorrule.go); a rental stays withheld (the Honor Shop sells
nothing for a term); so does a package holding anything the Honor Shop
does not sell. The skin change scroll is never relisted: its honor
rises with each of its buyer's changes, a price only the Honor Shop's
counter applies (skinchange_rules.go).

===========================================================================
*/
package commerce

import (
	"math"
	"slices"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
)

/*
================
MallHonorPrice

One item's Honor Shop price: its Activity Honor and its gold.
================
*/
type MallHonorPrice struct {
	Honor uint64
	Gold  uint64
}

/*
================
MallHonorPrices

The Honor Shop's price of each earned good, by codename, from the list
HonorEarnGoods builds. Every honor shop lists the same goods at the
same price, so the first listing names it. A good sold for honor alone
has no gold; a gold good's honor rides its second price row.
================
*/
func MallHonorPrices(goods []ExtraGood) map[string]MallHonorPrice {
	prices := make(map[string]MallHonorPrice, len(goods))
	for _, good := range goods {
		if _, seen := prices[good.Codename]; seen || !good.CharacterBound {
			continue
		}
		if good.Codename == enterworld.SkinChangeScrollCodename {
			continue
		}
		if good.Currency == PaymentHonor {
			prices[good.Codename] = MallHonorPrice{Honor: good.Price}
			continue
		}
		if good.HonorPrice > 0 || (good.Price > 0 && TransportTiersEnabled() && slices.Contains(honorTransports, good.Codename)) {
			prices[good.Codename] = MallHonorPrice{Honor: good.HonorPrice, Gold: good.Price}
		}
	}
	return prices
}

/*
================
MallCatalog.RelistForHonor

Lists again, in the catalogue's own order and at their own addresses,
the offers of loaded (the catalogue before its withholding passes) that
the passes removed and whose every item prices names, each at the
Honor Shop's price (honorOffer). Returns the codenames the mall now
sells for honor, for the Honor Shop to drop.
================
*/
func (c *MallCatalog) RelistForHonor(loaded []MallPackage, prices map[string]MallHonorPrice) map[string]bool {
	kept := make(map[MallAddress]bool, len(c.Offers))
	for _, offer := range c.Offers {
		kept[offer.MallAddress] = true
	}
	moved := map[string]bool{}
	offers := make([]MallPackage, 0, len(loaded))
	for _, offer := range loaded {
		if kept[offer.MallAddress] {
			offers = append(offers, offer)
			continue
		}
		relisted, ok := honorOffer(offer, prices)
		if !ok {
			continue
		}
		offers = append(offers, relisted)
		for _, content := range offer.Contents {
			moved[content.Ref.Codename] = true
		}
	}
	c.Offers = offers
	return moved
}

/*
================
honorOffer

The offer at the Honor Shop's price: each item's honor and gold times
the pieces the package delivers of it. False when the package is a
rental, holds an item prices does not name, prices to no honor, or
delivers more uses of a daily cap's goods than one day allows (an
eleven-pack of boosters on a two-a-day cap could never be bought).
================
*/
func honorOffer(offer MallPackage, prices map[string]MallHonorPrice) (MallPackage, bool) {
	if offer.RentDays > 0 || len(offer.Contents) == 0 {
		return offer, false
	}
	var honor, gold uint64
	for _, content := range offer.Contents {
		if content.Ref == nil {
			return offer, false
		}
		price, ok := prices[content.Ref.Codename]
		if !ok {
			return offer, false
		}
		pieces := contentPieces(content)
		honor += price.Honor * pieces
		gold += price.Gold * pieces
	}
	if honor > math.MaxUint32 || gold > math.MaxUint32 || (honor == 0 && (gold == 0 || !tieredTransport(offer))) {
		return offer, false
	}
	offer.HonorPrice, offer.GoldPrice = honor, gold
	offer.Silk, offer.GiftSilk, offer.CurrencyMask, offer.AllowsPoints = 0, 0, 0, false
	if tieredTransport(offer) {
		offer.PackageID ^= transportPackageMask
		if honor == 0 {
			return offer, true
		}
	}
	shares := MallHonorShares(offer, prices)
	if _, ok := MallHonorDebit(shares, honor); !ok {
		return offer, false
	}
	for _, demand := range HonorCapDemands(shares, 1) {
		if demand.Uses > demand.Cap.Limit {
			return offer, false
		}
	}
	return offer, true
}

/*
================
contentPieces

The pieces one package row delivers: a stackable's count (its Data, as
the grant reads it), else one.
================
*/
func contentPieces(content Content) uint64 {
	if inventory.IsEtcStackableTypeFlags(content.Ref.TypeFlags()) && content.Data > 1 {
		return uint64(content.Data)
	}
	return 1
}

/*
================
MallHonorShare

One item's part of a relisted package's honor.
================
*/
type MallHonorShare struct {
	Codename string
	Honor    uint64
}

/*
================
MallHonorShares

Each item's share of one relisted package's honor, in package order:
the daily caps and the honor ledger count an earned good by its own
share, as the Honor Shop's counter does. A package the rate priced
(mallhonorrule.go) holds one item kind the Honor Shop does not price,
so its whole honor is that item's one share; so does one the operator's
file priced (malloverrides.go).
================
*/
func MallHonorShares(offer MallPackage, prices map[string]MallHonorPrice) []MallHonorShare {
	if first := offer.Contents; len(first) > 0 && first[0].Ref != nil {
		if _, priced := prices[first[0].Ref.Codename]; !priced || offer.Repriced {
			return []MallHonorShare{{Codename: first[0].Ref.Codename, Honor: offer.HonorPrice}}
		}
	}
	shares := make([]MallHonorShare, 0, len(offer.Contents))
	for _, content := range offer.Contents {
		if content.Ref == nil {
			continue
		}
		honor := prices[content.Ref.Codename].Honor * contentPieces(content)
		shares = append(shares, MallHonorShare{Codename: content.Ref.Codename, Honor: honor})
	}
	return shares
}
