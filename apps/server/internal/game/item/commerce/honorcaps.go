/*
===========================================================================

honorcaps.go - the earned goods' daily purchase caps

Port-only, custom (wave 1 "Earn, Don't Buy", slice 3). The spec caps two
of the earned goods (honorgoods.go) per honor day: three Gacha Cards an
account (owner 2026-12-24; a character's until then, so one account took
fifteen with five characters) and two booster uses a character. A capped good's honor spend is noted
in the ledger under its own source (HonorShopSource), so the cap counts
the day's buys from the ledger (honor.Engine.SpentToday, AccountSpentToday) and a restart
forgets none.

A cap counts uses, not items: a member's spend divided by the honor one
use of it costs. A two-use booster costs two uses' honor, so it fills
two of the day's booster uses, as its price says.

===========================================================================
*/
package commerce

import (
	"strings"

	"opensro.online/server/internal/game/honor"
)

// The daily limits, in uses.
const (
	honorGachaDailyLimit   = 3
	honorBoosterDailyLimit = 2
)

// honorShopSourceSeparator joins the shop's source and an item codename.
const honorShopSourceSeparator = ":"

/*
================
HonorCapMember

One good a cap counts, and the honor one use of it costs.
================
*/
type HonorCapMember struct {
	Codename string
	PerUse   uint64
}

/*
================
HonorDailyCap

A group of goods one character may buy only Limit uses of per honor
day, or with PerAccount all of an account's characters together; Label
names them in the refusal notice.
================
*/
type HonorDailyCap struct {
	Label      string
	Limit      uint64
	PerAccount bool
	Members    []HonorCapMember
}

// honorDailyCaps are the spec's caps on the earned goods.
var honorDailyCaps = []HonorDailyCap{
	{Label: "Gacha Cards", Limit: honorGachaDailyLimit, PerAccount: true, Members: []HonorCapMember{
		{"ITEM_MALL_GACHA_CARD", honorGachaCardPrice},
	}},
	{Label: "booster uses", Limit: honorBoosterDailyLimit, Members: []HonorCapMember{
		{"ITEM_MALL_100_EXP_SCROLL_1TIME", honorBooster100Price},
		{"ITEM_MALL_100_EXP_SCROLL_2TIME", honorBooster100Price},
		{"ITEM_MALL_100_SKILL_EXP_SCROLL_1TIME", honorBooster100Price},
		{"ITEM_MALL_100_SKILL_EXP_SCROLL_2TIME", honorBooster100Price},
		{"ITEM_MALL_200_SKILL_EXP_SCROLL_1TIME", honorBooster200Price},
		{"ITEM_MALL_200_SKILL_EXP_SCROLL_2TIME", honorBooster200Price},
	}},
}

/*
================
HonorDailyCaps

The earned goods' caps, for the website's guide; a copy, so a reader
cannot change the shop's.
================
*/
func HonorDailyCaps() []HonorDailyCap {
	caps := make([]HonorDailyCap, 0, len(honorDailyCaps))
	for _, cap := range honorDailyCaps {
		cap.Members = append([]HonorCapMember(nil), cap.Members...)
		caps = append(caps, cap)
	}
	return caps
}

/*
================
HonorDailyCapFor

The cap codename falls under, and its member row.
================
*/
func HonorDailyCapFor(codename string) (HonorDailyCap, HonorCapMember, bool) {
	for _, cap := range honorDailyCaps {
		for _, member := range cap.Members {
			if member.Codename == codename {
				return cap, member, true
			}
		}
	}
	return HonorDailyCap{}, HonorCapMember{}, false
}

/*
================
HonorShopSource

The ledger source a capped good's honor spend is noted under: the
shop's source and the item, lower-cased as every honor source is.
================
*/
func HonorShopSource(codename string) string {
	return honor.SourceShop + honorShopSourceSeparator + strings.ToLower(codename)
}

/*
================
MallHonorDebit

One package must settle in one wallet operation. Uncapped goods
share the shop source. Separate capped goods need separate offers
so each can be charged atomically to the right counter.
================
*/
func MallHonorDebit(shares []MallHonorShare, total uint64) (string, bool) {
	var source string
	for _, share := range shares {
		if share.Codename == "" || share.Honor == 0 || share.Honor > total {
			return "", false
		}
		key := honor.SourceShop
		if _, member, capped := HonorDailyCapFor(share.Codename); capped {
			if member.PerUse == 0 || share.Honor%member.PerUse != 0 {
				return "", false
			}
			key = HonorShopSource(share.Codename)
		}
		if source != "" && source != key {
			return "", false
		}
		source = key
		total -= share.Honor
	}
	return source, source != "" && total == 0
}

/*
================
HonorCapUses

The uses honor spent on member buys: never a fraction, since every
price is a whole number of uses.
================
*/
func HonorCapUses(member HonorCapMember, honorSpent uint64) uint64 {
	if member.PerUse == 0 {
		return 0
	}
	return honorSpent / member.PerUse
}

/*
================
HonorCapDemand

One daily cap and the uses a purchase asks of it.
================
*/
type HonorCapDemand struct {
	Cap  HonorDailyCap
	Uses uint64
}

/*
================
HonorCapDemands

The uses quantity packages of shares ask of each daily cap, summed per
cap: a package with two rows of one cap's goods asks both of the cap at
once, never each row against the same day's total alone.
================
*/
func HonorCapDemands(shares []MallHonorShare, quantity uint64) []HonorCapDemand {
	var demands []HonorCapDemand
	for _, share := range shares {
		cap, member, capped := HonorDailyCapFor(share.Codename)
		if !capped {
			continue
		}
		demands = addHonorCapDemand(demands, cap, HonorCapUses(member, share.Honor*quantity))
	}
	return demands
}

/*
================
addHonorCapDemand

Adds uses to cap's demand, opening it on the cap's first share.
================
*/
func addHonorCapDemand(demands []HonorCapDemand, cap HonorDailyCap, uses uint64) []HonorCapDemand {
	for i := range demands {
		if demands[i].Cap.Label == cap.Label {
			demands[i].Uses += uses
			return demands
		}
	}
	return append(demands, HonorCapDemand{Cap: cap, Uses: uses})
}
