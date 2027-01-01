/*
===========================================================================

craftpublish.go - what a player's client learns about crafting at entry

Port-only, later-native (v1.696), behind SRO_CRAFTING and SRO_JOB_EQUIPMENT
(#4575): the shard's recipes in the world-entry blob, and the ones the
character knows in the later client's list packet after it.

===========================================================================
*/
package action

import (
	"cmp"
	"maps"
	"slices"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/wire"
)

const (
	// An alchemy element's type word (3/3/11/5), whose lowest bit only marks
	// an Item Mall good.
	craftElementFlags uint16 = 0x2dec
	craftMallFlag     uint16 = 1

	// The most items a group lists one by one. A piece of any job gear counts
	// up to 540, which the client only needs to recognise.
	craftListedItems = 64
	// A dismantling recipe's group, and the later client's words for one.
	craftGearGroup   = "MGROUP_MK_"
	craftGearCaption = "UIIT_STT_MK_MATERIAL_"
)

/*
================
PublishedCraftRecipes

The loaded recipes page by page, in the order the later client's tables give
them; nil with the settings off.
================
*/
func (rt *Runtime) PublishedCraftRecipes() []enterworld.CraftRecipePublication {
	rules := rt.craftRules()
	if rules == nil {
		return nil
	}
	recipes := slices.SortedFunc(maps.Values(rules.Recipes), func(a, b alchemy.CraftRecipe) int {
		return cmp.Or(cmp.Compare(a.Tab, b.Tab), cmp.Compare(a.Order, b.Order), cmp.Compare(a.ID, b.ID))
	})
	out := make([]enterworld.CraftRecipePublication, 0, len(recipes))
	for _, recipe := range recipes {
		out = append(out, rt.publishedCraftRecipe(recipe, rules.Lessons))
	}
	return out
}

/*
================
publishedCraftRecipe
================
*/
func (rt *Runtime) publishedCraftRecipe(recipe alchemy.CraftRecipe, lessons map[string]map[uint32]uint64) enterworld.CraftRecipePublication {
	out := enterworld.CraftRecipePublication{ID: recipe.ID, Code: recipe.Code, Name: recipe.Name,
		Tab: recipe.Tab, Order: recipe.Order, Level: recipe.Level, Seconds: recipe.Seconds, Wait: recipe.Wait, Lessons: map[string]uint64{}}
	for _, group := range recipe.Materials {
		out.Materials = append(out.Materials, rt.publishedCraftGroup(group))
	}
	out.Results = rt.publishedCraftResults(recipe)
	for npc, prices := range lessons {
		if price, taught := prices[recipe.ID]; taught {
			out.Lessons[npc] = price
		}
	}
	return out
}

/*
================
publishedCraftGroup
================
*/
func (rt *Runtime) publishedCraftGroup(group alchemy.CraftGroup) enterworld.CraftGroupPublication {
	out := enterworld.CraftGroupPublication{One: group.One}
	if group.One && len(group.Items) > craftListedItems {
		out.Caption = craftGearCaption + strings.TrimPrefix(group.Code, craftGearGroup)
		for _, item := range group.Items {
			out.AnyOf = append(out.AnyOf, item.RefObjID)
		}
		return out
	}
	for _, item := range group.Items {
		out.Items = append(out.Items, rt.publishedCraftItem(item))
	}
	return out
}

/*
================
publishedCraftResults

A recipe that makes one of several shows the later client's own stand-in for
them, by the first one's id.
================
*/
func (rt *Runtime) publishedCraftResults(recipe alchemy.CraftRecipe) []enterworld.CraftItemPublication {
	if recipe.OneResult {
		first := recipe.Results[0]
		return []enterworld.CraftItemPublication{{RefObjID: first.RefObjID, Name: recipe.Makes, Icon: recipe.Icon, Amount: first.Amount}}
	}
	out := make([]enterworld.CraftItemPublication, 0, len(recipe.Results))
	for _, result := range recipe.Results {
		item := rt.publishedCraftItem(result.CraftAmount)
		item.Chance = result.Odds()
		out = append(out, item)
	}
	return out
}

/*
================
publishedCraftItem
================
*/
func (rt *Runtime) publishedCraftItem(item alchemy.CraftAmount) enterworld.CraftItemPublication {
	out := enterworld.CraftItemPublication{RefObjID: item.RefObjID, Amount: item.Amount}
	if ref, known := rt.deps.ItemReferences().ItemRefByID(item.RefObjID); known && ref != nil {
		out.Name, out.Icon = ref.Name, ref.Icon
	}
	if ref := rt.Alchemy.Items[item.Codename]; ref.Flags&^craftMallFlag == craftElementFlags {
		out.Degree = ref.Degree()
	}
	return out
}

/*
================
craftEntryFrames
================
*/
func (rt *Runtime) craftEntryFrames(c *enterworld.Character) []wire.Frame {
	rules := rt.craftRules()
	if c == nil || rules == nil {
		return nil
	}
	return []wire.Frame{rt.craftListFrame(c, rt.Now().UnixMilli())}
}

/*
================
craftListFrame
================
*/
func (rt *Runtime) craftListFrame(c *enterworld.Character, nowMs int64) wire.Frame {
	known := rt.craftRules().Known(c.Recipes())
	waits := make(map[uint32]uint32)
	for _, id := range known {
		if left := c.CraftWaitLeft(id, nowMs); left != 0 {
			waits[id] = left
		}
	}
	return alchemy.CraftListFrame(known, waits)
}
