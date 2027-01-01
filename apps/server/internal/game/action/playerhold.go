/*
===========================================================================

playerhold.go - what a held player may still do with items and its feet

A player is held by a knockdown, by freeze, sleep or stun, by a root, or by
the stone curse. The reference server keeps three rules apart:

  - Its inbound filter lets a frozen, sleeping or stunned player send the
    object command but not one item command. The pickup's own item command
    runs through the same filter, so such a player takes nothing at all.
  - Its move command and its pursuit drop every walk of a held player. The
    object command stays and asks again, so the walk starts once the hold ends.
  - The stone curse has no row in that filter. A petrified player takes what
    lies within reach, and only its worn pieces are locked.

===========================================================================
*/
package action

import (
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

// heldWalkRetry is how often the native pursuit asks again for a refused walk.
const heldWalkRetry = 100 * time.Millisecond

/*
================
itemCommandsHeld

Whether the inbound filter drops this player's item commands.
================
*/
func (rt *Runtime) itemCommandsHeld(division, name string) bool {
	block := rt.playerAbnormal(division, name)
	return block != nil && block.Mask&(abnormal.Freeze.Bit()|abnormal.Sleep.Bit()|abnormal.Stun.Bit()) != 0
}

/*
================
petrifiedWornMove

Whether the stone curse locks this bag move: it takes a worn piece off or puts
one on.
================
*/
func (rt *Runtime) petrifiedWornMove(division, name string, request wire.ItemMoveRequest) bool {
	worn := inventory.IsEquipmentSlot(request.SourceSlot) || inventory.IsEquipmentSlot(request.DestSlot)
	return worn && rt.stoneCursed(division, name)
}

/*
================
walkHeldUntil

When a held player's walk may be asked for again, 0 for a player free to walk.
A knockdown ends at a known time. The other holds can be cured early, so they
are asked about again and again, as the native pursuit does.
================
*/
func (rt *Runtime) walkHeldUntil(division, name string, now int64) int64 {
	if untilMs := rt.playerDownUntil(division, name, now); untilMs != 0 {
		return untilMs
	}
	if rt.PlayerMovementBlocked(division, name) {
		return now + heldWalkRetry.Milliseconds()
	}
	return 0
}

/*
================
keepHeldApproach

Whether a held pickup that came due has to wait on: its player still cannot
walk. The client counts the command already, so nothing is sent.
================
*/
func (rt *Runtime) keepHeldApproach(pending grounditem.Pending, character *enterworld.Character, now time.Time) bool {
	if pending.MovementRevision&heldApproachBit == 0 {
		return false
	}
	untilMs := rt.walkHeldUntil(pending.DivisionID, character.Name, now.UnixMilli())
	if untilMs == 0 {
		return false
	}
	pending.ArrivesAt = time.UnixMilli(untilMs)
	rt.Pending.ArmGround(pending)
	return true
}
