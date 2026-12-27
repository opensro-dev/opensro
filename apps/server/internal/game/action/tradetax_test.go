/*
===========================================================================

tradetax_test.go - the fortress tax on trade goods, native and profit only

===========================================================================
*/
package action

import (
	"encoding/json"
	"reflect"
	"testing"

	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
)

// The fixture's good costs 101 and sells for 111 in the taxed town.
const (
	tradeTaxRate   int16  = 20
	tradeTaxNpcRef uint32 = 2010
	offeredPrice   uint64 = 60
)

/*
================
TestTradeTaxProfitOnlyFromEnv
================
*/
func TestTradeTaxProfitOnlyFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "0": false, "yes": false, "on": true, "1": true, " TRUE ": true} {
		t.Setenv(EnvTradeTaxProfitOnly, value)
		if got := TradeTaxProfitOnlyFromEnv(); got != want {
			t.Errorf("%q: %v, want %v", value, got, want)
		}
	}
}

/*
================
TestTradeSaleTaxesPriceOrProfit

One trader sells the same three goods under both rules. The quote, the gold
paid and the fortress's treasury agree with each other.
================
*/
func TestTradeSaleTaxesPriceOrProfit(t *testing.T) {
	cases := []struct {
		name       string
		profitOnly bool
		rate       int16
		quote      []string
		treasury   int64
	}{
		{"native", false, tradeTaxRate, []string{"89", "178", "267"}, 66},
		{"profit only", true, tradeTaxRate, []string{"109", "218", "327"}, 6},
		{"profit only, no tax", true, 0, []string{"111", "222", "333"}, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, c := traderFixture(t, false)
			rt.TradeTaxProfitOnly = tc.profitOnly
			bindMerchantTax(t, rt, tradeTaxNpcRef, tc.rate, 77)
			var shop shopProjection
			if err := json.Unmarshal(rt.shopCatalog(testDivision, c, 17).Payload, &shop); err != nil {
				t.Fatal(err)
			}
			if len(shop.SaleQuotes) != 1 || !reflect.DeepEqual(shop.SaleQuotes[0].Totals, tc.quote) {
				t.Fatalf("quote %+v, want %v", shop.SaleQuotes, tc.quote)
			}
			before := goldOf(c)
			trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeShopSell, NpcGID: 17, SourceSlot: 13, Quantity: 3})
			if paid := goldText(goldOf(c) - before); paid != tc.quote[2] {
				t.Fatalf("paid %s, quoted %s", paid, tc.quote[2])
			}
			if record, _ := rt.Fortresses.Get(testDivision, 1); record.TaxGold != tc.treasury {
				t.Fatalf("treasury %d, want %d", record.TaxGold, tc.treasury)
			}
		})
	}
}

func goldText(n uint64) string {
	text, _ := json.Marshal(n)
	return string(text)
}

/*
================
TestTradeTaxLeavesALosslessSaleAlone

A good sold for what it cost, or for less, has earned nothing to tax.
================
*/
func TestTradeTaxLeavesALosslessSaleAlone(t *testing.T) {
	rt, c := traderFixture(t, false)
	rt.TradeTaxProfitOnly = true
	bindMerchantTax(t, rt, tradeTaxNpcRef, tradeTaxRate, 77)
	npc := rt.NpcRoster[0]
	for _, tc := range []struct{ credit, profit, kept, tax int64 }{
		{1000, 0, 1000, 0}, {1000, -50, 1000, 0}, {1000, 200, 960, 40}, {1000, 1500, 800, 200}, {-5, 10, 0, 0},
	} {
		kept, tax, valid := rt.taxTradeSale(testDivision, npc, c, tc.credit, tc.profit)
		if !valid || int64(kept) != tc.kept || tax != tc.tax {
			t.Errorf("credit %d profit %d: kept %d tax %d, want %d and %d", tc.credit, tc.profit, kept, tax, tc.kept, tc.tax)
		}
	}
}

