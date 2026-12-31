/*
===========================================================================

mallwithheld.go - the goods the shard keeps out of the Item Mall

Port-only, custom (wave 1 "Earn, Don't Buy"). Three switches withhold
mall packages: SRO_MALL_P2W_SCROLLS_OFF (the combat and resurrection
scrolls, the armor gender switch tools), SRO_MALL_POWER_ITEMS_OFF (the
power and growth goods) and SRO_HONOR_EARN_GOODS (the ability pets, rides
and transports, which the Honor Shop sells instead). The website's guide lists each withheld item with
where it comes from now (a shop, a quest, a drop) or that it is gone, so
a player looking for one finds the answer instead of an empty mall
shelf. Only the switches that are on publish their list; a codename the
item data lacks is left out, as the GameWorld leaves it out. A good the
mall sells again for Activity Honor and gold (SRO_HONOR_EARN_GOODS,
action.ShapeMall) is not kept out of it, so it is left out too (#6254).

===========================================================================
*/
package catalogue

import "opensro.online/server/internal/game/item/commerce"

// MallWithheld is one switch's withheld goods.
type MallWithheld struct {
	Flag    string   `json:"flag" doc:"The shard setting that withholds them (the rules API row of the same flag says why)."`
	ItemIDs []uint32 `json:"itemIds" doc:"The withheld items, in the switch's own order."`
}

// mallSwitch pairs a switch's reader with its list.
type mallSwitch struct {
	flag  string
	on    func() (bool, error)
	items []string
}

/*
================
BuildMallWithheld

Every switch that is on, with the ids its codenames resolve to, less the
goods the mall sells for honor (sold); nil when none is on. A malformed
switch value publishes nothing for it: the GameWorld refuses to boot on
it anyway.
================
*/
func BuildMallWithheld(itemID func(string) uint32, sold map[string]bool) []MallWithheld {
	switches := []mallSwitch{
		{commerce.EnvMallPowerItemsOff, commerce.MallPowerItemsOffFromEnv, commerce.MallPowerItems},
		{commerce.EnvMallP2WScrollsOff, commerce.MallP2WScrollsOffFromEnv, commerce.P2WScrollItems},
		{commerce.EnvHonorEarnGoods, commerce.HonorUtilityOffMallFromEnv, commerce.HonorUtilityItems()},
	}
	var out []MallWithheld
	for _, sw := range switches {
		if on, err := sw.on(); err != nil || !on {
			continue
		}
		out = append(out, MallWithheld{Flag: sw.flag, ItemIDs: resolvedIDs(unsold(sw.items, sold), itemID)})
	}
	return out
}

/*
================
unsold

The codenames the mall does not sell for honor, in order.
================
*/
func unsold(codenames []string, sold map[string]bool) []string {
	out := make([]string, 0, len(codenames))
	for _, codename := range codenames {
		if !sold[codename] {
			out = append(out, codename)
		}
	}
	return out
}

/*
================
resolvedIDs

The ids of the codenames the item data holds, deduplicated in order.
================
*/
func resolvedIDs(codenames []string, itemID func(string) uint32) []uint32 {
	seen := make(map[uint32]bool, len(codenames))
	ids := make([]uint32, 0, len(codenames))
	for _, codename := range codenames {
		id := itemID(codename)
		if id == 0 || seen[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	return ids
}
