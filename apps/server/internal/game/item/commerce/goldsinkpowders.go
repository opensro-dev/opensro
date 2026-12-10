/*
===========================================================================

goldsinkpowders.go - Lucky Powder priced in hours of median income

Port-only, custom (wave 1 "Earn, Don't Buy", slice 4; owner 2026-12-10).
Every Lucky Powder offer kept the original game's 54,469 gold (degree 9;
63,656 and 70,875 for degrees 10 and 11), about nine seconds of the
shard's median level 80-90 hour. The powder adds its own chance to
every reinforcement from +3 on, which at +10 more than doubles the
shard's 5%, so at that price it was a reflex and drained no gold. With
SRO_SHOP_GOLD_SINKS set, every gold offer of the three powders, the
added ones (extragoods.go, alchemyshop.go) and Hotan's native ones
alike, is priced in hours of that median like every other wave good:
degree 9 at 0.025 hours, half the elixir it is used with at the 21M
hour; degrees 10 and 11 keep the original ratio (about 1.2 and 1.3).
Off is the original price. The large powder (B grade) is not sold.

===========================================================================
*/
package commerce

// goldSinkPowders are the Lucky Powders and their thousandths of an hour.
var goldSinkPowders = []goldSinkGood{
	{"ITEM_ETC_ARCHEMY_REINFORCE_PROB_UP_A_09", 25},
	{"ITEM_ETC_ARCHEMY_REINFORCE_PROB_UP_A_10", 29},
	{"ITEM_ETC_ARCHEMY_REINFORCE_PROB_UP_A_11", 33},
}

/*
================
Catalog.PriceLuckyPowders

Prices every gold offer of a Lucky Powder at its hours times the hour's
gold; the count is the offers changed. Nothing while the hour is 0.
================
*/
func (c *Catalog) PriceLuckyPowders(hour uint64) int {
	if hour == 0 {
		return 0
	}
	prices := make(map[string]uint64, len(goldSinkPowders))
	for _, powder := range goldSinkPowders {
		prices[powder.codename] = goldSinkPrice(hour, powder.milliHours)
	}
	priced := 0
	for tab, offers := range c.Tabs {
		for i := range offers {
			price, ok := powderPrice(offers[i], prices)
			if !ok {
				continue
			}
			offers[i].Price = price
			priced++
		}
		c.Tabs[tab] = offers
	}
	return priced
}

/*
================
powderPrice

The offer's new price when it sells one Lucky Powder for gold.
================
*/
func powderPrice(offer Offer, prices map[string]uint64) (uint64, bool) {
	if offer.Ref == nil || offer.Currency != PaymentGold {
		return 0, false
	}
	price, ok := prices[offer.Ref.Codename]
	return price, ok
}
