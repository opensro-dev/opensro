/*
===========================================================================

mallhonor.go - the goods the Item Mall sells for Activity Honor and gold

Port-only, custom (wave 1 "Earn, Don't Buy", owner 2026-12-11 and
2026-12-12). With SRO_HONOR_EARN_GOODS on the mall lists again, for honor
and gold, the Honor Shop goods a switch took off it, and moves every
good it still sold for silk but the wardrobe, the stall booths and the
global chat to honor and gold (action.ShapeMall). The storage keepers'
Honor Shops stop selling what the mall sells, so without this list the
website's guide could not say where those goods are bought or what they
cost. The prices are the mall's own, from the same shaped catalogue the
GameWorld sells from.

===========================================================================
*/
package catalogue

import "opensro.online/server/internal/game/item/commerce"

// MallHonorGood is one mall package sold for Activity Honor and gold.
type MallHonorGood struct {
	ItemIDs []uint32 `json:"itemIds" doc:"The items the package delivers, in its own order."`
	Count   uint16   `json:"count,omitempty" doc:"How many of its one item the package delivers, when more than one."`
	Honor   uint64   `json:"honor" doc:"Its Activity Honor price."`
	Gold    uint64   `json:"gold,omitempty" doc:"The gold it also costs; absent for an honor-only good."`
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
		if offer.HonorPrice == 0 || len(offer.ItemIDs) == 0 {
			continue
		}
		out = append(out, MallHonorGood{ItemIDs: offer.ItemIDs, Count: offer.Count,
			Honor: offer.HonorPrice, Gold: offer.GoldPrice})
	}
	return out
}
