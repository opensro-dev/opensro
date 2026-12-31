/*
===========================================================================

alchemy_observer.go - a successful reinforcement, seen inside its door

Port-only, custom (SRO_SERVER_MISSIONS). The Server Mission Engine's
alchemy-success kind (servermission/alchemychallenge) needs to see each
successful reinforcement in the same transaction as the item it changed:
it gives the item its persistent identity (InventoryRow.RecordID, F10)
and queues the mission contribution in the store's outbox, both riding
the reinforcement's own commit. A post-commit observer could lose the
contribution between the two commits.

The observer runs inside the character door (the store lock is held):
it may use only the store's in-door calls. It sees successes only;
failures, stones and every other alchemy path never call it. With the
switch off ReinforceObserver is nil and nothing here runs.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
)

/*
================
ReinforceObserver

ReinforcedInDoor gets the reinforced item as it leaves the door, the
plus it had before, and the door's clock. The item may be given a
RecordID; nothing else of it may change.
================
*/
type ReinforceObserver interface {
	ReinforcedInDoor(division string, from uint8, item *inventory.Item, nowMs int64)
}

/*
================
Runtime.observeReinforce
================
*/
func (rt *Runtime) observeReinforce(division string, result alchemy.Outcome) {
	if rt.ReinforceObserver == nil || !result.Success {
		return
	}
	for i := range result.Items {
		if result.Items[i].Slot != result.Target {
			continue
		}
		rt.ReinforceObserver.ReinforcedInDoor(division, result.From, &result.Items[i], rt.Now().UnixMilli())
		return
	}
}