/*
================
TestTradeShopNamesAZeroTax

Goods sold without profit owe nothing under the profit-only rule. Their
quote still names the zero, so a mixed load adds up on the client.
================
*/
func TestTradeShopNamesAZeroTax(t *testing.T) {
	rt, c := traderFixture(t, false)
	rt.TradeTaxProfitOnly = true
	bindMerchantTax(t, rt, tradeTaxNpcRef, tradeTaxRate, 77)
	clear(rt.Commerce.TradeQuotations)
	var shop shopProjection
	if err := json.Unmarshal(rt.shopCatalog(testDivision, c, 17).Payload, &shop); err != nil {
		t.Fatal(err)
	}
	if len(shop.SaleQuotes) != 1 {
		t.Fatalf("quotes %+v", shop.SaleQuotes)
	}
	quote := shop.SaleQuotes[0]
	if !reflect.DeepEqual(quote.Taxes, []string{"0", "0", "0"}) || !reflect.DeepEqual(quote.Prices, quote.Totals) {
		t.Fatalf("prices %v taxes %v totals %v", quote.Prices, quote.Taxes, quote.Totals)
	}
}

/*
================
TestTradeGoodsPurchaseTax

Under the rule only trade goods are bought untaxed; the shop's other offers
keep the fortress's rate.
================
*/
func TestTradeGoodsPurchaseTax(t *testing.T) {
	for _, profitOnly := range []bool{false, true} {
		rt, c := traderFixture(t, false)
		rt.TradeTaxProfitOnly = profitOnly
		bindMerchantTax(t, rt, tradeTaxNpcRef, tradeTaxRate, 77)
		goods, _ := rt.deps.ItemReferences().ItemRefByCodename(c.MissionInventory[1].Codename)
		tax := rt.commerceTax(testDivision, rt.NpcRoster[0], c)
		other := *goods
		other.TypeIDs = [4]int64{3, 3, 1, 1}
		for _, offer := range []commerce.Offer{{Ref: goods, Price: offeredPrice}, {Ref: &other, Price: offeredPrice}} {
			want := uint64(72)
			if profitOnly && offer.Ref == goods {
				want = offeredPrice
			}
			if price, valid := offerUnitPrice(offer, rt.offerTax(offer, tax)); !valid || price != want {
				t.Errorf("profit only %v, %s: price %d, want %d", profitOnly, offer.Ref.Codename, price, want)
			}
		}
	}
}

/*
================
TestTradeShopNamesItsTax

A specialty shop's catalogue names each taxed town once, and its quotes add
up: the gold paid is the price less the tax. The guild that holds the
fortress sees neither, and a shop without a tax sends the plain catalogue.
================
*/
func TestTradeShopNamesItsTax(t *testing.T) {
	holder := int64(77)
	for _, tc := range []struct {
		name       string
		rate       int16
		profitOnly bool
		guild      *int64
		towns      []shopTownTax
		prices     []string
		taxes      []string
	}{
		{"full price", tradeTaxRate, false, nil, []shopTownTax{{1, 20}}, []string{"111", "222", "333"}, []string{"22", "44", "66"}},
		{"profit only", tradeTaxRate, true, nil, []shopTownTax{{1, 20}}, []string{"111", "222", "333"}, []string{"2", "4", "6"}},
		{"a bonus", -tradeTaxRate, false, nil, []shopTownTax{{1, -20}}, []string{"111", "222", "333"}, []string{"-22", "-44", "-66"}},
		{"the holder", tradeTaxRate, false, &holder, nil, nil, nil},
		{"no tax", 0, true, nil, nil, nil, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, c := traderFixture(t, false)
			rt.TradeTaxProfitOnly = tc.profitOnly
			c.GuildID = tc.guild
			// A second trader of the same fortress adds no second row.
			second := rt.NpcRoster[0]
			second.ObjectID++
			rt.NpcRoster = append(rt.NpcRoster, second)
			bindMerchantTax(t, rt, tradeTaxNpcRef, tc.rate, holder)
			var shop shopProjection
			if err := json.Unmarshal(rt.shopCatalog(testDivision, c, 17).Payload, &shop); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(shop.TownTaxes, tc.towns) || shop.TaxOnProfit != (tc.profitOnly && tc.towns != nil) {
				t.Fatalf("towns %+v on profit %v", shop.TownTaxes, shop.TaxOnProfit)
			}
			if len(shop.SaleQuotes) != 1 {
				t.Fatalf("quotes %+v", shop.SaleQuotes)
			}
			if quote := shop.SaleQuotes[0]; !reflect.DeepEqual(quote.Prices, tc.prices) || !reflect.DeepEqual(quote.Taxes, tc.taxes) {
				t.Fatalf("prices %v taxes %v", quote.Prices, quote.Taxes)
			}
		})
	}
}
