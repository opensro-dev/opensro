/*
===========================================================================

learned_recipes_upgrade_test.go - the schema 107 step (learned crafting
recipes)

===========================================================================
*/
package store

import (
	"errors"
	"slices"
	"testing"

	"opensro.online/server/internal/testsupport/tier"
)

// preLearnedRecipesVersion is the schema before the learned recipes (106).
const preLearnedRecipesVersion = 106

/*
================
TestLearnedRecipesUpgradeRewritesNothing

A schema 106 authority upgrades to 107 with its records untouched, and a
recipe learned afterwards survives a restart.
================
*/
func TestLearnedRecipesUpgradeRewritesNothing(t *testing.T) {
	tier.Long(t, "a schema-106 authority upgrades to 107 with its records untouched")
	const recordQuery = "SELECT record FROM characters WHERE division = ? AND id = ?"
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	c := seededCharacter()
	if err := s.CreateCharacter(testDivision, "account", c); err != nil {
		t.Fatal(err)
	}
	var before, after string
	if err := s.syncDBLocked().QueryRow(recordQuery, testDivision, c.ID).Scan(&before); err != nil {
		t.Fatal(err)
	}
	s.Close()
	rewriteDatabaseMeta(t, dir, metaKeySchemaVersion, preLearnedRecipesVersion)
	if backup, err := UpgradeAuthority(dir, true); err != nil || backup == "" {
		t.Fatalf("upgrade %q: %v", backup, err)
	}
	reopened := openTest(t, dir, clock)
	if err := reopened.syncDBLocked().QueryRow(recordQuery, testDivision, c.ID).Scan(&after); err != nil {
		t.Fatal(err)
	}
	loaded := reopened.Characters().CharactersForDivision(testDivision)[0]
	if before != after || loaded.LearnedRecipes != nil {
		t.Fatalf("the upgrade changed the character: %+v", loaded.LearnedRecipes)
	}
	want := []uint32{20101, 20102}
	if !reopened.UpdateCharacter(loaded, "craft-lesson", func() bool {
		for _, id := range append(want, want[0]) {
			loaded.LearnRecipe(id)
		}
		return true
	}) {
		t.Fatal("the recipes were not written")
	}
	reopened.Close()
	if _, err := UpgradeAuthority(dir, true); !errors.Is(err, ErrAuthorityCurrent) {
		t.Fatalf("second upgrade = %v, want ErrAuthorityCurrent", err)
	}
	got := openTest(t, dir, clock).Characters().CharactersForDivision(testDivision)[0]
	if !slices.Equal(got.Recipes(), want) {
		t.Fatalf("the recipes after a restart = %v, want %v", got.Recipes(), want)
	}
}
