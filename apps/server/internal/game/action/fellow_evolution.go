/*
===========================================================================

fellow_evolution.go - evolution of a dismissed growth pet into a Fellow

Port-only, later-native (v1.696; SRO_FELLOW_EVOLUTION, #4797). The v1.696
potion supplies up to three summoner references. The port uses the
existing item-use door because the v1.150 client uses 0x7427 for stall
network leave. The original scroll and companion stay in the same slot.
The gold fee is the port's own (port-only, custom).

===========================================================================
*/

package action

import (
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// EnvFellowEvolution enables later-native growth-pet evolution; the
// honor shelf reads the same switch (companion.FellowEvolutionEnabled).
const EnvFellowEvolution = companion.EnvFellowEvolution

const (
	// fellowEvolutionGold: the archived database charges a supplied fee
	// and consumes a potion. Inferred port pricing (port-only, custom):
	// one stable revival's gold, since a new Fellow already costs
	// Activity Honor and the potion is a separate input.
	fellowEvolutionGold uint64 = 50_000
	// fellowEvolutionTailSize: the use's tail is the pet's bag slot and
	// the chosen destination.
	fellowEvolutionTailSize = 2
	// fellowEvolutionMarker is in every evolution potion's codename.
	fellowEvolutionMarker = "_PET2_SYS_EVOLUTION"
	// earlyFellowCodenamePrefix: the earlier Fellow kinds (COS_F_FAIRY)
	// ride the attack-pet lane and do not evolve.
	earlyFellowCodenamePrefix = "COS_F_"
	// petStateAlive is the summoned-pet state bit a living pet carries
	// (as cossummoning.go reads it).
	petStateAlive = 1
	// fellowSatietyMax is a full satiety gauge.
	fellowSatietyMax = 10_000
)

// fellowPotionTypeIDs: the import projects v1.696's group 16 onto the
// free v1.150 ETC subtype 3/3/15/30.
var fellowPotionTypeIDs = [4]int64{3, 3, 15, 30}

// growthScrollTypeFlags is a growth pet's summoning scroll (3/2/1/1).
var growthScrollTypeFlags = wire.PackTypeFlags(3, 2, 1, 1)

/*
================
FellowEvolutionFromEnv
================
*/
func FellowEvolutionFromEnv() bool {
	return companion.FellowEvolutionEnabled()
}

/*
================
isFellowEvolutionPotion

The import projects v1.696's group 16 onto a free v1.150 ETC subtype.
================
*/
func isFellowEvolutionPotion(ref *enterworld.ItemRef) bool {
	return ref != nil && ref.TypeIDs == fellowPotionTypeIDs &&
		strings.Contains(ref.Codename, fellowEvolutionMarker)
}

/*
================
fellowEvolutionTarget

The item reference, and its growth form at the old pet's exact level.
A client names a choice index only; both references come from the server.
================
*/
func fellowEvolutionTarget(items enterworld.ItemRefSource, potion *enterworld.ItemRef, choice uint8, level uint8) (*enterworld.ItemRef, *enterworld.CharacterRef) {
	characters, ok := items.(enterworld.CharacterRefSource)
	if !ok || !isFellowEvolutionPotion(potion) || choice >= 3 || level == 0 {
		return nil, nil
	}
	scroll, found := items.ItemRefByCodename(potion.ParamDescriptions[choice])
	if !found || scroll == nil || scroll.RefObjID == 0 || scroll.TypeIDs != [4]int64{3, 2, 1, 1} {
		return nil, nil
	}
	code := scroll.AssociatedCharacterCodename
	role := companion.FellowRoleOf(code)
	if role == 0 {
		return nil, nil
	}
	for expected := uint8(1); ; expected++ {
		form, found := characters.CharacterRefByCodename(code)
		if !found || form == nil || form.Codename != code || form.RefObjID == 0 || form.Level != expected ||
			form.TidWord>>11 != attackPetBand || companion.FellowRoleOf(code) != role || form.MaxHP == 0 {
			return nil, nil
		}
		if expected == level {
			return scroll, form
		}
		code = form.NextCodename
	}
}

/*
================
fellowEvolutionAtStable
================
*/
func (rt *Runtime) fellowEvolutionAtStable(division string, c *enterworld.Character) bool {
	gid, selected := rt.Selected.Get(division, c.Name)
	if !selected {
		return false
	}
	npc, live := rt.npcForCurrentViewer(division, c, gid)
	return live && npc.Services.Has(simulation.NpcServiceStable) && rt.npcWithinHitRange(division, c, npc)
}

/*
================
applyFellowEvolution

Runs under the existing item-use write door. The potion tail is the source
summoner slot and the destination index. Validate both rows and both
destination references before spending the potion or gold.
================
*/
func (rt *Runtime) applyFellowEvolution(c *enterworld.Character, potion *enterworld.ItemRef, potionIndex int, request wire.ItemUseRequest, tail []byte, result *OpResult) bool {
	*result = itemUseFailure(wire.ErrCodeCosRefused)
	if !rt.FellowEvolution || len(tail) != fellowEvolutionTailSize || tail[0] == request.Slot || !inventory.IsBagSlot(tail[0], inventory.BagEnd(c)) {
		return false
	}
	sourceIndex := uniqueBagRowIndex(c, tail[0])
	if sourceIndex < 0 {
		return false
	}
	source := c.MissionInventory[sourceIndex]
	pet := source.Summon
	if pet == nil || source.StackCount != 1 || source.TypeFlags != growthScrollTypeFlags || !evolvableGrowthPet(c, pet) {
		return false
	}
	sourceRef, sourceOK := rt.deps.ItemReferences().ItemRefByCodename(source.Codename)
	if !sourceOK || sourceRef == nil || sourceRef.RefObjID != source.RefObjID || sourceRef.TypeFlags() != source.TypeFlags {
		return false
	}
	base, valid := rt.cosReferenceVerdict(pet)
	if !valid || base.RefObjID != pet.RefObjID || base.TidWord>>11 != attackPetBand {
		return false
	}
	scroll, form := fellowEvolutionTarget(rt.deps.ItemReferences(), potion, tail[1], pet.Level)
	if scroll == nil {
		return false
	}
	if goldOf(c) < fellowEvolutionGold {
		*result = petTrainingReceipt("You need 50,000 gold to evolve a growth pet.")
		return false
	}
	evolved := domain.CloneCOS(pet)
	evolved.RefObjID, evolved.Codename, evolved.Experience = form.RefObjID, form.Codename, 0
	evolved.CurrentHP, evolved.CurrentMP = min(evolved.CurrentHP, form.MaxHP), min(evolved.CurrentMP, form.MaxMP)
	evolved.Satiety = min(evolved.Satiety, fellowSatietyMax)
	// The native evolution clears the skill slot. Points from level can be
	// assigned again in the existing growth-pet tree. Existing gear stays
	// on the item, since OpenSRO uses that same gear system for both kinds.
	evolved.Training = domain.PetTraining{BonusPoints: pet.Training.BonusPoints, Gear: pet.Training.Gear}
	rt.initializeFellowLoadout(evolved, scroll)
	source.RefObjID, source.Codename, source.TypeFlags, source.Summon = scroll.RefObjID, scroll.Codename, scroll.TypeFlags(), evolved
	body := wire.ItemBody{RefObjID: scroll.RefObjID, TypeFlags: scroll.TypeFlags(), Summon: evolved, Quantity: 1}
	if len(body.Encode()) == 0 {
		return false
	}
	c.MissionInventory = append([]domain.InventoryRow(nil), c.MissionInventory...)
	c.MissionInventory[sourceIndex] = source
	remaining := rt.consumeItemUseRow(c, potionIndex)
	setGold(c, goldOf(c)-fellowEvolutionGold)
	// The client may never have been told of the evolved scroll.
	*result = OpResult{Frames: append(rt.itemReferenceFrames([]inventory.Item{{RefObjID: scroll.RefObjID, Codename: scroll.Codename, TypeFlags: scroll.TypeFlags()}}), []wire.Frame{
		{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)},
		{Opcode: wire.OpItemMoveResponse, Payload: wire.EncodeGroundDropResult(tail[0])},
		{Opcode: wire.OpItemMoveResponse, Payload: wire.EncodePickupItemResult(tail[0], body)},
		{Opcode: wire.OpPointsUpdate, Payload: (wire.GoldRefresh{Balance: goldOf(c)}).Encode()},
	}...)}
	result.Frames = append(result.Frames, rt.updateQuestInventory(c)...)
	return true
}

/*
================
uniqueBagRowIndex

The MissionInventory index of the one row at slot, or -1 when none or
more than one claims it.
================
*/
func uniqueBagRowIndex(c *enterworld.Character, slot byte) int {
	index := -1
	for i, row := range c.MissionInventory {
		if row.Slot != int64(slot) {
			continue
		}
		if index >= 0 {
			return -1
		}
		index = i
	}
	return index
}

/*
================
evolvableGrowthPet

Whether pet may evolve: a living, dismissed, grown growth pet that is not
already a Fellow (of either family), at most the owner's level.
================
*/
func evolvableGrowthPet(c *enterworld.Character, pet *domain.CharacterCOS) bool {
	return !pet.Summoned && !pet.Mounted && pet.StateFlags&petStateAlive != 0 && pet.CurrentHP != 0 &&
		pet.BroodStage == 0 && !isFellowCodename(pet.Codename) &&
		!strings.HasPrefix(pet.Codename, earlyFellowCodenamePrefix) && int64(pet.Level) <= rewardLevel(c)
}
