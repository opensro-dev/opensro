/*
===========================================================================

goldsinks.go - the power items that leave the Item Mall, sold for gold

Port-only, custom (wave 1 "Earn, Don't Buy", slice 4). The Item Mall's
reinforcement stones and instant potions leave it, and NPC shops sell
them for gold instead. Every price is a fixed number of
hours of median level 80-90 income, so the prices follow the economy
when the drop settings change: SRO_SHOP_GOLD_SINKS is "off" (the
native stock, the default) or that hour's gold, and each good's price
is its hours times it.

  - The Immortal (Athanasia) and Astral magic stones of degrees 1-8 join
    Jangan's alchemy stones: the regrouped stone tab while the alchemy shop is in force, else the smith's tab
    where the degree 9 stones sell (alchemyshop.go). Astral costs twice
    Immortal, the ratio of the degree 9 stones sold today (50M and 25M);
    the degree 9-10 stones keep those prices.
  - The HP and MP +1000 and +2000 instant potions sell at every
    herbalist, under the ordinary offer's purchase limit.
  - The resurrection scrolls sell there too (owner 2026-12-10): the 60%
    at 0.05 hours, the 100% and the instant one at 0.1. They revive the
    dead player where they fell and refund lost EXP; they add no
    strength, so they are a repeat consumable for gold, not honor. The
    mall withholds them (SRO_MALL_P2W_SCROLLS_OFF), so this is their way
    back. A build without one (the instant scroll is later data) lists
    the others.

The sealed runes leave the mall too, but no shop sells them (owner
2026-12-25): they are exchanged for runes that work on job equipment,
which the port does not have, so a buyer paid for nothing.

The instant potions exist only in the later item data the variant world
imports: a v1.150 world with the switch on stops at
boot naming the first missing item, as any unknown extra good does.

===========================================================================
*/
package commerce

import (
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"
)

// EnvShopGoldSinks names the setting: "off" or one hour of median level
// 80-90 income in gold.
const EnvShopGoldSinks = "SRO_SHOP_GOLD_SINKS"

// goldSinkMilliHoursPerHour scales a good's price in thousandths of an
// hour to the hour's gold.
const goldSinkMilliHoursPerHour = 1000

// goldSinkHourBits bounds the hour at parse: far above any income, and
// it keeps every later conversion of the hour in range.
const goldSinkHourBits = 32

/*
================
goldSinkGood

One good and its price in thousandths of an hour of median income.
================
*/
type goldSinkGood struct {
	codename   string
	milliHours uint64
}

// goldSinkStones are the Immortal and Astral stones of degrees 1-8 (the
// spec's hours: 0.05 to 0.5 for Immortal, twice that for Astral), in the
// stone tab's order.
var goldSinkStones = []goldSinkGood{
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_01", 50},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_02", 80},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_03", 100},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_04", 150},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_05", 200},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_06", 300},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_07", 400},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_08", 500},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_01", 100},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_02", 160},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_03", 200},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_04", 300},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_05", 400},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_06", 600},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_07", 800},
	{"ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_08", 1000},
}

// goldSinkPotions are the instant potions: +1000 at 0.05 hours, +2000 at
// 0.1, so a stack of ten costs about an hour.
var goldSinkPotions = []goldSinkGood{
	{"ITEM_MALL_HP_INC_1000_POTION", 50},
	{"ITEM_MALL_MP_INC_1000_POTION", 50},
	{"ITEM_MALL_HP_INC_2000_POTION", 100},
	{"ITEM_MALL_MP_INC_2000_POTION", 100},
}

// goldSinkRevivals are the resurrection scrolls: 60% at 0.05 hours, the
// 100% and the instant one at 0.1, each only when the data holds it.
var goldSinkRevivals = []goldSinkGood{
	{"ITEM_MALL_RESURRECTION_60P_SCROLL", 50},
	{"ITEM_MALL_RESURRECTION_100P_SCROLL", 100},
	{"ITEM_MALL_RESURRECTION_SCROLL", 100},
}

// goldSinkHerbalistTabs are every town herbalist's potion tab.
var goldSinkHerbalistTabs = []string{
	"STORE_CH_POTION_TAB1", "STORE_WC_POTION_TAB1", "STORE_KT_POTION_TAB1",
	"STORE_EU_POTION_TAB1", "STORE_CA_POTION_TAB1",
}

