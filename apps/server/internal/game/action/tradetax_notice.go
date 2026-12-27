/*
===========================================================================

tradetax_notice.go - what a specialty shop tells the client about its tax

Port-only, custom. The original names the fortress tax in one place, the
line over a merchant's menu, and otherwise shows prices with the tax
already in them. A trader learns what the tax took only after the sale,
and nothing says so at the shop where the goods are bought.

The catalogue of a specialty shop carries the towns that tax the viewer
now, and each trade-goods quote carries the price before the tax and the
tax beside the gold it pays. All of it comes from the functions that price
the sale itself. Without a tax the catalogue is unchanged.

===========================================================================
*/
package action

import (
	"strconv"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
shopTownTax

One fortress whose specialty shops tax the viewer, in signed percent.
================
*/
type shopTownTax struct {
	FortressID uint32 `json:"fortressId"`
	Rate       int16  `json:"rate"`
}

/*
================
tradeGoodsQuote

A trade-goods stack's amounts 1..Quantity: the seller's gold, and, where a
tax is taken, the price before it and the tax. The seller's gold differs
from price less tax by what a party shares or adds.
================
*/
type tradeGoodsQuote struct {
	totals, prices, taxes []string
	taxed                 bool
}

/*
================
add
================
*/
func (q *tradeGoodsQuote) add(gold int64, credit uint64, tax int64) {
	q.totals = append(q.totals, strconv.FormatInt(gold, 10))
	q.prices = append(q.prices, strconv.FormatInt(int64(credit)+tax, 10))
	q.taxes = append(q.taxes, strconv.FormatInt(tax, 10))
	q.taxed = q.taxed || tax != 0
}

/*
================
tradeTownTaxes

The tax each fortress's specialty shops take from this character now, in
roster order; a holder and its allies are spared as they are at the sale.
================
*/
func (rt *Runtime) tradeTownTaxes(division string, c *enterworld.Character) []shopTownTax {
	var taxes []shopTownTax
	seen := map[uint32]bool{}
	for _, npc := range rt.NpcRoster {
		if npc.FortressID == 0 || seen[npc.FortressID] || npc.TalkFlags&simulation.NpcTalkFlagSpecialTrade == 0 {
			continue
		}
		seen[npc.FortressID] = true
		if rate := int16(rt.grantTaxRate(division, npc, c)); rate != 0 {
			taxes = append(taxes, shopTownTax{FortressID: npc.FortressID, Rate: rate})
		}
	}
	return taxes
}
