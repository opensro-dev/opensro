/*
===========================================================================

alchemy_audit.go - each committed alchemy attempt, noted inside its door

Port-only, not native. applyAlchemy is the only path that rolls a
reinforcement or a stone, so one call there leaves no attempt out. The
note runs inside the inventory door (the store lock is held) and rides
its commit (store/alchemy_audit.go). A refused request rolls nothing it
keeps and is not an attempt.

===========================================================================
*/
package action

import (
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
)

// alchemyMaterialJoin separates the materials of one attempt: the elixir
// and its lucky powder, or the stone and its catalyst.
const alchemyMaterialJoin = "+"

/*
================
Runtime.noteAlchemy

target is the item before the attempt; before is the bag it stood in.
================
*/
func (rt *Runtime) noteAlchemy(c *domain.Character, op uint16, target inventory.Item, before []inventory.Item, slots []uint8, result alchemy.Outcome) {
	if rt.NoteAlchemyInDoor == nil {
		return
	}
	attempt := domain.AlchemyAttempt{
		Kind:       alchemyKind(op),
		Item:       target.Codename,
		RecordID:   target.RecordID,
		Material:   alchemyMaterials(before, slots, target.Slot, result.CubeConsume),
		PlusFrom:   target.Plus,
		Chance:     result.Chance,
		EventBonus: result.EventBonus,
		Result:     alchemyResult(result),
	}
	for _, item := range result.Items {
		if item.Slot == result.Target {
			attempt.PlusTo, attempt.RecordID = item.Plus, item.RecordID
		}
	}
	rt.NoteAlchemyInDoor(c, attempt)
}

/*
================
alchemyKind
================
*/
func alchemyKind(op uint16) string {
	if op == alchemy.OpReinforceResult {
		return domain.AlchemyReinforce
	}
	return domain.AlchemyStone
}

/*
================
alchemyResult
================
*/
func alchemyResult(result alchemy.Outcome) string {
	switch {
	case result.Success:
		return domain.AlchemySuccess
	case result.Destroyed:
		return domain.AlchemyDestroyed
	case result.ImmortalSaved:
		return domain.AlchemyImmortalSaved
	case result.ProofSaved:
		return domain.AlchemyProofSaved
	}
	return domain.AlchemyFail
}

/*
================
alchemyMaterials

The codenames in the request's slots beside the target, in its order. A
Magic Cube stays in the bag, so its slot names the elixir it gave.
================
*/
func alchemyMaterials(before []inventory.Item, slots []uint8, target uint8, cube *alchemy.CubeConsumption) string {
	names := make([]string, 0, len(slots))
	for _, slot := range slots {
		if slot == target {
			continue
		}
		if cube != nil && slot == cube.Slot {
			names = append(names, cube.Codename)
			continue
		}
		names = append(names, codenameInSlot(before, slot))
	}
	return strings.Join(names, alchemyMaterialJoin)
}

/*
================
codenameInSlot
================
*/
func codenameInSlot(items []inventory.Item, slot uint8) string {
	for _, item := range items {
		if item.Slot == slot {
			return item.Codename
		}
	}
	return ""
}