/*
================
GoldSinkHourFromEnv

The hour's gold, or 0 while the switch is off. Anything but "off" or a
whole number whose dearest good still fits an offer's price stops the
boot naming the setting.
================
*/
func GoldSinkHourFromEnv() (uint64, error) {
	return parseGoldSinkHour(os.Getenv(EnvShopGoldSinks))
}

/*
================
parseGoldSinkHour
================
*/
func parseGoldSinkHour(text string) (uint64, error) {
	text = strings.TrimSpace(text)
	switch strings.ToLower(text) {
	case "", "off", "0", "false":
		return 0, nil
	}
	// 32 bits: an hour of income is far below 2^32 gold, and the
	// bound lets the rules page show the hour as an int64.
	hour, err := strconv.ParseUint(text, 10, goldSinkHourBits)
	if err != nil || hour == 0 || goldSinkPrice(hour, goldSinkDearest()) > math.MaxUint32 {
		return 0, fmt.Errorf("%s=%q: want off or one hour of median income in gold, at most %d",
			EnvShopGoldSinks, text, uint64(math.MaxUint32)*goldSinkMilliHoursPerHour/goldSinkDearest())
	}
	return hour, nil
}

/*
================
goldSinkDearest

The most thousandths of an hour any good costs.
================
*/
func goldSinkDearest() uint64 {
	var dearest uint64
	for _, good := range allGoldSinks() {
		dearest = max(dearest, good.milliHours)
	}
	return dearest
}

/*
================
allGoldSinks

Every good the hour prices: the stones, the instant potions, the
resurrection scrolls, the Lucky Powders.
================
*/
func allGoldSinks() []goldSinkGood {
	sinks := append(append([]goldSinkGood{}, goldSinkStones...), goldSinkPotions...)
	sinks = append(sinks, goldSinkRevivals...)
	return append(sinks, goldSinkPowders...)
}

/*
================
goldSinkPrice

A good's gold: its hours times the hour's gold, never below 1.
================
*/
func goldSinkPrice(hour, milliHours uint64) uint64 {
	return max(hour*milliHours/goldSinkMilliHoursPerHour, 1)
}

/*
================
goldSinkGoods

The goods at an hour's gold: the stones on stoneTab, then the
instant potions at every herbalist. Nil while the switch is off.
================
*/
func goldSinkGoods(hour uint64, stoneTab string) []ExtraGood {
	if hour == 0 {
		return nil
	}
	goods := goldSinkTabGoods(hour, stoneTab, goldSinkStones)
	for _, tab := range goldSinkHerbalistTabs {
		goods = append(goods, goldSinkTabGoods(hour, tab, goldSinkPotions)...)
		goods = append(goods, heldOnly(goldSinkTabGoods(hour, tab, goldSinkRevivals))...)
	}
	return goods
}

/*
================
goldSinkTabGoods

One tab's share: each good at its hours times the hour's gold.
================
*/
func goldSinkTabGoods(hour uint64, tab string, sinks []goldSinkGood) []ExtraGood {
	goods := make([]ExtraGood, 0, len(sinks))
	for _, good := range sinks {
		goods = append(goods, ExtraGood{Tab: tab, Codename: good.codename, Price: goldSinkPrice(hour, good.milliHours)})
	}
	return goods
}

/*
================
heldOnly

The goods marked to list only when the item data holds them.
================
*/
func heldOnly(goods []ExtraGood) []ExtraGood {
	for i := range goods {
		goods[i].IfHeld = true
	}
	return goods
}

/*
================
GoldSinkGood

One gold sink as the website's guide shows it: the item and its price
in thousandths of an hour of median income.
================
*/
type GoldSinkGood struct {
	Codename   string
	MilliHours uint64
}

/*
================
GoldSinkGoods

Every gold sink, the stones and runes first, then the instant potions,
then the Lucky Powders (goldsinkpowders.go).
================
*/
func GoldSinkGoods() []GoldSinkGood {
	sinks := allGoldSinks()
	goods := make([]GoldSinkGood, 0, len(sinks))
	for _, good := range sinks {
		goods = append(goods, GoldSinkGood{Codename: good.codename, MilliHours: good.milliHours})
	}
	return goods
}

/*
================
GoldSinkPrice

One stone, rune, potion or powder's gold at an hour's gold, for the
rules page; 0 for an item the gold sinks do not price.
================
*/
func GoldSinkPrice(hour uint64, codename string) uint64 {
	for _, good := range allGoldSinks() {
		if good.codename == codename {
			return goldSinkPrice(hour, good.milliHours)
		}
	}
	return 0
}
