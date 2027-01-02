/*
===========================================================================

cosfollow.go - returning a commanded pet to its existing follow owner

The client (6A271B) checks the command class (gold/cash pet), then emits tag 9.
The command cancels outstanding target work; normal follower advancement owns
the return path and its collision checks. It never moves the player.

===========================================================================
*/
package action

import (
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
calledBackCode

The refusal a pending pickup gets when its pet is called back. An automatic
pickup keeps its drop for later; a manual request is simply over.
================
*/
func calledBackCode(state *petSession) uint8 {
	if state.pickupCommand {
		return cosPickupPetPause
	}
	return wire.ErrCodeInvalidRequest
}

/*
================
handleCosFollowCommand
================
*/
func (rt *Runtime) handleCosFollowCommand(division string, c *enterworld.Character, gid uint32) OpResult {
	snapshot, ref := rt.commandCOSSnapshot(division, c, gid)
	if snapshot == nil || snapshot.CompanionByGID(gid).Mounted ||
		(ref.TidWord>>11 != 3 && ref.TidWord>>11 != 4) {
		return OpResult{}
	}
	rt.petMu.Lock()
	state := rt.petSessions[petOwnerKey{division: division, name: strings.ToLower(c.Name), gid: gid}]
	rt.petMu.Unlock()
	if state == nil || state.character != c || state.mover.AnyFollower() == nil || state.mover.AnyFollower().GID() != gid {
		return OpResult{}
	}
	// AI event 0x1A (the reference server's owner-follow order): leave BATTLE.
	rt.cancelPetCombat(petOwnerKey{division: division, name: strings.ToLower(c.Name), gid: gid}, state, rt.Now().UnixMilli())
	result := OpResult{}
	if state.pickup != nil {
		result = finishPendingCosPickup(state, failureResult(calledBackCode(state)))
	}
	for _, frame := range state.mover.AnyFollower().Stop(rt.Now().UnixMilli()) {
		result.Frames = append(result.Frames, wire.Frame{Opcode: frame.Opcode, Payload: frame.Payload})
	}
	return result
}
