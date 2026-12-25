/*
===========================================================================

public_rules_shop.go - the earned economy's shop figures for the guide

Port-only, custom (wave 1 "Earn, Don't Buy"). The rules rows say in
words what the gold sinks and the Honor Shop do; the website's guide
draws them, so the rules response also carries the figures, read from
the same tables the shops sell from (commerce goldsinks.go and
honorcaps.go) at the shard's own settings.

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/item/commerce"
)

// shopGuideMilliHoursPerHour turns a sink's thousandths of an hour into hours.
const shopGuideMilliHoursPerHour = 1000.0

/*
================
shopGuideFromEnv

The figures at the shard's settings: nil while neither the gold sinks
nor the Honor Shop's earned goods run, or a setting does not parse
(the boot refuses that shard first).
================
*/
func shopGuideFromEnv() *publicstats.ShopGuide {
	hour, err := commerce.GoldSinkHourFromEnv()
	if err != nil {
		return nil
	}
	honorGoods, err := commerce.HonorEarnGoodsFromEnv()
	if err != nil {
		return nil
	}
	return shopGuide(hour, len(honorGoods) > 0)
}

/*
================
shopGuide

The gold sinks at an hour's gold (none while hour is 0) and the Honor
Shop's caps while its goods sell; nil when neither does.
================
*/
func shopGuide(hour uint64, honorGoods bool) *publicstats.ShopGuide {
	if hour == 0 && !honorGoods {
		return nil
	}
	guide := &publicstats.ShopGuide{GoldHour: hour, GoldSinks: []publicstats.GoldSinkGood{},
		HonorCaps: []publicstats.HonorShopCap{}}
	if hour > 0 {
		guide.GoldSinks = shopGuideSinks(hour)
	}
	if honorGoods {
		guide.HonorCaps = shopGuideCaps()
	}
	return guide
}

/*
================
shopGuideSinks

Each sink with its hours and its gold at the hour's price.
================
*/
func shopGuideSinks(hour uint64) []publicstats.GoldSinkGood {
	var sinks []publicstats.GoldSinkGood
	for _, good := range commerce.GoldSinkGoods() {
		sinks = append(sinks, publicstats.GoldSinkGood{Codename: good.Codename,
			Hours: float64(good.MilliHours) / shopGuideMilliHoursPerHour,
			Gold:  commerce.GoldSinkPrice(hour, good.Codename)})
	}
	return sinks
}

/*
================
shopGuideCaps

Each daily cap and the goods it counts.
================
*/
func shopGuideCaps() []publicstats.HonorShopCap {
	var caps []publicstats.HonorShopCap
	for _, cap := range commerce.HonorDailyCaps() {
		row := publicstats.HonorShopCap{Label: cap.Label, Limit: cap.Limit, PerAccount: cap.PerAccount}
		for _, member := range cap.Members {
			row.Codenames = append(row.Codenames, member.Codename)
		}
		caps = append(caps, row)
	}
	return caps
}
