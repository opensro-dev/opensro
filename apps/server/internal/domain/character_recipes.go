/*
===========================================================================

character_recipes.go - the crafting recipes a character has learned

Port-only, later-native (v1.696, #4575, schema 107). The later client keeps
what a player has learned on the server and gets it as a list; how that
server stored it is not known. An NPC teaches a recipe once, for good.

===========================================================================
*/
package domain

import "slices"

// LearnedRecipes are recipe ids in the order they were learned. A change
// replaces the list and never edits it in place: a staged copy may still read
// the old one.
type LearnedRecipes []uint32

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
