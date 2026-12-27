/*
===========================================================================

tradetax.go - the fortress tax on trade goods, taken from the profit only

Port-only, custom (SRO_TRADE_TAX_PROFIT_ONLY; off is native). Natively the
holder of a fortress taxes the full price of every purchase and every sale
in its town. Trade goods earn 15% to 40% of their price, so a 20% rate,
paid once on the way out or once on the way home, takes more than a short
route earns and most of a long one (BR-261226-0104-7E12: a full Donwhang
to Jangan load lost 19 million gold).

With the rule on, the same rate is taken from what a sale earns. A load
that earns nothing pays nothing, and a purchase, which has earned nothing
yet, is not taxed. Every other shop price keeps the native tax.

===========================================================================
*/
package action

import (
	"os"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/world/simulation"
)

// EnvTradeTaxProfitOnly turns the rule on ("on", "1", "true").
const EnvTradeTaxProfitOnly = "SRO_TRADE_TAX_PROFIT_ONLY"

/*
================
TradeTaxProfitOnlyFromEnv
================
*/
func TradeTaxProfitOnlyFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvTradeTaxProfitOnly))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
offerTax

The tax on buying one offer: none on trade goods under the rule, the
merchant's own tax otherwise.
================
*/
func (rt *Runtime) offerTax(o commerce.Offer, tax commerce.Tax) commerce.Tax {
	if rt.TradeTaxProfitOnly && o.Ref != nil && inventory.IsTradeGoods(o.Ref.TypeFlags()) {
		return commerce.Tax{}
	}
	return tax
}

/*
================
taxTradeSale

What a trade-goods sale of credit gold, profit of it earned, leaves the
seller, and the tax it paid. The same AdjustPrice rounds both rules.
================
*/
func (rt *Runtime) taxTradeSale(division string, npc simulation.NpcDef, c *enterworld.Character, credit, profit int64) (uint64, int64, bool) {
	base := uint64(max(credit, 0))
	taxable := base
	if rt.TradeTaxProfitOnly {
		taxable = min(base, uint64(max(profit, 0)))
	}
	kept, valid := commerce.AdjustPrice(taxable, rt.commerceTax(division, npc, c), false)
	if !valid {
		return 0, 0, false
	}
	return base - taxable + kept, int64(taxable - kept), true
}
