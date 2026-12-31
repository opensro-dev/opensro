/*
===========================================================================

itemuse_finish.go - what settles after the item-use door closes

Some uses cannot finish inside the session door: the name change, the
crest delete, the warehouse growth, the guild recall, the reverse
party move and the siege manuals commit store or guild work that must never nest inside it,
so their door arms only admit and queue (itemuse.go). This file owns
the settlement that runs once the door has closed: the committed use's
own tail (the revival rebind, then the success visual) and one finish
call per queued use. Each finish spends its item only after its own
outside-door commit lands; a refusal there leaves the item in the bag.
The handler's own tail - the achievement note and the refusal log line -
is here too, as it is what runs once the use has returned.

===========================================================================
*/

package action

import (
	"encoding/binary"
	"math"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
noteItemUseResult

The tail both item use doors share: the achievement note and the refusal
log line.
================
*/
func (rt *Runtime) noteItemUseResult(
	divisionID string,
	character *enterworld.Character,
	payload []byte,
	result OpResult,
) OpResult {
	rt.noteItemUseAchievement(divisionID, character, result)
	// A refused use is otherwise silent on the server: name it, so an operator
	// can tell a use that never arrived from one the rules turned away.
	if character != nil && len(payload) >= 3 && (result.DiagnosticRefusal != "" || itemUseRefused(result)) {
		log.WithFields(log.Fields{"character": character.Name, "slot": payload[0], "typeFlags": binary.LittleEndian.Uint16(payload[1:3]),
			"code": itemUseFailureCode(result), "reason": result.DiagnosticRefusal}).Info("item-use: refused")
	}
	return result
}

/*
================
itemUseRefused

Whether the result is the [2][code] refusal of an item use.
================
*/
func itemUseRefused(result OpResult) bool {
	for _, frame := range result.Frames {
		if frame.Opcode == wire.OpItemUseResponse && len(frame.Payload) == 2 && frame.Payload[0] == wire.ResultError {
			return true
		}
	}
	return false
}

/*
================
itemUseFinishes

What one item use leaves for after its door closes. The door arms
fill the queued fields when they admit a use they cannot finish
themselves; the rest describes the committed use's own tail.
================
*/
type itemUseFinishes struct {
	// Whether the door's update committed.
	committed bool
	// A use that revives the player publishes after its commit
	// (revivalFrames rebinds the resident region, which reads the
	// committed character).
	after func()
	// The item the door resolved, spent by each finish and named
	// by the committed use's visual.
	used *enterworld.ItemRef
	// The object the 0x3449 sparkle plays on: the user, unless the
	// item names a pet (petItemVisualTarget).
	visualGID uint32
	// A name-change scroll the closure admitted: the rename queues
	// after this door closes, then the scroll is spent
	// (namechange.go).
	queuedName  string
	queuedNowMs int64
	// A crest delete the closure admitted: the crest clears after
	// this door closes, then the item is spent (crestdelete.go).
	crestDelete string
	// A warehouse addition the closure admitted: the room grows
	// after this door closes, then the item is spent (expansion.go).
	warehouseUse *pendingWarehouseUse
	// A guild recall the closure admitted: the gates judge, the
	// scroll is spent and the guild is asked after this door closes
	// (guildrecall.go).
	recallUse *guildRecallUse
	// A reverse party move the closure admitted: the member's
	// standing point is judged and the cast started after this door
	// closes (reverseuser.go).
	reverseParty *reversePartyMove
	// A siege manual the closure admitted: the fortress and guild
	// checks judge, the manual is spent and the structure raised after
	// this door closes (siege_manual.go).
	siegeManual *siegeManualUse
	// A fortress tablet the closure admitted: the war, guild and spot
	// checks judge, the tablet is spent and its monster raised after
	// this door closes (siege_tablet.go).
	siegeTablet *siegeTabletUse
	// A shock bomb the closure admitted: judged, cast and spent after
	// this door closes (shock_bomb.go).
	shockBomb *shockBombUse
}

/*
================
settleItemUseFinishes

Run one use's settlement: the committed tail first (the revival
rebind, then the success visual), then each queued finish. The
finishes run whether or not the door committed - a queued use's door
arm returned false, so its commit belongs out here.
================
*/
func (rt *Runtime) settleItemUseFinishes(divisionID string, character *enterworld.Character, request wire.ItemUseRequest, finishes itemUseFinishes, result *OpResult) {
	if finishes.committed && finishes.after != nil {
		finishes.after()
	}
	if finishes.committed && finishes.used != nil {
		rt.publishItemUseVisual(character, finishes.used, finishes.visualGID, result)
	}
	if finishes.queuedName != "" {
		rt.finishNameChangeUse(divisionID, character, request, finishes.used, finishes.queuedName, finishes.queuedNowMs, result)
	}
	if finishes.crestDelete != "" {
		rt.finishCrestDeleteUse(divisionID, character, request, finishes.used, finishes.crestDelete, result)
	}
	if finishes.warehouseUse != nil {
		rt.finishWarehouseAddition(divisionID, character, finishes.warehouseUse, result)
	}
	if finishes.recallUse != nil {
		rt.finishGuildRecallUse(divisionID, character, request, finishes.used, finishes.recallUse, result)
	}
	if finishes.reverseParty != nil {
		rt.finishReversePartyMove(divisionID, character, request, finishes.used, finishes.reverseParty, result)
	}
	if finishes.siegeManual != nil {
		rt.finishSiegeManualUse(divisionID, character, request, finishes.used, finishes.siegeManual, result)
	}
	if finishes.siegeTablet != nil {
		rt.finishSiegeTabletUse(divisionID, character, request, finishes.used, finishes.siegeTablet, result)
	}
	if finishes.shockBomb != nil {
		rt.finishShockBombUse(divisionID, character, request, finishes.used, finishes.shockBomb, result)
	}
}

/*
================
publishItemUseVisual

The native item use (v1.188) ends every successful use the same
way: the 0xB04C success, then 0x305C {gid, item reference} to the nearby
sessions, v1.150's 0x3449 (the client's external item effect, 74F540).
The gid is the user's, unless the item's handler named another object
(petItemVisualTarget); target 0 is the user:
the potion sparkle, the scroll glow, the firework. The native client holds
every item record; the browser holds only the references it was sent, so
both audiences, the user and the observers, get the item's reference right
before the visual names it (peer_references.go). The user's copy matters
when the used row was the last of its kind the browser knew of. The row is
keyed, so a session whose scene already has it is not sent it again: a
party drinking potions used to re-send the same 2 KB row with every sip.
================
*/
func (rt *Runtime) publishItemUseVisual(character *enterworld.Character, ref *enterworld.ItemRef, target uint32, result *OpResult) {
	at := -1
	for index, frame := range result.Frames {
		if frame.Opcode == wire.OpItemUseResponse && len(frame.Payload) > 0 && frame.Payload[0] == wire.ResultSuccess {
			at = index
			break
		}
	}
	if at < 0 {
		return
	}
	reference := rt.itemReferenceFrames([]inventory.Item{{RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags()}})
	if target == 0 {
		target = enterworld.ObjectIDForCharacter(character)
	}
	visual := wire.Frame{Opcode: wire.OpItemUseVisual,
		Payload: wire.NewWriter(8).U32(target).U32(ref.RefObjID).Payload()}
	burst := append(append([]wire.Frame{}, reference...), visual)
	result.Frames = append(result.Frames[:at+1], append(burst, result.Frames[at+1:]...)...)
	result.Broadcast = append(result.Broadcast, burst...)
}

/*
================
spendQueuedItemUse

Spend one unit of a queued use's row once its outside-door judgement
holds, start the item's COOLTIME group, and answer the 0xB5BD success.
False when the row left the slot in between, which leaves the result
alone for the caller to refuse.
================
*/
func (rt *Runtime) spendQueuedItemUse(character *enterworld.Character, request wire.ItemUseRequest, ref *enterworld.ItemRef, reason string, nowMs int64, result *OpResult) bool {
	return rt.deps.Update(character, reason, func() bool {
		rowIndex := -1
		for index := range character.MissionInventory {
			if character.MissionInventory[index].Slot == int64(request.Slot) &&
				character.MissionInventory[index].Codename == ref.Codename {
				rowIndex = index
				break
			}
		}
		if rowIndex < 0 {
			return false
		}
		remaining := rt.consumeItemUseRow(character, rowIndex)
		// The v1.188 use handler arms the group only once a use succeeded.
		startItemReuse(character, ref, nowMs)
		*result = OpResult{Frames: []wire.Frame{
			{Opcode: wire.OpItemUseResponse,
				Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)},
		}}
		result.Frames = append(result.Frames, rt.updateQuestInventory(character)...)
		return true
	})
}

