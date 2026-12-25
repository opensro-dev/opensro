/*
===========================================================================

mallhonor.go - Item Mall prices for the public guide

Port-only, custom (wave 1 "Earn, Don't Buy", owner 2026-12-11 and
2026-12-12). With SRO_HONOR_EARN_GOODS on the mall lists again, for honor
and gold, the Honor Shop goods a switch took off it, and moves every
good it still sold for silk but the wardrobe, the stall booths and the
global chat and travel scrolls to honor and gold (action.ShapeMall). The storage keepers'
Honor Shops stop selling what the mall sells, so without this list the
website's guide could not say where those goods are bought or what they
cost. The prices are the mall's own, from the same shaped catalogue the
GameWorld sells from.

===========================================================================
*/
package catalogue

import "opensro.online/server/internal/game/item/commerce"

// MallHonorGood is one mall package highlighted in the guide.
type MallHonorGood struct {
	AccountSupply bool     `json:"accountSupply,omitempty" doc:"A gold-only supply pack shared through personal storage."`
	Silk          uint32   `json:"silk,omitempty" doc:"Silk price payable with regular or earned Silk."`
	ItemIDs       []uint32 `json:"itemIds" doc:"The items the package delivers, in its own order."`
	Count         uint16   `json:"count,omitempty" doc:"How many of its one item the package delivers, when more than one."`
	EarnedSilk    uint32   `json:"earnedSilk,omitempty" doc:"Earned Silk only, no granted Silk or points."`
	EarnedDays    uint8    `json:"earnedDays,omitempty" doc:"Rolling character purchase interval in days."`
	SecondHonor   uint64   `json:"secondHonor,omitempty" doc:"Honor added to the gold price after the first warehouse expansion."`
	Prestige      bool     `json:"prestige,omitempty" doc:"Winter collection."`
	Honor         uint64   `json:"honor" doc:"Its Activity Honor price."`
	Gold          uint64   `json:"gold,omitempty" doc:"The gold it also costs; absent for an honor-only good."`
}

/*
================
BuildMallHonor

The packages of a shaped mall that sell for honor, in catalogue order;
nil when none does (the switch off, or a mall that was not shaped).
================
*/
func BuildMallHonor(offers []commerce.MallPackage) []MallHonorGood {
	var out []MallHonorGood
	for _, offer := range offers {
		if (offer.Travel || offer.StarterSilk || offer.StyleBound || offer.AccountBound || offer.Repriced) && offer.Silk > 0 && len(offer.ItemIDs) > 0 {
			out = append(out, MallHonorGood{ItemIDs: offer.ItemIDs, Count: offer.Count, Silk: offer.Silk, EarnedDays: offer.EarnedDays})
			continue
		}
		if (offer.HonorPrice == 0 && offer.GoldPrice == 0 && offer.EarnedDays == 0) || len(offer.ItemIDs) == 0 {
			continue
		}
		out = append(out, MallHonorGood{ItemIDs: offer.ItemIDs, Count: offer.Count,
			EarnedSilk: offer.Silk, EarnedDays: offer.EarnedDays, SecondHonor: offer.SecondHonor, Prestige: offer.Prestige, AccountSupply: offer.AccountSupply, Honor: offer.HonorPrice, Gold: offer.GoldPrice})
	}
	return out
}
