/*
===========================================================================

character_tradedelivery_test.go - a trade run's goods: one entry per good,
cumulative counts, bounded

===========================================================================
*/
package domain

import (
	"fmt"
	"reflect"
	"testing"
)

/*
================
TestTradeDeliveryRunAddsOneEntryPerGood

Stacks of one good sold apart fold into one entry; another good opens
its own. Empty names and non-positive counts change nothing.
================
*/
func TestTradeDeliveryRunAddsOneEntryPerGood(t *testing.T) {
	var run TradeDeliveryRun
	run.Add("ITEM_ETC_TRADE_CH_01", 40)
	run.Add("ITEM_ETC_TRADE_CH_02", 10)
	run.Add("ITEM_ETC_TRADE_CH_01", 25)
	run.Add("", 5)
	run.Add("ITEM_ETC_TRADE_CH_02", 0)
	run.Add("ITEM_ETC_TRADE_CH_02", -3)
	want := []TradeDeliveryGoods{{Codename: "ITEM_ETC_TRADE_CH_01", Count: 65}, {Codename: "ITEM_ETC_TRADE_CH_02", Count: 10}}
	if !reflect.DeepEqual(run.Goods, want) {
		t.Fatalf("goods %+v, want %+v", run.Goods, want)
	}
}

/*
================
TestTradeDeliveryRunSaturates

A count saturates at TradeDeliveryMaxCount whatever is added, and the
list stops at TradeDeliveryMaxGoods distinct goods.
================
*/
func TestTradeDeliveryRunSaturates(t *testing.T) {
	var run TradeDeliveryRun
	run.Add("ITEM_ETC_TRADE_CH_01", TradeDeliveryMaxCount-1)
	run.Add("ITEM_ETC_TRADE_CH_01", TradeDeliveryMaxCount)
	run.Add("ITEM_ETC_TRADE_CH_01", 1<<62)
	if got := run.Goods[0].Count; got != TradeDeliveryMaxCount {
		t.Fatalf("count %d, want the cap %d", got, TradeDeliveryMaxCount)
	}
	for i := 0; i < TradeDeliveryMaxGoods+5; i++ {
		run.Add(fmt.Sprintf("GOOD_%d", i), 1)
	}
	if len(run.Goods) != TradeDeliveryMaxGoods {
		t.Fatalf("%d goods listed, want the bound %d", len(run.Goods), TradeDeliveryMaxGoods)
	}
}
