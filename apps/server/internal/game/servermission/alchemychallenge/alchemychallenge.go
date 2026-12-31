/*
===========================================================================

alchemychallenge.go - the alchemy-success kind: the ALCHEMY_SUCCESS objective

Port-only, custom (SRO_SERVER_MISSIONS; owner decisions F10, F11). A
mission of kind "alchemy-success" counts distinct equipment items that a
successful native reinforcement brings to the mission's target plus or
above while the mission is active. The engine (game/servermission) owns
the count, the completion and the deduplication; this package only
validates the definition and produces contributions.

The producer is the reinforcement door's observer
(action.ReinforceObserver). Inside that door, for an eligible item
(weapon, shield, armor or accessory of any degree; never the Devil's
Spirit):

  - an item without a persistent identity gets one (F10): the store's
    shard-wide counter, committed with the item;
  - when the active mission is of this kind, its deadline has
    not passed and the reinforcement reached its target plus or above,
    one contribution keyed by the item's identity is queued in the store's
    outbox for that mission instance, in the same commit (F11).

The engine counts a key once per mission instance, so an item counts at
most once per mission (+9, then +10, then +11 is one item) and again in
a later one; a moved item keeps its
identity and with it its key. Nothing here changes the alchemy outcome,
its odds or its frames.

===========================================================================
*/
package alchemychallenge

import (
	"encoding/json"
	"fmt"
	"strconv"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/servermission"
)

const (
	// Kind is the mission kind's name in the operator file: the spec's
	// ALCHEMY_SUCCESS objective.
	Kind = "alchemy-success"
	// contributionAmount is one distinct item.
	contributionAmount = 1
	// minTargetPlus is the lowest target a success can reach (+1).
	minTargetPlus = 1
)

/*
================
Params

The kind's params. The required number of distinct items is the
definition's target; name, description and validity are the engine's.
================
*/
type Params struct {
	TargetPlus int `json:"targetPlus"`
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

The target plus a success can reach: +1 up to the native reinforcement
ceiling.
================
*/
func (Mission) Validate(def servermission.MissionDef) error {
	params, err := decodeParams(def.Params)
	if err != nil {
		return fmt.Errorf("%s: %w", def.ID, err)
	}
	if params.TargetPlus < minTargetPlus || params.TargetPlus > alchemy.NativeReinforceCeiling {
		return fmt.Errorf("%s: params.targetPlus must be %d..%d", def.ID, minTargetPlus, alchemy.NativeReinforceCeiling)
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
		return params, fmt.Errorf("params.targetPlus is required")
	}
	if err := servermission.DecodeStrict(raw, &params); err != nil {
		return params, fmt.Errorf("params: %w", err)
	}
	return params, nil
}

/*
================
Eligible

Weapons, shields, armor and accessories of every degree; the Devil's
Spirit and everything else are out.
================
*/
func Eligible(flags uint16) bool {
	return alchemy.EquipmentCategory(flags) != "" && !nasrun.IsSpirit(flags)
}

//============================================================================

/*
================
Door

The store's calls a producer may make inside a door (store.Store).
================
*/
type Door interface {
	AllocateItemRecordInDoor() (uint64, bool)
	AppendServerMissionContributionInDoor(division string, c domain.ServerMissionContribution) int64
}

/*
================
Objectives

The division engine's active objective (servermission.Engine).
================
*/
type Objectives interface {
	Objective() *servermission.Objective
}

/*
================
Observer

The reinforcement door's observer for one division.
================
*/
type Observer struct {
	Division   string
	Door       Door
	Objectives Objectives
}

/*
================
Observer.ReinforcedInDoor

Runs inside the reinforcement's door, after a success (action
alchemy_observer.go). Every success at or above the target plus offers
the item; the engine keeps the first one.
================
*/
func (o *Observer) ReinforcedInDoor(division string, _ uint8, item *inventory.Item, nowMs int64) {
	if division != o.Division || item == nil || !Eligible(item.TypeFlags) {
		return
	}
	if item.RecordID == 0 {
		id, ok := o.Door.AllocateItemRecordInDoor()
		if !ok {
			return
		}
		item.RecordID = id
	}
	objective := o.Objectives.Objective()
	if !objective.Accepts(Kind, nowMs) {
		return
	}
	params, err := decodeParams(objective.Params)
	if err != nil || int(item.Plus) < params.TargetPlus {
		return
	}
	o.Door.AppendServerMissionContributionInDoor(division, domain.ServerMissionContribution{
		Instance: objective.Instance, Kind: Kind, Key: Key(item.RecordID),
		Amount: contributionAmount, AtMs: nowMs,
	})
}

/*
================
Key

The deduplication key: the item's persistent identity. The engine scopes
it to the mission instance.
================
*/
func Key(recordID uint64) string {
	return "item:" + strconv.FormatUint(recordID, 10)
}