/*
================
nativeItemCooltime

The item's COOLTIME group and length wherever its row declares it: the
v1.188 server's item reader scans every parameter for the declaration,
as the client does (enterworld/itemrefs.go), and its use handler gates
only a non-zero length. False when the row declares none.
================
*/
func nativeItemCooltime(ref *enterworld.ItemRef) (uint32, int64, bool) {
	duration := ref.NativeFields.Get("useCooldownDuration528")
	if duration <= 0 || math.IsNaN(duration) || math.Trunc(duration) != duration || duration > math.MaxInt32 {
		return 0, 0, false
	}
	return uint32(ref.NativeFields.Get("useCooldownGroup524")), int64(duration), true
}

/*
================
itemReuseDelayed

Whether the COOLTIME the item's row declares still runs. Asked before the use
is judged, so a refused use spends nothing.
================
*/
func itemReuseDelayed(c *enterworld.Character, ref *enterworld.ItemRef, nowMs int64) bool {
	group, _, declared := nativeItemCooltime(ref)
	return declared && itemCooldownUntil(c, ref, group) > nowMs
}

/*
================
startItemReuse

Starts the COOLTIME the item's row declares. Called only once the use has
succeeded; nothing for a row without one.
================
*/
func startItemReuse(c *enterworld.Character, ref *enterworld.ItemRef, nowMs int64) {
	if group, cooltimeMs, declared := nativeItemCooltime(ref); declared {
		armItemCooldown(c, ref, group, nowMs+cooltimeMs)
	}
}

/*
================
itemCooldownUntil

When the item's COOLTIME ends for the character. A non-zero group word
times the group every item of it shares; group 0 times the item's own
reference, so each group-0 item type runs its own clock: the v1.188
server's cooldown check reads a second map keyed by the item's ref id
when the group word is 0.
================
*/
func itemCooldownUntil(c *enterworld.Character, ref *enterworld.ItemRef, group uint32) int64 {
	if group == 0 {
		return c.ItemRefCooldowns[ref.RefObjID]
	}
	return c.ItemGroupCooldowns[group]
}

/*
================
armItemCooldown

Start the item's COOLTIME until untilMs, in the same key space
itemCooldownUntil reads.
================
*/
func armItemCooldown(c *enterworld.Character, ref *enterworld.ItemRef, group uint32, untilMs int64) {
	if group == 0 {
		if c.ItemRefCooldowns == nil {
			c.ItemRefCooldowns = map[uint32]int64{}
		}
		c.ItemRefCooldowns[ref.RefObjID] = untilMs
		return
	}
	if c.ItemGroupCooldowns == nil {
		c.ItemGroupCooldowns = map[uint32]int64{}
	}
	c.ItemGroupCooldowns[group] = untilMs
}
