package domain

import (
	"encoding/json"
	"testing"
	"time"
)

func TestDeliveryRewards(t *testing.T) {
	at := time.Unix(10000, 0)
	var p TradeRewardPool
	p.BuyCargo("a", "1", 8, 9984120, 0)
	before := p
	got := p.SellCargo("a", "1", 8, 17472210, at)
	if got.Bonus != 7488090 || got.Honor != 0 || got.Progress != 9984120 {
		t.Fatal(got)
	}
	if before.delivery("a").Receipts["1"].Paid != 9984120 {
		t.Fatal("mutated precommit snapshot")
	}
	if p.SellCargo("a", "1", 8, 17472210, at) != (DeliveryResult{}) {
		t.Fatal("replay")
	}
	raw, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	var reopened TradeRewardPool
	if err = json.Unmarshal(raw, &reopened); err != nil {
		t.Fatal(err)
	}
	reopened.BuyCargo("a", "alt", 2, 20000000, 0)
	got = reopened.SellCargo("a", "alt", 1, 15000000, at.Add(time.Minute))
	if got.Bonus != 11910 || got.Honor != 1 || got.Progress != 9984120 {
		t.Fatal(got)
	}
	got = reopened.SellCargo("a", "alt", 1, 15000000, at.Add(DeliveryWindow))
	if got.Bonus != 7488090 || got.Honor != 1 || got.Progress != 9984120 {
		t.Fatal(got)
	}
}
func TestDeliveryRejectsUnpaidGoods(t *testing.T) {
	var p TradeRewardPool
	at := time.Unix(10000, 0)
	p.BuyCargo("a", "1", 2, 20000000, 0)
	for _, sale := range []struct {
		account, key string
		price        uint64
	}{{"b", "1", 20000000}, {"a", "2", 20000000}, {"a", "1", 0}, {"a", "1", 10000000}, {"a", "1", 20000000}} {
		if p.SellCargo(sale.account, sale.key, 1, sale.price, at) != (DeliveryResult{}) {
			t.Fatal(sale)
		}
	}
}
