/*
===========================================================================

tradefestival.go - the trade-delivery kind: the Trade Festival

Port-only, custom (SRO_SERVER_MISSIONS; owner decisions 2026-12-13). A
mission of kind "trade-delivery" counts trade runs whose intercity
sales reach params.stars (5 for the Trade Festival). The engine
(game/servermission) owns the count, the completion and the
deduplication; this package validates the definition, follows each
character's trade run and produces contributions.

A run (domain.TradeDeliveryRun, on the character) is the sales between
two goods loads. The producer is the trade's settlement observer
(action.TradeDeliveryObserver), inside the trade's own door:

  - a load opens a new run: the next Seq, the engine's generation and
    the summoned transport's model, no sales;
  - a thief's haul is a run too (owner, 2026-12-21). A pickup of goods
    into a transport that held none opens it; later pickups join it.
    Only a real theft keeps it alive (action decides, by Job Honor's
    rule: a player trader's goods, of another account, that the
    thief's own account killed for); one pickup of any other goods (an
    AI caravan's, goods found on the ground) spoils the whole haul,
    which is marked Counted and never counts;
  - a delivery (action decides which sales are deliveries: an
    intercity sale of the trader's own goods, or a thief's sale of
    stolen goods at the thieves' merchant) adds the good's count to the
    run, when the
    run was loaded under the current generation and is sold from the
    same transport model. A sale from another model is left out and
    the run resumes when the loading model comes back (a model with a
    smaller or larger bag would move the stars' measure);
  - the stars are the caravan's own (action.Runtime.TradeDeliveryTier,
    caravanTierRows on the selling transport), read before and after
    the sale. When the sale makes them reach params.stars while a
    mission of this kind is active and not past its deadline, the run
    counts once: one contribution keyed by the character and the run's
    Seq, in the same commit as the sale.

A run that reached the stars outside such a mission has delivered: its
later sales start above the threshold and never count. A run loaded
with the switch off has no record (or an older one, ignored), and a
generation reset (F6) leaves every older run behind. Nothing here
changes the trade, its gold, EXP or Honor.

===========================================================================
*/
package tradefestival

import (
	"encoding/json"
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
)

const (
	// Kind is the mission kind's name in the operator file.
	Kind = "trade-delivery"
	// contributionAmount is one delivered run.
	contributionAmount = 1
	// minStars and maxStars bound params.stars: the caravan tier reads
	// 1 to 5 stars (TradeTierForLoad, caravan.DifficultyTier).
	minStars = 1
	maxStars = 5
)

/*
================
Params

The kind's params: the stars a run's sales must reach. The number of
runs is the definition's target; name, description and the day reset
are the engine's.
================
*/
type Params struct {
	Stars int `json:"stars"`
}

/*
================
Mission

The kind's mission handler.
================
*/
type Mission struct{}

/*
================
Mission.Validate
================
*/
func (Mission) Validate(def servermission.MissionDef) error {
	params, err := decodeParams(def.Params)
	if err != nil {
		return fmt.Errorf("%s: %w", def.ID, err)
	}
	if params.Stars < minStars || params.Stars > maxStars {
		return fmt.Errorf("%s: params.stars must be %d..%d", def.ID, minStars, maxStars)
	}
	return nil
}

/*
================
decodeParams
================
*/
func decodeParams(raw json.RawMessage) (Params, error) {
	var params Params
	if len(raw) == 0 {
		return params, fmt.Errorf("params.stars is required")
	}
	if err := servermission.DecodeStrict(raw, &params); err != nil {
		return params, fmt.Errorf("params: %w", err)
	}
	return params, nil
}

//============================================================================

/*
================
Door

The store's call a producer may make inside a door (store.Store).
================
*/
type Door interface {
	AppendServerMissionContributionInDoor(division string, c domain.ServerMissionContribution) int64
}

/*
================
Objectives

The division engine's active objective and generation
(servermission.Engine).
================
*/
type Objectives interface {
	Objective() *servermission.Objective
	Generation() int64
}

