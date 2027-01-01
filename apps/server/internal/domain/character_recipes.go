/*
===========================================================================

character_recipes.go - the crafting recipes a character has learned, and
how long some of them wait before they can be crafted again

Port-only, later-native (v1.696, #4575, schema 107). The later client keeps
what a player has learned on the server and gets it as a list; how that
server stored it is not known. An NPC or a recipe scroll teaches a recipe
once, for good. The same list tells the client each recipe's wait.

===========================================================================
*/
package domain

import (
	"maps"
	"slices"
)

const msPerSecond = 1000

// LearnedRecipes are recipe ids in the order they were learned. A change
// replaces the list and never edits it in place: a staged copy may still read
// the old one.
type LearnedRecipes []uint32

// CraftWaits maps a recipe to the end of its wait in Unix milliseconds. It is
// replaced, never edited, for the same reason.
type CraftWaits map[uint32]int64

/*
================
Character.Recipes
================
*/
func (c *Character) Recipes() []uint32 {
	if c.LearnedRecipes == nil {
		return nil
	}
	return *c.LearnedRecipes
}

/*
================
Character.LearnRecipe
================
*/
func (c *Character) LearnRecipe(id uint32) {
	known := c.Recipes()
	if slices.Contains(known, id) {
		return
	}
	next := append(LearnedRecipes(slices.Clone(known)), id)
	c.LearnedRecipes = &next
}

/*
================
cloneLearnedRecipes
================
*/
func cloneLearnedRecipes(source *LearnedRecipes) *LearnedRecipes {
	if source == nil {
		return nil
	}
	recipes := slices.Clone(*source)
	return &recipes
}

/*
================
Character.CraftWaitLeft

The seconds before the recipe can be crafted again, rounded up.
================
*/
func (c *Character) CraftWaitLeft(id uint32, nowMs int64) uint32 {
	if c.CraftWaits == nil {
		return 0
	}
	left := (*c.CraftWaits)[id] - nowMs
	if left <= 0 {
		return 0
	}
	return uint32((left + msPerSecond - 1) / msPerSecond)
}

/*
================
Character.StartCraftWait

Waits that are over leave the record with the next one.
================
*/
func (c *Character) StartCraftWait(id uint32, seconds uint32, nowMs int64) {
	next := CraftWaits{}
	if c.CraftWaits != nil {
		maps.Copy(next, *c.CraftWaits)
	}
	maps.DeleteFunc(next, func(_ uint32, until int64) bool { return until <= nowMs })
	next[id] = nowMs + int64(seconds)*msPerSecond
	c.CraftWaits = &next
}

/*
================
cloneCraftWaits
================
*/
func cloneCraftWaits(source *CraftWaits) *CraftWaits {
	if source == nil {
		return nil
	}
	waits := maps.Clone(*source)
	return &waits
}
