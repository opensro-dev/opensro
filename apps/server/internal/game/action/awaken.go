/*
===========================================================================

awaken.go - Awaken Stone upgrades against a character's bag (#4574)

Port-only, later-native (v1.696), behind SRO_AWAKEN_STONES; the rules are
alchemy/awaken.go's. An upgrade takes as long as a strengthening, on the same
clock and in the same job slot (alchemybatch.go): a character does one alchemy
at a time, and what ends a compound (a cancel, a death, a teleport, a logout)
ends an upgrade with nothing used.

===========================================================================
*/
package action

import (
	"errors"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

// awakenDoor names the commit in the character door's log.
const awakenDoor = "awaken-stone"

/*
================
registerAwakening
================
*/
func (rt *Runtime) registerAwakening(hub *transport.Hub) {
	hub.Handle(alchemy.OpAwaken, func(session *transport.Session, _ uint16, payload []byte) {
		character, division, bound := enterworld.SessionCharacter(rt.deps, session)
		if bound {
			sendFrames(session, rt.HandleAwakening(division, character, payload))
		}
	})
}

/*
================
AwakenStonesOn

Whether the world-entry blob offers the client's Upgrade page.
================
*/
func (rt *Runtime) AwakenStonesOn() bool { return rt.Alchemy != nil && rt.Alchemy.Awaken != nil }

/*
================
HandleAwakening

With the setting off nothing answers, as natively.
================
*/
func (rt *Runtime) HandleAwakening(division string, character *enterworld.Character, payload []byte) []wire.Frame {
	if character == nil || !rt.AwakenStonesOn() {
		return nil
	}
	request, err := alchemy.DecodeAwaken(payload)
	if err != nil {
		log.Debugf("awaken: %v", err)
		return nil
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	key := compoundKey{division, character.Name}
	job, busy := rt.compoundJob(key)
	if request.Stop {
		return rt.stopAwakening(key, job)
	}
	if busy {
		return nil
	}
	return rt.startAwakening(key, character, request)
}

/*
================
stopAwakening

Another alchemy in the slot is not this page's to stop.
================
*/
func (rt *Runtime) stopAwakening(key compoundKey, job compoundJob) []wire.Frame {
	if job.awaken == nil {
		return nil
	}
	rt.clearCompoundJob(key)
	return []wire.Frame{alchemy.AwakenStoppedFrame()}
}

/*
================
startAwakening

A start that would fail is refused now rather than after the wait.
================
*/
func (rt *Runtime) startAwakening(key compoundKey, character *enterworld.Character, request alchemy.AwakenRequest) []wire.Frame {
	snapshot := character.Snapshot()
	if snapshot.DeletePending || !enterworld.CharacterAlive(snapshot) || rt.bagHeldByTrade(key.division, key.name) {
		return awakenFailure(alchemy.AwakenErrCondition)
	}
	items := invItemsFromBag(snapshot)
	if _, _, err := rt.Alchemy.CheckAwaken(items, request.Target, request.Stone); err != nil {
		return awakenFailure(err)
	}
	slots := alchemy.ProcessRequest{Slots: []uint8{request.Target, request.Stone}}
	rt.storeCompoundJob(key, compoundJob{
		character: character,
		awaken:    &request,
		expected:  compoundExpected(items, []alchemy.ProcessRequest{slots}),
		lastMs:    rt.Now().UnixMilli(),
	})
	return nil
}

/*
================
advanceAwakening

One tick of a waiting upgrade. Caller holds the division lock.
================
*/
func (rt *Runtime) advanceAwakening(key compoundKey, job compoundJob, nowMs int64) []wire.Frame {
	job, due := compoundClock(job, nowMs)
	if !due {
		rt.storeCompoundJob(key, job)
		return nil
	}
	rt.clearCompoundJob(key)
	if rt.bagHeldByTrade(key.division, key.name) {
		return awakenFailure(alchemy.AwakenErrCondition)
	}
	return rt.commitAwakening(job.character, job, rt.tickDoors())
}

/*
================
commitAwakening

One durable change of the bag. An item or stone other than the ones the
upgrade started with stops it.
================
*/
func (rt *Runtime) commitAwakening(character *enterworld.Character, job compoundJob, doors characterDoors) []wire.Frame {
	var frames []wire.Frame
	var err error
	request := *job.awaken
	committed := doors.update(character, awakenDoor, func() bool {
		before := invItemsFromBag(character)
		if character.DeletePending || !enterworld.CharacterAlive(character) ||
			!compoundInputsUnchanged(before, []uint8{request.Target, request.Stone}, job.expected) {
			err = alchemy.AwakenErrCondition
			return false
		}
		var out alchemy.AwakenOutcome
		if out, err = rt.Alchemy.AwakenItem(before, request.Target, request.Stone, rt.AlchemyRoll); err != nil {
			return false
		}
		rt.makeWhole(out)
		// The client may never have been told of the new item.
		frames = append(rt.itemReferenceFrames(changedItems(out.Items, before)), alchemy.AwakenFrame(out))
		character.MissionInventory = alchemyRows(character.MissionInventory, before, out.Items)
		if rt.UpdateQuestInventory != nil {
			quest, _ := rt.UpdateQuestInventory(character)
			frames = append(frames, quest...)
		}
		return true
	})
	if !committed {
		return awakenFailure(err)
	}
	return frames
}

/*
================
makeWhole

A new item starts with all its durability.
================
*/
func (rt *Runtime) makeWhole(out alchemy.AwakenOutcome) {
	for i := range out.Items {
		if item := &out.Items[i]; out.Success && item.Slot == out.Target {
			row := rowsFromInvItems([]inventory.Item{*item})[0]
			item.Durability = rt.equipmentMaxDurability(&row)
		}
	}
}

/*
================
awakenFailure

An error that is no rule's refusal is logged; the client has one text for all.
================
*/
func awakenFailure(err error) []wire.Frame {
	refusal := alchemy.AwakenErrCondition
	if err != nil && !errors.As(err, &refusal) {
		log.Warnf("awaken: %v", err)
	}
	return []wire.Frame{alchemy.AwakenRefusedFrame(refusal)}
}
