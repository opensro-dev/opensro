/*
===========================================================================

gearexchange_test.go - the gear exchange's switch and price

===========================================================================
*/
package gearexchange

import "testing"

// wholeWeight is a ReferenceLevel piece: it pays the whole fee.
var wholeWeight = Weight{Gold: 500, Reference: 500}

/*
================
TestSwitchIsOffUnlessNamed
================
*/
func TestSwitchIsOffUnlessNamed(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "0": false, "yes?": false, "on": true, " ON ": true, "1": true, "true": true} {
		if Enabled(value) != want {
			t.Errorf("Enabled(%q) = %v", value, !want)
		}
	}
}

/*
================
TestOnlyProtectorTradersOffer
================
*/
func TestOnlyProtectorTradersOffer(t *testing.T) {
	for npc, want := range map[string]bool{"NPC_CH_ARMOR": true, "NPC_WC_ARMOR": true, "NPC_KT_ARMOR": true, "NPC_EU_ARMOR": true,
		"NPC_CA_ARMOR": true, "NPC_CH_SMITH": false, "NPC_ARMOR": false, "NPC__ARMOR": false, "NPC_CH_OLD_ARMOR": false, "": false} {
		if OffersAt(npc) != want {
			t.Errorf("OffersAt(%q) = %v", npc, !want)
		}
	}
}

/*
================
TestFeeFollowsTheMedianAccount

Too few accounts, or the snapshots off, pay the base; enough pay the share of
the median, held between the floor and the ceiling.
================
*/
func TestFeeFollowsTheMedianAccount(t *testing.T) {
	for _, test := range []struct {
		name string
		held Holdings
		want uint64
	}{
		{"snapshots off", Holdings{}, 20_000_000},
		{"one account short", Holdings{Accounts: 19, MedianGold: 9_000_000_000}, 20_000_000},
		{"enough accounts", Holdings{Accounts: 20, MedianGold: 900_000_000}, 90_000_000},
		{"ten billion each", Holdings{Accounts: 500, MedianGold: 10_000_000_000}, 1_000_000_000},
		{"poor shard", Holdings{Accounts: 500, MedianGold: 1_000}, 5_000_000},
		{"rich shard", Holdings{Accounts: 500, MedianGold: 1 << 62}, 1_000_000_000},
		{"bad reading", Holdings{Accounts: 500, MedianGold: -5}, 5_000_000},
	} {
		if got := DefaultPricing.StarFee(test.held); got != test.want {
			t.Errorf("%s: Star fee %d, want %d", test.name, got, test.want)
		}
	}
}

/*
================
TestFeeByTierAndLevel

Moon is twice and Sun four times the Star fee; a lower level pays its
part, rounded down, and a higher one never more than the whole.
================
*/
func TestFeeByTierAndLevel(t *testing.T) {
	for _, test := range []struct {
		name   string
		tier   int
		weight Weight
		want   uint64
	}{
		{"no seal", TierNormal, wholeWeight, 10_000_000},
		{"star", 0, wholeWeight, 20_000_000},
		{"moon", 1, wholeWeight, 40_000_000},
		{"sun", 2, wholeWeight, 80_000_000},
		{"half", 0, Weight{Gold: 250, Reference: 500}, 10_000_000},
		{"rounded", 0, Weight{Gold: 1, Reference: 3}, 6_666_000},
		{"above", 0, Weight{Gold: 900, Reference: 500}, 20_000_000},
		{"never free", 0, Weight{Gold: 1, Reference: 1 << 40}, feeStep},
	} {
		if got, ok := DefaultPricing.Fee(Holdings{}, Piece{Tier: test.tier, Weight: test.weight}); !ok || got != test.want {
			t.Errorf("%s: fee %d %v, want %d", test.name, got, ok, test.want)
		}
	}
	for _, tier := range []int{-2, 3} {
		if _, ok := DefaultPricing.Fee(Holdings{}, Piece{Tier: tier, Weight: wholeWeight}); ok {
			t.Errorf("tier %d has a price", tier)
		}
	}
	if _, ok := DefaultPricing.Fee(Holdings{}, Piece{}); ok {
		t.Error("an unknown level has a price")
	}
}

/*
================
TestJewelryHasItsOwnPart
================
*/
func TestJewelryHasItsOwnPart(t *testing.T) {
	pricing := DefaultPricing
	ring := Piece{Tier: 2, Jewelry: true, Weight: wholeWeight}
	if got, _ := pricing.Fee(Holdings{}, ring); got != 80_000_000 {
		t.Fatalf("default ring fee %d, want the clothing's", got)
	}
	pricing.JewelryPercent, pricing.NormalPercent = 25, 10
	if got, _ := pricing.Fee(Holdings{}, ring); got != 20_000_000 {
		t.Fatalf("Sun ring at 25%%: %d", got)
	}
	ring.Tier = TierNormal
	if got, _ := pricing.Fee(Holdings{}, ring); got != 500_000 {
		t.Fatalf("plain ring at 10%% of 25%%: %d", got)
	}
}

/*
================
TestParsePricing
================
*/
func TestParsePricing(t *testing.T) {
	if got, err := ParsePricing(" "); err != nil || got != DefaultPricing {
		t.Fatalf("empty = %+v, %v", got, err)
	}
	want := Pricing{Base: 7_000_000, SharePercent: 5, Min: 1_000, Max: maxStarFee, Accounts: 1, NormalPercent: 30, JewelryPercent: 40}
	if got, err := ParsePricing("base=7000000, SHARE=5,min=1000,max=1073741823,accounts=1,normal=30,jewelry=40"); err != nil || got != want {
		t.Fatalf("full = %+v, %v", got, err)
	}
	want = DefaultPricing
	want.SharePercent = 20
	if got, err := ParsePricing("share=20"); err != nil || got != want {
		t.Fatalf("partial = %+v, %v", got, err)
	}
	for _, text := range []string{"share", "share=", "share=x", "share=0", "share=101", "share=5,share=6", "cost=5", "min=0", "min=9000000,max=8000000",
		"max=1073741824", "base=999", "base=4294967295", "accounts=0", "share=5,", "base=-1", "normal=0", "normal=101", "jewelry=0"} {
		if _, err := ParsePricing(text); err == nil {
			t.Errorf("%q was accepted", text)
		}
	}
}
