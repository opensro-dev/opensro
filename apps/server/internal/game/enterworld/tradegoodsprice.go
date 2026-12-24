/*
===========================================================================

tradegoodsprice.go - trade goods worth 95 times their v1.150 price

Port-only, not native (owner decision 2026-10-14, SRO_TRADE_TIERS, updated
for 100M 5-star caravan runs). Every v1.150 trade good (TID 3/3/8) has
reference price 348. With the rule on, each good's reference price and sell
price are scaled once at load, before any owner reads them, and the shops'
policy prices with them (commerce): purchase, sale quotation, thief valuation,
origin buyback, cargo value and stars, the client's tooltips (the published
references) and the website all agree. At 95x (33,060 gold per unit,
1,322,400 per 40-stack), a 5-star reference load (101 stacks) costs
133,562,400 gold, yields 100,171,800 gold (~100.2M) at the Thief Den (75%),
and earns about 20M gold profit one town away (native 10% profit, +50% route
bonus; action/tradetiers.go has the percents and why they came down).

===========================================================================
*/
package enterworld

import "fmt"

// TradeGoodsPriceFactor multiplies a trade good's prices under the rule.
const TradeGoodsPriceFactor = 95

/*
================
IsTradeGoods

A trade good's type IDs: 3/3/8 (ITEM_ETC_TRADE_*).
================
*/
func IsTradeGoods(typeIDs [4]int64) bool {
	return typeIDs[0] == 3 && typeIDs[1] == 3 && typeIDs[2] == 8
}

/*
================
ApplyTradeGoodsPriceFactor

Scales every trade good's reference and sell price before any owner reads
them; the count is the goods changed.
================
*/
func (t *TextdataItems) ApplyTradeGoodsPriceFactor(factor float64) (int, error) {
	t.once.Do(t.load)
	if t.archive != nil {
		return 0, fmt.Errorf("trade goods prices: item references are already archived")
	}
	t.ownRows()
	scaled := 0
	for _, ref := range t.byCodename {
		if ref == nil || !IsTradeGoods(ref.TypeIDs) {
			continue
		}
		for _, field := range []string{"price", "sellPrice"} {
			if value, present := ref.NativeFields.Lookup(field); present {
				ref.NativeFields = ref.NativeFields.With(field, value*factor)
			}
		}
		scaled++
	}
	return scaled, nil
}
