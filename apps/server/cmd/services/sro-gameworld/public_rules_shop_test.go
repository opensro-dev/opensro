/*
===========================================================================

public_rules_shop_test.go - the shop figures for the guide

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/game/item/commerce"
)

// shopTestHour is a round hour of income, so every price is exact.
const shopTestHour = 1_000_000

/*
================
TestShopGuidePricesTheSinksInHours

Each sink carries its hours and the gold those hours cost at the
shard's hour, the same gold the shop asks; the Honor Shop's caps
follow while its goods sell; neither running gives no figures.
================
*/
func TestShopGuidePricesTheSinksInHours(t *testing.T) {
	guide := shopGuide(shopTestHour, true)
	if guide == nil || len(guide.GoldSinks) != len(commerce.GoldSinkGoods()) || len(guide.HonorCaps) == 0 {
		t.Fatalf("guide %+v, want every sink and the caps", guide)
	}
	for _, sink := range guide.GoldSinks {
		if sink.Gold != commerce.GoldSinkPrice(shopTestHour, sink.Codename) || sink.Gold != uint64(sink.Hours*shopTestHour) {
			t.Fatalf("sink %+v: gold is not its hours at %d an hour", sink, shopTestHour)
		}
	}
	if caps := guide.HonorCaps; caps[0].Limit == 0 || len(caps[0].Codenames) == 0 {
		t.Fatalf("first cap %+v, want a limit and its goods", caps[0])
	}
	if got := shopGuide(0, false); got != nil {
		t.Fatalf("nothing running gave %+v, want none", got)
	}
	if got := shopGuide(0, true); len(got.GoldSinks) != 0 || got.GoldHour != 0 {
		t.Fatalf("sinks off gave %+v, want the caps alone", got)
	}
}
