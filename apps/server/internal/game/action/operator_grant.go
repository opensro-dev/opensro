/*
===========================================================================

operator_grant.go - live operator item grants through the inventory authority

The private operator endpoint owns authentication and replay protection.
This owner resolves authored items, plans the whole batch, commits once, and
publishes ordinary inventory receipts without retiring the player's session.

===========================================================================
*/
package action

import (
	"fmt"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const maxOperatorItemGrants = 32

/*
================
OperatorGrantItems

Use the reward planner so stack merging, capacity and reference publication
have one implementation. No partial grant survives a refused batch.
================
*/
func (rt *Runtime) OperatorGrantItems(division, name string, grants []inventory.ItemAmount) error {
	return rt.grantItemsFrom(division, name, grants, "operator")
}

/*
================
grantItemsFrom

OperatorGrantItems with the origin the item history records.
================
*/
func (rt *Runtime) grantItemsFrom(division, name string, grants []inventory.ItemAmount, source string) error {
	unlock := rt.lockDivision(division)
	defer unlock()
	c := rt.findCharacter(division, name)
	if c == nil {
		return fmt.Errorf("character not found")
	}
	return rt.grantItemsLocked(division, c, grants, source, nil)
}

/*
================
grantItemsLocked

grantItemsFrom for a caller that holds the division lock and the character.
settle, when set, runs inside the commit that grants the items.
================
*/
func (rt *Runtime) grantItemsLocked(division string, c *enterworld.Character, grants []inventory.ItemAmount, source string, settle func()) error {
	if len(grants) == 0 || len(grants) > maxOperatorItemGrants {
		return fmt.Errorf("invalid item grant batch")
	}
	if rt.Stalls.Keeping(division, c.Name) || rt.Exchanges.Trading(division, c.Name) {
		return errGrantInventoryBusy
	}
	var frames []wire.Frame
	var planErr error
	if !rt.deps.Update(c, "operator-grant-items", func() bool {
		rows, receipts, err := rt.PlanQuestInventory(c, nil, grants)
		if err != nil {
			planErr = err
			return false
		}
		rt.issueGachaCards(c, c.MissionInventory, rows, source)
		c.MissionInventory = rows
		if settle != nil {
			settle()
		}
		frames = receipts
		return true
	}) {
		if planErr != nil {
			return planErr
		}
		return fmt.Errorf("item grant refused")
	}
	if rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, c.Name, frames)
	}
	return nil
}
