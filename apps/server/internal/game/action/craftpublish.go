/*
===========================================================================

craftpublish.go - what a player's client learns about crafting at entry

Port-only, later-native (v1.696), behind SRO_CRAFTING (#4575): the shard's
recipes in the world-entry blob, and the character's own learned ones in the
later client's list packet after it.

===========================================================================
*/
package action

import (
	"cmp"
	"maps"
	"slices"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/wire"
)

const (
	// An alchemy element's type word (3/3/11/5), whose lowest bit only marks
	// an Item Mall good.
	craftElementFlags uint16 = 0x2dec
	craftMallFlag     uint16 = 1
)

/*
================
PublishedCraftRecipes

The loaded recipes in the order the later client's tables give them; nil with
the setting off.
================
*/
func (rt *Runtime) PublishedCraftRecipes() []enterworld.CraftRecipePublication {
	rules := rt.craftRules()
	if rules == nil {
		return nil
	}
	recipes := slices.SortedFunc(maps.Values(rules.Recipes), func(a, b alchemy.CraftRecipe) int {
		return cmp.Or(cmp.Compare(a.Order, b.Order), cmp.Compare(a.ID, b.ID))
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
		Order: recipe.Order, Level: recipe.Level, Seconds: recipe.Seconds, Lessons: map[string]uint64{}}
	for _, group := range recipe.Materials {
		published := enterworld.CraftGroupPublication{One: group.One}
		for _, item := range group.Items {
			published.Items = append(published.Items, rt.publishedCraftItem(item))
		}
		out.Materials = append(out.Materials, published)
	}
	for _, result := range recipe.Results {
		item := rt.publishedCraftItem(result.CraftAmount)
		item.Chance = result.Odds()
		out.Results = append(out.Results, item)
	}
	for npc, prices := range lessons {
		if price, taught := prices[recipe.ID]; taught {
			out.Lessons[npc] = price
		}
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
	if c == nil || rt.craftRules() == nil {
		return nil
	}
	return []wire.Frame{alchemy.CraftListFrame(c.Recipes())}
}
