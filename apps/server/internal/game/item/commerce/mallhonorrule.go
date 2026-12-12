/*
===========================================================================

mallhonorrule.go - what the Item Mall still sells for silk

Port-only, custom (owner 2026-12-12: "Review which one would make sense
not to get it from silk, but honor point + gold ... find the rule by
yourself"). The rule: silk buys looks, play earns everything else.

The mall keeps selling for silk only the wardrobe (every item of the
package is an avatar garment: dress, hat or attachment), the stall
booths (ITEM_MALL_BOOTH_*, a stall's look) and the global chat. Every
other package the mall still sells for silk after the withholding
passes moves to Activity Honor and gold: at the Honor Shop's own price
when the Honor Shop sells every item it holds (the return scroll packs),
else at the rate an ability pet converts at (the skill edit potion, the
reset scrolls, the expansions, the potion bags, the stat balloons).

The rate is the Honor Shop's: an ability pet the mall sold for 88 silk
costs 15 honor and two hours of gold there (honorUtilityPrice,
honorUtilityMilliHours), so a good costs silk*15/88 honor (rounded up,
never less than one) and silk*2000/88 milli-hours of gold.

A rental stays on silk: the honor counter grants no term, so a rented
good bought with honor would never expire. So does a package of more
than one item kind with no Honor Shop price: its honor could not be
shared among the items the daily caps and the ledger count.

===========================================================================
*/
package commerce

import (
	"math"
	"strings"

	"opensro.online/server/internal/game/item/wire"
)

// honorRateSilk is the mall's silk price of an ability pet, the good the
// rate converts at: honorUtilityPrice honor and honorUtilityMilliHours
// of gold buy it at the Honor Shop.
const honorRateSilk = 88

// The goods that stay on silk beside the wardrobe: the stall booths, a
// stall's look (domain.StallDecorationAt), and the global chat.
const (
	silkBoothPrefix    = "ITEM_MALL_BOOTH_"
	silkGlobalChatting = "ITEM_MALL_GLOBAL_CHATTING"
)

/*
================
MallSilkRate

The gold sink hour a converted good's gold is counted in; the zero
value converts nothing.
================
*/
type MallSilkRate struct {
	Hour uint64
}

/*
================
MallSilkRateFromEnv

The rate at the shard's gold sink hour (SRO_SHOP_GOLD_SINKS).
================
*/
func MallSilkRateFromEnv() (MallSilkRate, error) {
	hour, err := GoldSinkHourFromEnv()
	return MallSilkRate{Hour: hour}, err
}

/*
================
MallCatalog.ConvertForHonor

Moves every package the mall still sells for silk, except the ones the
rule keeps on silk (keepsSilk), to Activity Honor and gold: the Honor
Shop's price where prices names every item (honorOffer), else the rate
(rateOffer). Returns the codenames it moved, for the Honor Shop to drop.
================
*/
func (c *MallCatalog) ConvertForHonor(prices map[string]MallHonorPrice, rate MallSilkRate) map[string]bool {
	moved := map[string]bool{}
	for i, offer := range c.Offers {
		if offer.HonorPrice > 0 || keepsSilk(offer) {
			continue
		}
		converted, ok := honorOffer(offer, prices)
		if !ok {
			converted, ok = rateOffer(offer, rate)
		}
		if !ok {
			continue
		}
		c.Offers[i] = converted
		for _, content := range offer.Contents {
			moved[content.Ref.Codename] = true
		}
	}
	return moved
}

/*
================
keepsSilk

Whether the rule keeps a package on silk: a rental, a package whose
items the data does not name, or one holding only the wardrobe, the
booths and the global chat.
================
*/
func keepsSilk(offer MallPackage) bool {
	if offer.RentDays > 0 || len(offer.Contents) == 0 {
		return true
	}
	for _, content := range offer.Contents {
		if content.Ref == nil {
			return true
		}
		if !silkGood(content.Ref.Codename, content.Ref.TypeFlags()) {
			return false
		}
	}
	return true
}

/*
================
silkGood

An avatar garment (the client's avatar group, wire.IsAvatarBandTid), a
stall booth or the global chat.
================
*/
func silkGood(codename string, typeFlags uint16) bool {
	if wire.IsAvatarBandTid(typeFlags) {
		return true
	}
	return strings.HasPrefix(codename, silkBoothPrefix) || codename == silkGlobalChatting
}

/*
================
rateOffer

The offer at the rate: its silk price in honor and gold. False without
a rate or a silk price, or for a package of more than one item kind.
================
*/
func rateOffer(offer MallPackage, rate MallSilkRate) (MallPackage, bool) {
	if !singleKind(offer) {
		return offer, false
	}
	honor, gold, ok := rate.Price(uint64(offer.Silk))
	if !ok {
		return offer, false
	}
	offer.HonorPrice, offer.GoldPrice = honor, gold
	offer.Silk, offer.GiftSilk, offer.CurrencyMask, offer.AllowsPoints = 0, 0, 0, false
	return offer, true
}

/*
================
MallSilkRate.Price

A silk price at the rate: silk*15/88 Activity Honor (rounded up, never
less than one) and silk*2000/88 milli-hours of gold. The rules rows
quote it for the goods the wiring lists at a silk price, so the words
and the mall never disagree. False without a rate or a silk price, or
past the mall's 32-bit price fields.
================
*/
func (rate MallSilkRate) Price(silk uint64) (honor, gold uint64, ok bool) {
	if rate.Hour == 0 || silk == 0 {
		return 0, 0, false
	}
	honor = max((silk*honorUtilityPrice+honorRateSilk-1)/honorRateSilk, 1)
	gold = goldSinkPrice(rate.Hour, silk*honorUtilityMilliHours/honorRateSilk)
	if honor > math.MaxUint32 || gold > math.MaxUint32 {
		return 0, 0, false
	}
	return honor, gold, true
}

/*
================
singleKind

Whether every row of the package delivers the same item.
================
*/
func singleKind(offer MallPackage) bool {
	for _, content := range offer.Contents {
		if content.Ref == nil || content.Ref.Codename != offer.Contents[0].Ref.Codename {
			return false
		}
	}
	return true
}
