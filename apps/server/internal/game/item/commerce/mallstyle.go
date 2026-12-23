/*
===========================================================================
mallstyle.go - optional beta style goods and trade transport prices.
===========================================================================
*/
package commerce

import (
	"opensro.online/server/internal/game/enterworld"
	"slices"
)

const (
	EnvStyleShop                = "SRO_BETA_STYLE_SHOP"
	EnvTransportTiers           = "SRO_TRANSPORT_SHOP_TIERS"
	spinFirework                = "ITEM_ETC_FIREWORK_SPIN"
	sprayFirework               = "ITEM_ETC_FIREWORK_SPRAY"
	starShowerFirework          = "ITEM_ETC_FIREWORK_STAR_SHOWER"
	skinSilk                    = 150
	fireworkSilk                = 2
	stylePackageMask     uint32 = 1 << 29
	transportPackageMask uint32 = 1 << 28
	basicHaulerMillis           = 100
	heavyHaulerMillis           = 250
	fastHaulerMillis            = 500
	scalingHaulerMillis         = 750
	fastHaulerHonor             = 2
	scalingHaulerHonor          = 3
	basicHaulerSilk             = 5
	heavyHaulerSilk             = 15
	fastHaulerSilk              = 50
	scalingHaulerSilk           = 75
)

var celebrationItems = []string{
	spinFirework,
	starShowerFirework,
	"ITEM_ETC_FIREWORK_CROSS_STAR",
}

/*
================
StyleFireworkUse

The beta style shop sells Spin. Both Spin and Spray have a visual
but ship with CanUse zero. Let existing copies work with this switch
without adding Spray to the shop or changing either item's trade rules.
================
*/
func StyleFireworkUse(code string) bool {
	return (code == spinFirework || code == sprayFirework) && StyleShopEnabled()
}

/*
================
ApplyStyleStacks

Spin and Spray stack 1 in their own rows, every other firework at least 10.
While the shop sells them they take the Star Shower's stack, so several can be
bought at once and share a bag slot. Runs after every other stack policy.
================
*/
func ApplyStyleStacks(items *enterworld.TextdataItems) error {
	if !StyleShopEnabled() {
		return nil
	}
	return items.StackLike(starShowerFirework, spinFirework, sprayFirework)
}

func StyleShopEnabled() bool {
	enabled, _ := switchFromEnv(EnvStyleShop, false)
	return enabled
}

func TransportTiersEnabled() bool {
	enabled, _ := switchFromEnv(EnvTransportTiers, false)
	return enabled
}

// Only append optional references, so category and package addresses stay
// stable for existing goods and older data trees can still boot.
func styleCategories(goods []mallCategoryGood) []mallCategoryGood {
	if !StyleShopEnabled() {
		return goods
	}
	out := slices.Clone(goods)
	for _, code := range celebrationItems {
		out = append(out, mallCategoryGood{Tab: "MALL_PREMIUM_OTHERS", Package: "PACKAGE_" + code, Item: code, Silk: fireworkSilk, Imported: true, Badge: mallBadgeNew})
	}
	return out
}

func stylePrice(p MallPackage) uint32 {
	if p.Count != 0 || p.RentDays != 0 || len(p.Contents) != 1 || p.Contents[0].Ref == nil || contentPieces(p.Contents[0]) != 1 {
		return 0
	}
	code := p.Contents[0].Ref.Codename
	if code == enterworld.SkinChangeScrollCodename {
		return skinSilk
	}
	if slices.Contains(celebrationItems, code) {
		return fireworkSilk
	}
	return 0
}

// Restore only authored single-item offers. No general bypass of the
// power-item filter, converted bundles, rents or time services.
func (c *MallCatalog) ApplyStyleShop(loaded []MallPackage, moved map[string]bool) {
	if !StyleShopEnabled() || moved == nil {
		return
	}
	kept := make(map[MallAddress]MallPackage, len(c.Offers))
	for _, offer := range c.Offers {
		kept[offer.MallAddress] = offer
	}
	c.Offers = c.Offers[:0]
	for _, source := range loaded {
		price := stylePrice(source)
		if price == 0 {
			if p, ok := kept[source.MallAddress]; ok {
				c.Offers = append(c.Offers, p)
			}
			continue
		}
		source.PackageID ^= stylePackageMask
		source.HonorPrice, source.GoldPrice, source.GiftSilk = 0, 0, 0
		source.Silk, source.CurrencyMask, source.AllowsPoints = price, 2, false
		source.StyleBound = true
		moved[source.Contents[0].Ref.Codename] = true
		c.Offers = append(c.Offers, source)
	}
}

// Gold and Honor use the same price in the fallback NPC and F10.
// No pattern match on T_, which also includes fortress machinery.
func utilityPrice(code string, hour uint64, tiers bool) (gold, honor uint64) {
	if !tiers || !slices.Contains(honorTransports, code) {
		return goldSinkPrice(hour, honorUtilityMilliHours), honorUtilityPrice
	}
	tier := haulerTierOf(code)
	return goldSinkPrice(hour, tier.millis), tier.honor
}

/*
================
haulerTier

A trade hauler's prices: gold in thousandths of the gold sink hour, the
honor beside it, and the silk of its second listing (mallsilkpets.go).
================
*/
type haulerTier struct {
	millis, honor uint64
	silk          uint32
}

/*
================
haulerTierOf
================
*/
func haulerTierOf(code string) haulerTier {
	switch code {
	case "ITEM_COS_T_DONKEY", "ITEM_COS_T_DHORSE2", "ITEM_COS_T_COW2":
		return haulerTier{millis: basicHaulerMillis, silk: basicHaulerSilk}
	case "ITEM_COS_T_DHORSE3", "ITEM_COS_T_COW3", "ITEM_COS_T_DHORSE4", "ITEM_COS_T_LIZARD", "ITEM_COS_T_BEHEMOTH":
		return haulerTier{millis: heavyHaulerMillis, silk: heavyHaulerSilk}
	case "ITEM_COS_T_BUFFALO_Y2011_SCROLL", "ITEM_COS_T_RHINOCEROS_Y2011_SCROLL", "ITEM_COS_T_WHITEELEPHANT_Y2011_SCROLL", "ITEM_COS_T_WARELEPHANT_SCROLL", "ITEM_COS_T_BEHEMOTH_Y2011", "ITEM_COS_T_LIZARD_Y2011":
		return haulerTier{millis: scalingHaulerMillis, honor: scalingHaulerHonor, silk: scalingHaulerSilk}
	default:
		return haulerTier{millis: fastHaulerMillis, honor: fastHaulerHonor, silk: fastHaulerSilk}
	}
}

func tieredTransport(p MallPackage) bool {
	return len(p.Contents) == 1 && singleKind(p) && slices.Contains(honorTransports, p.Contents[0].Ref.Codename) && TransportTiersEnabled()
}
