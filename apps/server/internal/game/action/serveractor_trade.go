/*
===========================================================================

serveractor_trade.go - what an AI caravan Trader's goods are worth
(port-only, SRO_AI_CARAVANS)

A hired Trader's goods are priced the way a player's own are: the stars
follow the cargo's gold against a full load of the same goods in the same
transport (TradeTierForLoad's fractions), and the sale at a town's shop is
the native foreign sale of each row (tradeSaleValue: the shop's trade
quotation, the Jangan route profit, the town tax).

===========================================================================
*/
package action

import (
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/tunables"
)

// starLoadPermille is the least share of a full load (per mille) that earns
// each star under TradeTierForLoad; a first star asks a tenth.
var starLoadPermille = [6]uint64{0, 100, 200, 400, 700, 1000}

/*
================
ServerActorStarGoods

The gold of goods that rates stars on the AI Trader's transport: the
least cargo TradeTierForLoad gives that star, a full load being the
transport's slots of its goods' full stacks. Zero while the transport or
its goods are unknown (the caller keeps its own price).
================
*/
func (rt *Runtime) ServerActorStarGoods(division, name string, stars uint8) int64 {
	if stars < 1 || stars > 5 {
		return 0
	}
	c := rt.findCharacter(division, name)
	if c == nil || !c.RuntimeOnly {
		return 0
	}
	var full uint64
	rt.deps.Read(division, func() { full = rt.caravanFullValue(c) })
	return int64(full * starLoadPermille[stars] / 1000)
}

/*
================
ServerActorCargoSale

What the AI Trader's goods sell for at the named shop, row by row as a
player's sale is valued (tradeSaleValue: quotation, route profit, tax).
False when the shop or the goods cannot be valued.
================
*/
func (rt *Runtime) ServerActorCargoSale(division, name, shopCodename string) (int64, bool) {
	gold, _, ok := rt.ServerActorCargoSaleReward(division, name, shopCodename)
	return gold, ok
}

// cargoSaleTotals is what an AI transport's cargo sells for at one shop:
// the gold, the Job EXP, and the profit job honor scores (jobhonor.go
// tradeHonorPoints reads profit, not value, for a player's sale too).
type cargoSaleTotals struct {
	gold   int64
	jobExp int64
	profit int64
	valued bool
}

/*
================
ServerActorCargoSaleReward

Values an AI Trader's or AI Thief's transport cargo at the named shop,
returning both total sale gold and total Job EXP earned across every row
(using the native TradeJobExperience multiplier on each row's profit).
================
*/
func (rt *Runtime) ServerActorCargoSaleReward(division, name, shopCodename string) (int64, int64, bool) {
	c := rt.findCharacter(division, name)
	if c == nil || !c.RuntimeOnly {
		return 0, 0, false
	}
	totals := rt.serverActorCargoSale(division, c, shopCodename)
	return totals.gold, totals.jobExp, totals.valued
}

/*
================
serverActorCargoSale

The AI character's transport cargo valued row by row at the named shop,
as a player's own sale is (tradeSaleValue).
================
*/
func (rt *Runtime) serverActorCargoSale(division string, c *enterworld.Character, shopCodename string) cargoSaleTotals {
	var totals cargoSaleTotals
	if rt.Commerce == nil {
		return totals
	}
	shop := -1
	for i := range rt.NpcRoster {
		if strings.EqualFold(rt.NpcRoster[i].Codename, shopCodename) {
			shop = i
			break
		}
	}
	if shop < 0 {
		return totals
	}
	npc := rt.NpcRoster[shop]
	settings := tunables.Current()
	rt.deps.Read(division, func() {
		if c.ActiveCOS == nil || c.ActiveCOS.Container == nil {
			return
		}
		sellerJob := enterworld.DressedJob(c)
		if sellerJob == domain.JobNone {
			sellerJob = c.Job.Type
		}
		tier, _ := rt.caravanTier(c)
		oneStar := tier == 1
		for _, row := range c.ActiveCOS.Container.Rows {
			if row.StackCount <= 0 || !inventory.IsTradeGoods(row.TypeFlags) {
				continue
			}
			item := inventory.Item{RefObjID: row.RefObjID, Codename: row.Codename, TypeFlags: row.TypeFlags, Quantity: uint16(row.StackCount), TradeOwner: row.TradeOwner}
			if credit, profit, _, ok := rt.tradeSaleValue(division, c, npc, item, settings); ok {
				totals.gold += int64(credit)
				if profit > 0 {
					totals.jobExp += commerce.TradeJobExperience(sellerJob, profit, oneStar)
					totals.profit += profit
				}
				totals.valued = true
			}
		}
	})
	return totals
}

/*
================
GrantCaravanJobExperience

Awards Job EXP earned by a hired AI Trader or AI Thief's cargo sale to its
hirer inside a character mutation door, returning the progression wire frames
to push to the online session.
================
*/
func (rt *Runtime) GrantCaravanJobExperience(division, playerName string, sellerJob uint8, exp int64) ([]wire.Frame, bool) {
	if exp <= 0 || (sellerJob != domain.JobTrader && sellerJob != domain.JobThief) {
		return nil, false
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	c := rt.findCharacter(division, playerName)
	if c == nil || c.RuntimeOnly {
		return nil, false
	}
	var frames []wire.Frame
	committed := rt.deps.Update(c, "caravan-hire-job-exp", func() bool {
		if c.RuntimeOnly || c.DeletePending || enterworld.DressedJob(c) != sellerJob {
			return false
		}
		var ok bool
		frames, ok = rt.addJobExperience(division, c, exp)
		return ok
	})
	if !committed {
		return nil, false
	}
	return frames, true
}