/*
================
Tiers

The caravan stars of a run's goods on the character's transport
(action.Runtime.TradeDeliveryTier).
================
*/
type Tiers interface {
	TradeDeliveryTier(c *domain.Character, goods []domain.TradeDeliveryGoods) uint8
}

/*
================
Observer

The trade settlement's observer for one division.
================
*/
type Observer struct {
	Division   string
	Door       Door
	Objectives Objectives
	Tiers      Tiers
}

/*
================
Observer.LoadedInDoor

A goods load opens a new run on the character's summoned transport.
================
*/
func (o *Observer) LoadedInDoor(division string, c *domain.Character, _ int64) {
	if division != o.Division || c == nil || c.ActiveCOS == nil {
		return
	}
	seq := uint32(1)
	if c.TradeDelivery != nil {
		seq = c.TradeDelivery.Seq + 1
	}
	c.TradeDelivery = &domain.TradeDeliveryRun{Seq: seq, TransportRef: c.ActiveCOS.RefObjID, Generation: o.Objectives.Generation()}
}

/*
================
Observer.StolenInDoor

A thief's pickup of goods into its summoned transport. fresh: the
transport held no goods before it; theft: the goods are a real theft
(action.tradeDeliveryTheft). Only a fresh pickup can open an eligible
haul. If tracking was lost, existing goods cannot be verified. Keep
the haul ineligible until the next fresh pickup.
================
*/
func (o *Observer) StolenInDoor(division string, c *domain.Character, fresh, theft bool, _ int64) {
	if division != o.Division || c == nil || c.ActiveCOS == nil {
		return
	}
	generation := o.Objectives.Generation()
	run := c.TradeDelivery
	if fresh || run == nil || run.TransportRef != c.ActiveCOS.RefObjID || run.Generation != generation {
		seq := uint32(1)
		if run != nil {
			seq = run.Seq + 1
		}
		c.TradeDelivery = &domain.TradeDeliveryRun{Seq: seq, TransportRef: c.ActiveCOS.RefObjID, Generation: generation, Counted: !fresh || !theft}
		return
	}
	if !theft {
		run.Counted = true
	}
}

/*
================
Observer.SoldInDoor

A delivery: an intercity sale of the trader's own goods, or a thief's
sale of stolen goods at the thieves' merchant. It joins the run when the
run follows this transport model under this generation and has not
counted; the run counts when this sale makes its stars reach the
active mission's.
================
*/
func (o *Observer) SoldInDoor(division string, c *domain.Character, goods domain.TradeDeliveryGoods, atMs int64) {
	if division != o.Division || c == nil || c.ActiveCOS == nil || goods.Count <= 0 {
		return
	}
	run := c.TradeDelivery
	if run == nil || run.Counted || run.TransportRef != c.ActiveCOS.RefObjID || run.Generation != o.Objectives.Generation() {
		return
	}
	before := o.Tiers.TradeDeliveryTier(c, run.Goods)
	run.Add(goods.Codename, goods.Count)
	objective := o.Objectives.Objective()
	if !objective.Accepts(Kind, atMs) {
		return
	}
	params, err := decodeParams(objective.Params)
	if err != nil || int(before) >= params.Stars || int(o.Tiers.TradeDeliveryTier(c, run.Goods)) < params.Stars {
		return
	}
	run.Counted = true
	o.Door.AppendServerMissionContributionInDoor(division, domain.ServerMissionContribution{
		Instance: objective.Instance, Kind: Kind, Key: Key(c.ID, run.Seq),
		Amount: contributionAmount, AtMs: atMs,
	})
}

/*
================
Key

The deduplication key: the character and its run. The engine scopes it
to the mission instance; Counted keeps a run from counting in a later
one (and a spoiled haul from counting at all).
================
*/
func Key(characterID int64, seq uint32) string {
	return fmt.Sprintf("run:%d:%d", characterID, seq)
}
