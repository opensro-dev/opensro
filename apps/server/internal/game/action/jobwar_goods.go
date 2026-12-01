/*
===========================================================================

jobwar_goods.go - the Job War's marked goods: drop, sale and loss

Port-only, not native (SRO_JOB_WAR, off by default; jobwar.go). The
goods the Behemoth sheds are ordinary trade goods whose trade owner is
the run's marker (jobwar.Marker): the native goods rules carry it
unchanged through pickup (a thief with a transport out), merge (same
owner only), cargo moves, the storage refusals, the scatter and the
record. Two things read the marker:

- the Thief Town sale tells the event what was sold, as stars on the
  native reference (jobWarSaleInDoor, then GoodsSold after the commit);
- nothing else: goods lost or never sold earn nothing.

Job honor ignores marked goods (D7): see jobWarMarked's callers in
tradepickup.go, commerce.go and jobhonor.go.

===========================================================================
*/

package action

import (
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
jobWarMarked

Whether a trade owner string is a Job War marker. Marked goods exist
only once the event has run, so every caller's native path is
unchanged for every other owner.
================
*/
func jobWarMarked(owner string) bool {
	_, ok := jobwar.ParseMarker(owner)
	return ok
}

// jobWarScatterMin and jobWarScatterMax are the ring a Job War load's
// heaps fall on around the caravan (owner, 2026-12-01): wider than a
// monster's drop, so 234 heaps stay apart enough to click.
const (
	jobWarScatterMin float32 = 20
	jobWarScatterMax float32 = 60
)

/*
================
JobWarDropGoods

One heap of trade goods (codename, quantity) shed around the Behemoth
gid at at, on the jobWarScatterMin..Max ring, stamped with runID's
marker, the way a transport's cargo scatters on its death
(scatterTransportCargo): reserved to no one and
lost to no one (no LostTo), so the native goods pickup lets a thief
with a transport out load it and refuses traders (not their alias) and
hunters. Returns the heap's public frames, or nil when the goods are
unknown or the ground refuses them. Port of the POC's
CaravanEventDropGoods with the marker added.
================
*/
func (rt *Runtime) JobWarDropGoods(division string, gid uint32, at simulation.Spawn, codename string, qty uint16, runID string, nowMs int64) []wire.Frame {
	if rt == nil || rt.deps == nil || qty == 0 || runID == "" {
		return nil
	}
	items := rt.deps.ItemReferences()
	if items == nil {
		return nil
	}
	ref, ok := items.ItemRefByCodename(codename)
	if !ok || ref == nil || !inventory.IsTradeGoods(ref.TypeFlags()) {
		simulation.JobWarLog.Warnf("jobwar: %s is not a trade good, nothing dropped", codename)
		return nil
	}
	goods := inventory.Item{RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), Quantity: qty,
		TradeOwner: jobwar.Marker(runID)}
	planned := rt.scatterWithin(PlanItemDrop(goods, qty, at, "", time.UnixMilli(nowMs)), at, jobWarScatterMin, jobWarScatterMax)
	added := rt.addMonsterGround(division, gid, planned)
	if added.Gid == 0 {
		return nil
	}
	frames := rt.groundReferences([]grounditem.Item{added})
	return append(frames, wire.DropBroadcastFrames(added.SpawnRow(true))...)
}

/*
================
jobWarSale

What a committed marked sale tells the event (GoodsSold): the run and
the sale's micro-stars. Zero runID: nothing.
================
*/
type jobWarSale struct {
	runID string
	micro int64
}

// jobWarStarsFull is the stars of the full reference load
// (TradeTierForLoad: a brim-full transport earns 5).
const jobWarStarsFull = 5

/*
================
jobWarSaleInDoor

Inside the sale's door: a sale of runID's marked goods at a Thief Town
merchant (the thief-buy talk flag, the same test tradeSaleValue prices
by) captures the run and its micro-stars (jobWarSaleMicroStars). A sale
elsewhere, an unmarked sale or the event off captures nothing, so
ordinary goods never reach the event.
================
*/
func (rt *Runtime) jobWarSaleInDoor(npc simulation.NpcDef, owner, codename string, typeFlags uint16, soldQty uint16) jobWarSale {
	if rt.JobWar == nil || npc.TalkFlags&simulation.NpcTalkFlagThiefBuy == 0 {
		return jobWarSale{}
	}
	runID, ok := jobwar.ParseMarker(owner)
	if !ok {
		return jobWarSale{}
	}
	return jobWarSale{runID: runID, micro: rt.jobWarSaleMicroStars(codename, typeFlags, soldQty)}
}

/*
================
jobWarSaleMicroStars

The stars a sale of qty goods is worth, in micro-stars: the native
caravan measure made continuous (owner, 2026-12-01). The sold goods'
reference value (cargoRowsValue) over the full reference load's
(mallTierReferenceSlots stacks of them, cargoRowsStackValue), times the
five stars of a full load. It reads only what was sold, never the
transport it came from, so neither its size nor splitting the goods
over sales or transports changes the total; it rounds down, so a split
never gains.
================
*/
func (rt *Runtime) jobWarSaleMicroStars(codename string, typeFlags uint16, qty uint16) int64 {
	part := []domain.InventoryRow{{Codename: codename, TypeFlags: typeFlags, StackCount: int64(qty)}}
	full := mallTierReferenceSlots * rt.cargoRowsStackValue(part)
	if full == 0 {
		return 0
	}
	return int64(rt.cargoRowsValue(part) * jobWarStarsFull * jobwar.MicroStarsPerStar / full)
}

/*
================
postJobWarSale

The sale hook after the sale's commit; seller is the sale's detached
snapshot. Returns the seller's frames.
================
*/
func (rt *Runtime) postJobWarSale(seller *enterworld.Character, sale jobWarSale) []wire.Frame {
	if rt.JobWar == nil || sale.runID == "" {
		return nil
	}
	return rt.JobWar.GoodsSold(seller, sale.runID, sale.micro, rt.Now())
}

/*
================
jobWarParties

Each party member's party key (its process-local order plus one, never
zero) by gid, for the samples. Nil without a party source.
================
*/
func (rt *Runtime) jobWarParties(division string) map[uint32]uint64 {
	if rt.RewardParties == nil {
		return nil
	}
	out := map[uint32]uint64{}
	for _, p := range rt.RewardParties(division) {
		for _, gid := range p.Members {
			out[gid] = p.Order + 1
		}
	}
	return out
}
