/*
===========================================================================

crafting.go - learning recipes and crafting from the bag (#4575)

Port-only, later-native (v1.696), behind SRO_CRAFTING, SRO_JOB_EQUIPMENT and
SRO_FORTRESS_SIEGE_ENGINES; the rules are alchemy/craft.go's. An NPC teaches a
recipe for gold, once and for good, or a scroll does (craftscroll.go). A
batch makes its pieces one after another, each after the recipe's seconds and
in its own commit, in the job slot the other alchemy uses (alchemybatch.go):
a character does one alchemy at a time, and what ends a compound (a cancel, a
death, a teleport, a logout) ends a batch with its finished pieces kept.

A recipe with a wait makes one piece, and then none until the wait is over.
The wait is the character's and outlives the session.

===========================================================================
*/
package action

import (
	"errors"
	"slices"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/jobgear"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

const (
	// The commit labels of a lesson and of one piece.
	craftLessonDoor = "craft-lesson"
	craftPieceDoor  = "crafting"

	craftMsPerSecond = 1000
)

/*
================
craftJob

A running batch. left counts the pieces still to make, the current one
included; dueMs is when that one is finished.
================
*/
type craftJob struct {
	recipe alchemy.CraftRecipe
	stacks []alchemy.CraftStack
	left   uint8
	dueMs  int64
}

/*
================
registerCrafting
================
*/
func (rt *Runtime) registerCrafting(hub *transport.Hub) {
	handle := func(opcode uint16, answer func(string, *enterworld.Character, []byte) []wire.Frame) {
		hub.Handle(opcode, func(session *transport.Session, _ uint16, payload []byte) {
			character, division, bound := enterworld.SessionCharacter(rt.deps, session)
			if bound {
				sendFrames(session, answer(division, character, payload))
			}
		})
	}
	handle(alchemy.OpCraftLesson, rt.HandleCraftLesson)
	handle(alchemy.OpCraft, rt.HandleCraft)
}

/*
================
craftRules

Nil with the setting off: nothing answers then, as natively.
================
*/
func (rt *Runtime) craftRules() *alchemy.CraftRules {
	if rt.Alchemy == nil {
		return nil
	}
	return rt.Alchemy.Crafting
}

/*
================
HandleCraftLesson

The player pays the NPC they stand at for a recipe.
================
*/
func (rt *Runtime) HandleCraftLesson(division string, character *enterworld.Character, payload []byte) []wire.Frame {
	rules := rt.craftRules()
	if character == nil || rules == nil {
		return nil
	}
	request, err := alchemy.DecodeCraftLesson(payload)
	if err != nil {
		log.Debugf("crafting: %v", err)
		return nil
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	npc, live := rt.npcForCurrentViewer(division, character, request.NPC)
	if !live || !rt.npcWithinHitRange(division, character, npc) {
		return craftFailure(alchemy.OpCraftLessonResult, alchemy.CraftErrCondition)
	}
	return rt.commitCraftLesson(character, npc.Codename, request.Recipe)
}

/*
================
commitCraftLesson

The gold and the recipe change hands in one commit.
================
*/
func (rt *Runtime) commitCraftLesson(character *enterworld.Character, npc string, id uint32) []wire.Frame {
	var err error
	rules := rt.craftRules()
	committed := rt.handlerDoors().update(character, craftLessonDoor, func() bool {
		if character.DeletePending || !enterworld.CharacterAlive(character) {
			err = alchemy.CraftErrCondition
			return false
		}
		var price uint64
		if price, err = rules.Lesson(npc, id, rewardLevel(character), goldOf(character), character.Recipes()); err != nil {
			return false
		}
		setGold(character, goldOf(character)-price)
		character.LearnRecipe(id)
		return true
	})
	if !committed {
		return craftFailure(alchemy.OpCraftLessonResult, err)
	}
	return []wire.Frame{
		{Opcode: wire.OpPointsUpdate, Payload: wire.GoldRefresh{Balance: goldOf(character)}.Encode()},
		alchemy.CraftLearnedFrame(rules.Recipes[id]),
	}
}

/*
================
HandleCraft

Starts a batch or stops the running one.
================
*/
func (rt *Runtime) HandleCraft(division string, character *enterworld.Character, payload []byte) []wire.Frame {
	if character == nil || rt.craftRules() == nil {
		return nil
	}
	request, err := alchemy.DecodeCraft(payload)
	if err != nil {
		log.Debugf("crafting: %v", err)
		return nil
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	key := compoundKey{division, character.Name}
	job, busy := rt.compoundJob(key)
	if request.Stop {
		return rt.stopCraft(key, job)
	}
	if busy {
		return nil
	}
	return rt.startCraft(key, character, request)
}

/*
================
stopCraft

Another alchemy in the slot is not this window's to stop.
================
*/
func (rt *Runtime) stopCraft(key compoundKey, job compoundJob) []wire.Frame {
	if job.craft == nil {
		return nil
	}
	rt.clearCompoundJob(key)
	return []wire.Frame{alchemy.CraftStoppedFrame()}
}

/*
================
startCraft

A start that would fail is refused now rather than after the wait.
================
*/
func (rt *Runtime) startCraft(key compoundKey, character *enterworld.Character, request alchemy.CraftRequest) []wire.Frame {
	snapshot := character.Snapshot()
	rules := rt.craftRules()
	recipe, known := rules.Recipes[request.Recipe]
	if !known || !slices.Contains(rules.Known(snapshot.Recipes()), request.Recipe) {
		return craftFailure(alchemy.OpCraftResult, alchemy.CraftErrNoRecipe)
	}
	if snapshot.DeletePending || !enterworld.CharacterAlive(snapshot) || rt.bagHeldByTrade(key.division, key.name) {
		return craftFailure(alchemy.OpCraftResult, alchemy.CraftErrCondition)
	}
	stacks, err := recipe.PinMaterials(invItemsFromBag(snapshot), request.Slots)
	if err != nil {
		return craftFailure(alchemy.OpCraftResult, err)
	}
	now := rt.Now().UnixMilli()
	if snapshot.CraftWaitLeft(recipe.ID, now) != 0 {
		return craftFailure(alchemy.OpCraftResult, alchemy.CraftErrWait)
	}
	craft := craftJob{recipe: recipe, stacks: stacks, left: request.Count}
	if recipe.Wait != 0 {
		craft.left = 1
	}
	craft.dueMs = now + craft.pieceMs()
	rt.storeCompoundJob(key, compoundJob{character: character, craft: &craft})
	return nil
}

/*
================
advanceCraft

One tick of a running batch: at most one piece. Caller holds the division
lock. The next piece starts where the last one was due, so a late tick costs
the player no time.
================
*/
func (rt *Runtime) advanceCraft(key compoundKey, job compoundJob, nowMs int64) []wire.Frame {
	craft := *job.craft
	if nowMs < craft.dueMs {
		return nil
	}
	rt.clearCompoundJob(key)
	if rt.bagHeldByTrade(key.division, key.name) {
		return craftFailure(alchemy.OpCraftResult, alchemy.CraftErrCondition)
	}
	frames, made := rt.commitCraftPiece(job.character, craft, nowMs, rt.tickDoors())
	if craft.left--; made && craft.left > 0 {
		craft.dueMs += craft.pieceMs()
		job.craft = &craft
		rt.storeCompoundJob(key, job)
	}
	return frames
}

/*
================
craftJob.pieceMs
================
*/
func (c craftJob) pieceMs() int64 { return int64(c.recipe.Seconds) * craftMsPerSecond }

/*
================
commitCraftPiece

One durable change of the bag; false when the piece could not be made, which
ends the batch.
================
*/
func (rt *Runtime) commitCraftPiece(character *enterworld.Character, craft craftJob, nowMs int64, doors characterDoors) ([]wire.Frame, bool) {
	var frames []wire.Frame
	var err error
	committed := doors.update(character, craftPieceDoor, func() bool {
		if character.DeletePending || !enterworld.CharacterAlive(character) {
			err = alchemy.CraftErrCondition
			return false
		}
		before := invItemsFromBag(character)
		var out alchemy.CraftOutcome
		if out, err = rt.Alchemy.CraftPiece(before, craft.recipe, craft.stacks, inventory.BagEnd(character), rt.AlchemyRoll); err != nil {
			return false
		}
		if err = rt.rollCraftedGear(out); err != nil {
			return false
		}
		// The client may never have been told of a result.
		frames = append(rt.itemReferenceFrames(changedItems(out.Items, before)), alchemy.CraftPieceFrames(before, out)...)
		character.MissionInventory = alchemyRows(character.MissionInventory, before, out.Items)
		if craft.recipe.Wait != 0 {
			character.StartCraftWait(craft.recipe.ID, craft.recipe.Wait, nowMs)
			frames = append(frames, rt.craftListFrame(character, nowMs))
		}
		if rt.UpdateQuestInventory != nil {
			quest, _ := rt.UpdateQuestInventory(character)
			frames = append(frames, quest...)
		}
		return true
	})
	if !committed {
		return craftFailure(alchemy.OpCraftResult, err), false
	}
	return frames, true
}

/*
================
Runtime.rollCraftedGear

A new piece of job gear gets white stats as a dropped weapon or armour does.
INFERENCE: the later client shows a range for them; its server is not
available.
================
*/
func (rt *Runtime) rollCraftedGear(out alchemy.CraftOutcome) error {
	for i := range out.Items {
		item := &out.Items[i]
		if _, gear := jobgear.Of(item.TypeFlags); !gear || !slices.Contains(out.Made, item.Slot) {
			continue
		}
		ref, _ := rt.deps.ItemReferences().ItemRefByCodename(item.Codename)
		variance, _, ok := rt.rollDroppedEquipmentVariance(ref)
		if !ok {
			return errors.New("no white stats for " + item.Codename)
		}
		item.VarianceBits = variance
	}
	return nil
}

/*
================
craftFailure

An error that is no rule's refusal is logged and answered as an unmet
requirement.
================
*/
func craftFailure(op uint16, err error) []wire.Frame {
	refusal := alchemy.CraftErrCondition
	if err != nil && !errors.As(err, &refusal) {
		log.Warnf("crafting: 0x%04x: %v", op, err)
	}
	return []wire.Frame{alchemy.CraftRefusedFrame(op, refusal)}
}
