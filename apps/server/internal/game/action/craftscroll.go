/*
===========================================================================

craftscroll.go - learning a recipe from its scroll

Port-only, later-native (v1.696, #4982), behind SRO_FORTRESS_SIEGE_ENGINES.
The later client's recipe scroll says "Right-click to learn the recipe": the
use spends the scroll and teaches the recipe, once and for good. Its answer
is the one an NPC's lesson gives, refusals included.

===========================================================================
*/
package action

import (
	"errors"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/wire"
)

// craftScrollTypeIDs is the recipe scrolls' item type.
var craftScrollTypeIDs = [4]int64{3, 3, 11, 11}

// craftScrollRefused ends the client's item use without a line of its own: the
// lesson's answer beside it says why. The client has no text for code 2 on an
// item use; 0x69 has none natively, but the port's client words it.
const craftScrollRefused uint8 = 2

/*
================
learnCraftScroll

Called inside the item use's door; false spends nothing.
================
*/
func (rt *Runtime) learnCraftScroll(c *enterworld.Character, ref *enterworld.ItemRef, row int, request wire.ItemUseRequest, result *OpResult) bool {
	rules := rt.craftRules()
	if rules == nil {
		return false
	}
	id, err := rules.ScrollLesson(ref.Codename, rewardLevel(c), c.Recipes())
	if refusal := alchemy.CraftRefusal(0); errors.As(err, &refusal) {
		*result = itemUseFailure(craftScrollRefused)
		result.Frames = append(result.Frames, alchemy.CraftRefusedFrame(alchemy.OpCraftLessonResult, refusal))
		return false
	}
	remaining := rt.consumeItemUseRow(c, row)
	c.LearnRecipe(id)
	*result = OpResult{Frames: []wire.Frame{
		{Opcode: wire.OpItemUseResponse, Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord)},
		alchemy.CraftLearnedFrame(rules.Recipes[id]),
	}}
	result.Frames = append(result.Frames, rt.updateQuestInventory(c)...)
	return true
}
