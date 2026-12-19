/*
===========================================================================

merchant_safety.go - optional bulk checkout and ordinary alchemy stone resale

===========================================================================
*/
package commerce

import (
	"opensro.online/server/internal/game/enterworld"
	"strings"
)

const (
	EnvMerchantSafety = "SRO_BETA_MERCHANT_SAFETY"
	stoneDivisor      = 5
	stoneNineMax      = 400_000
	stoneTenMax       = 470_000
	degreeNine        = "_09"
	degreeTen         = "_10"
)

/*
================
MerchantSafetyEnabled

Startup rejects invalid settings before the public rules page is served.
================
*/
func MerchantSafetyEnabled() bool {
	on, _ := switchFromEnv(EnvMerchantSafety, false)
	return on
}

/*
================
priceStones

Build once from the ordinary lists. Special stones and powders never enter the index.
================
*/
func (c *Catalog) priceStones() {
	caps := make(map[string]uint64)
	for _, list := range [][]janganGood{janganAttrStoneGoods, janganGrocerMagicStones} {
		for _, good := range list {
			caps[good.codename] = stoneNineMax
			caps[strings.TrimSuffix(good.codename, degreeNine)+degreeTen] = stoneTenMax
		}
	}
	c.stonePrices = make(map[string]uint64)
	for _, offers := range c.Tabs {
		for _, offer := range offers {
			c.indexStoneOffer(offer, caps)
		}
	}
}

/*
================
indexStoneOffer

Use the cheapest gold source per unit. A mixed pack cannot imply a price per stone.
================
*/
func (c *Catalog) indexStoneOffer(o Offer, caps map[string]uint64) {
	if o.Currency != PaymentGold || o.CharacterBound || o.HonorPrice != 0 || o.GuildPointPrice != 0 || o.ArenaCoinPrice != 0 || o.Ref == nil {
		return
	}
	code := o.Ref.Codename
	limit, ok := caps[code]
	if !ok {
		return
	}
	units := uint64(1)
	if len(o.Contents) > 0 {
		if len(o.Contents) != 1 || o.Contents[0].Ref != o.Ref {
			return
		}
		units = max(units, uint64(o.Contents[0].Data))
	}
	price := min(o.Price/units/stoneDivisor, limit)
	if old, found := c.stonePrices[code]; !found || price < old {
		c.stonePrices[code] = price
	}
}

/*
================
StoneResale

Shared pre-tax base for the web catalogue and the game.
================
*/
func (c *Catalog) StoneResale(code string) (uint64, bool) {
	value, ok := c.stonePrices[code]
	return value, ok
}

/*
================
ConfirmPurchases
================
*/
func (c *Catalog) ConfirmPurchases() bool { return c.stonePrices != nil }

/*
================
SalePrices

Use the same tax and buyback rules for a preview, quote and settlement.
================
*/
func (c *Catalog) SalePrices(ref *enterworld.ItemRef, magic []uint64, tax Tax) (credit, restore uint64, ok bool) {
	if ref != nil {
		if base, special := c.StoneResale(ref.Codename); special {
			price, valid := AdjustPrice(base, tax, false)
			return price, max(price, base), valid
		}
	}
	return SalePrices(ref, magic, c.Magic, tax)
}
