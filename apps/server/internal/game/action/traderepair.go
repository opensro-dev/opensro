/*
===========================================================================

traderepair.go - the port-only repair of trade goods stuck in a bag

Before the transfer lane refused it (costransfer.go, #3144), a trade
good could be dragged out of a companion's cargo into the personal
bag, where no native route removes it: the specialty shop buys from
the transport and the row's authored CanDrop bit bars the ground.
Before the pet pickup refused them (cosground.go, #6276), a pickup
pet looted dropped goods into its own bag, stuck the same way. On
character load this repair takes such rows out of both bags and
refunds them, so no bag stays permanently occupied.

===========================================================================
*/
package action

import (
	"math"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

const (
	// tradeRepairPriceField is the reference row's price column, the
	// cargoGoldValue basis of tradetiers.go.
	tradeRepairPriceField = "price"
	// cosBandShift moves a companion's type word to its band (the
	// TidWord>>11 test of cosabnormal.go).
	cosBandShift = 11
)

/*
================
repairedGoods

One trade-goods row a repair removed, for its log line.
================
*/
type repairedGoods struct {
	bag      string
	codename string
	count    int64
	refund   uint64
}

/*
================
repairBagTradeGoods

Port-only, not native: a one-time data repair for a state the
original never produces. On character load, every trade good in the
personal bag and in every pickup pet's bag (the pickup lane's set,
isPickupTradeGoods) is removed and its owner credited the good's
reference price per piece - the cargoGoldValue basis of
tradetiers.go; what was actually paid is not stored. Each repaired
row is logged with the character, bag, codename, count and refund.
The entry paths are closed now (costransfer.go, cosground.go), so
the repair converges: a later load finds nothing and changes
nothing. A trade transport's cargo is never touched: goods belong
there. A refund that would overflow the gold balance is refused the
way the gold-credit lanes refuse it (the pickup grant checks the
same cap before it removes the heap): the rows stay and the repair
retries at the next load rather than wrapping the balance.
================
*/
func (rt *Runtime) repairBagTradeGoods(division, name string) {
	c := rt.findCharacter(division, name)
	if c == nil {
		return
	}
	items := rt.deps.ItemReferences()
	if items == nil {
		return
	}
	var repaired []repairedGoods
	rt.deps.Update(c, "bag-trade-goods-repair", func() bool {
		bag, removed, refund := stripTradeGoods(c.MissionInventory, items, "personal")
		pets := rt.pickupPetBags(c)
		petRows := make([][]domain.InventoryRow, len(pets))
		for i, pet := range pets {
			kept, petRemoved, petRefund := stripTradeGoods(pet.Rows, items, "pickup-pet")
			petRows[i], removed, refund = kept, append(removed, petRemoved...), refund+petRefund
		}
		if len(removed) == 0 {
			return false
		}
		if refund > 0 && goldOf(c) > uint64(math.MaxInt64)-refund {
			log.WithFields(log.Fields{
				"character": c.Name,
				"refund":    refund,
				"gold":      goldOf(c),
			}).Warn("bag trade-goods repair: refund would overflow the gold balance; rows kept until the next load")
			return false
		}
		c.MissionInventory = bag
		for i, pet := range pets {
			pet.Rows = petRows[i]
		}
		if refund > 0 {
			setGold(c, goldOf(c)+refund)
		}
		repaired = removed
		return true
	})
	for _, row := range repaired {
		log.WithFields(log.Fields{
			"character": c.Name,
			"bag":       row.bag,
			"codename":  row.codename,
			"count":     row.count,
			"refund":    row.refund,
		}).Info("bag trade-goods repair: removed a stuck trade good and refunded its reference price (port-only, #3144, #6276)")
	}
}

/*
================
stripTradeGoods

Splits rows into the ones a bag keeps and the trade goods the repair
removes, with the removed rows' total refund.
================
*/
func stripTradeGoods(rows []domain.InventoryRow, items enterworld.ItemRefSource, bag string) ([]domain.InventoryRow, []repairedGoods, uint64) {
	kept := make([]domain.InventoryRow, 0, len(rows))
	var removed []repairedGoods
	var refund uint64
	for _, row := range rows {
		if !isPickupTradeGoods(row.TypeFlags) {
			kept = append(kept, row)
			continue
		}
		rowRefund := tradeGoodsRefund(items, row)
		removed = append(removed, repairedGoods{bag: bag, codename: row.Codename, count: row.StackCount, refund: rowRefund})
		refund += rowRefund
	}
	return kept, removed, refund
}

/*
================
tradeGoodsRefund

A row's reference price per piece times its count; zero when the
row has no reference price.
================
*/
func tradeGoodsRefund(items enterworld.ItemRefSource, row domain.InventoryRow) uint64 {
	ref, found := items.ItemRefByCodename(row.Codename)
	if !found || ref == nil {
		return 0
	}
	price, present := ref.NativeFields.Lookup(tradeRepairPriceField)
	if !present || price < 1 {
		return 0
	}
	return uint64(price) * uint64(row.StackCount)
}

/*
================
pickupPetBags

The bags of every pickup pet (COS band 4) the character holds, summoned
or dormant in its bag row. A companion whose reference is unknown is
left alone: only a known pickup pet is repaired.
================
*/
func (rt *Runtime) pickupPetBags(c *enterworld.Character) []*domain.COSContainer {
	refs, ok := rt.deps.ItemReferences().(enterworld.CharacterRefSource)
	if !ok {
		return nil
	}
	var bags []*domain.COSContainer
	c.VisitCompanions(func(pet *enterworld.CharacterCOS) bool {
		if pet.Container == nil {
			return true
		}
		ref, found := refs.CharacterRefByCodename(pet.Codename)
		if found && ref != nil && ref.TidWord>>cosBandShift == domain.PickupPetBand {
			bags = append(bags, pet.Container)
		}
		return true
	})
	return bags
}
