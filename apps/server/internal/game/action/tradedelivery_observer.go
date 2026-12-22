/*
===========================================================================

tradedelivery_observer.go - goods loads and intercity trader sales, seen
inside their settlement door

Port-only, custom (SRO_SERVER_MISSIONS). The Server Mission Engine's
trade-delivery kind (servermission/tradefestival, the Trade Festival)
counts a trade run once its intercity sales reach the required stars.
It follows the run on the character (domain.TradeDeliveryRun), so it
must see, in the same commit as the trade:

  - each goods purchase into the summoned transport (a load opens a
    run, as Job Honor's runs open);
  - each intercity sale of a player trader's own goods: a dressed
    trader, not an AI caravan actor, at a special merchant that is not
    the thieves' and does not stock the good (the good's home town
    sells at its own price, tradeSaleValue's origin branch), and never
    Job War goods;
  - each goods pickup by a dressed player thief (owner, 2026-12-21),
    with whether the goods are a real theft by Job Honor's rule
    (openCargoRun): goods of a player trader of another account, not
    an AI caravan's (hired or not), that the thief's own account killed
    for (grounditem.Item.LostTo). The thief's own shed haul picked back
    up is the haul it already holds and is not told; Job War goods
    neither;
  - each sale of stolen goods by a dressed player thief at the
    thieves' merchant, never its own goods nor Job War goods.

Nothing here changes the trade: the observer runs at the end of
settle, after the last refusal, and reads the sale the door already
priced and paid. The stars a run's sales earn are the caravan's own
(caravanTierRows), rated on the selling transport. With the switch off
TradeDeliveryObserver is nil and nothing here runs.

===========================================================================
*/
package action

import (
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TradeDeliveryObserver

LoadedInDoor gets a committed goods purchase into the character's
summoned transport; StolenInDoor a thief's goods pickup into it (fresh:
the transport held no goods before; theft: tradeDeliveryTheft);
SoldInDoor a delivery (the good and the count sold): an intercity sale
of a player trader's own goods or a thief's sale of stolen goods. They
run inside the trade's or the pickup's door, once it can no longer be
refused, with the door's clock. They may change only the character's TradeDelivery record and
queue store contributions.
================
*/
type TradeDeliveryObserver interface {
	LoadedInDoor(division string, c *enterworld.Character, atMs int64)
	StolenInDoor(division string, c *enterworld.Character, fresh, theft bool, atMs int64)
	SoldInDoor(division string, c *enterworld.Character, goods domain.TradeDeliveryGoods, atMs int64)
}

/*
================
intercityTraderSale

Whether a trade goods sale is a delivery: a dressed player trader
selling its own unmarked goods at a special merchant that is neither
the thieves' nor the good's home shop.
================
*/
func (rt *Runtime) intercityTraderSale(c *enterworld.Character, npc simulation.NpcDef, item inventory.Item) bool {
	if c.RuntimeOnly || enterworld.DressedJob(c) != domain.JobTrader {
		return false
	}
	if npc.TalkFlags&simulation.NpcTalkFlagThiefBuy != 0 || npc.TalkFlags&simulation.NpcTalkFlagSpecialTrade == 0 {
		return false
	}
	if item.TradeOwner != c.Job.Alias || jobWarMarked(item.TradeOwner) {
		return false
	}
	return !rt.merchantStocksItem(npc, item.RefObjID)
}

/*
================
thiefDeliverySale

Whether a trade goods sale is a thief's delivery: a dressed player thief
selling goods it does not own at the thieves' merchant, never Job War
goods. Whether the goods were a real theft is the haul's
(tradeDeliveryTheft, told at the pickup).
================
*/
func thiefDeliverySale(c *enterworld.Character, npc simulation.NpcDef, item inventory.Item) bool {
	if c.RuntimeOnly || enterworld.DressedJob(c) != domain.JobThief || npc.TalkFlags&simulation.NpcTalkFlagThiefBuy == 0 {
		return false
	}
	return item.TradeOwner != "" && item.TradeOwner != c.Job.Alias && !jobWarMarked(item.TradeOwner)
}

/*
================
tradeDeliveryTheft

Whether goods a player thief picks up are a real theft, by Job Honor's
rule (openCargoRun): the thief's own account killed for them (lostTo),
and their owner alias is a player trader's of another account. An AI
caravan actor's goods, hired or not, an alias no character carries and
goods no kill of the thief's account dropped are not. The walk reads
live character records, so it runs inside the division's read door,
outside the pickup's update door.
================
*/
func (rt *Runtime) tradeDeliveryTheft(division string, thief *enterworld.Character, owner, lostTo string) bool {
	if thief == nil || thief.AccountID == "" || owner == "" || lostTo != thief.AccountID {
		return false
	}
	theft := false
	rt.deps.Read(division, func() {
		for _, other := range rt.deps.CharactersForDivision(division) {
			if other == nil || !strings.EqualFold(other.Job.Alias, owner) {
				continue
			}
			theft = !other.RuntimeOnly && other.AccountID != "" && other.AccountID != thief.AccountID
			return
		}
	})
	return theft
}

/*
================
tradeDeliveryThief

Whether a goods pickup is told to the observer: a dressed player thief's,
not of Job War goods nor of its own shed haul (shedBy).
================
*/
func (rt *Runtime) tradeDeliveryThief(c *enterworld.Character, owner, shedBy string) bool {
	return rt.TradeDeliveryObserver != nil && !c.RuntimeOnly && enterworld.DressedJob(c) == domain.JobThief &&
		!jobWarMarked(owner) && !strings.EqualFold(shedBy, c.Name)
}

/*
================
cargoHoldsTradeGoods

Whether a transport's bag holds any trade goods.
================
*/
func cargoHoldsTradeGoods(inv *inventory.Inventory) bool {
	for _, item := range inv.Items() {
		if inventory.IsTradeGoods(item.TypeFlags) {
			return true
		}
	}
	return false
}

/*
================
commerceSettlement.noteTradeDelivery

The sale's delivery, kept for observeTradeDelivery: only with the
observer installed, so the switch off reads nothing more.
================
*/
func (s *commerceSettlement) noteTradeDelivery(item inventory.Item) {
	if s.rt.TradeDeliveryObserver == nil || (!s.rt.intercityTraderSale(s.c, s.npc, item) && !thiefDeliverySale(s.c, s.npc, item)) {
		return
	}
	s.delivered = domain.TradeDeliveryGoods{Codename: item.Codename, Count: int64(s.q.Quantity)}
}

/*
================
commerceSettlement.observeTradeDelivery

Tells the observer the door's load or delivery. Called last in settle,
when the trade can no longer be refused.
================
*/
func (s *commerceSettlement) observeTradeDelivery() {
	observer := s.rt.TradeDeliveryObserver
	if observer == nil {
		return
	}
	nowMs := s.rt.Now().UnixMilli()
	if s.boughtGoods {
		observer.LoadedInDoor(s.division, s.c, nowMs)
	}
	if s.delivered.Count > 0 {
		observer.SoldInDoor(s.division, s.c, s.delivered, nowMs)
	}
}

/*
================
TradeDeliveryTier

The caravan tier of a run's sold goods on the character's summoned
transport: caravanTierRows over one row per good, rebuilt from its
codename and cumulative count (the reference gives the type, as the
cargo reads it). A good with no reference is not rated, as the cargo
value skips it. 0 with no transport bag or nothing to rate. Read
inside the character's door.
================
*/
func (rt *Runtime) TradeDeliveryTier(c *enterworld.Character, goods []domain.TradeDeliveryGoods) uint8 {
	if c == nil || c.ActiveCOS == nil || c.ActiveCOS.Container == nil {
		return 0
	}
	items := rt.deps.ItemReferences()
	rows := make([]domain.InventoryRow, 0, len(goods))
	for _, good := range goods {
		ref, found := items.ItemRefByCodename(good.Codename)
		if !found || ref == nil || good.Count <= 0 {
			continue
		}
		rows = append(rows, domain.InventoryRow{RefObjID: ref.RefObjID, Codename: good.Codename, TypeFlags: ref.TypeFlags(), StackCount: good.Count})
	}
	// An empty list would be rated as the transport's own (sameRows).
	if len(rows) == 0 {
		return 0
	}
	tier, _ := rt.caravanTierRows(c, rows)
	return tier
}
