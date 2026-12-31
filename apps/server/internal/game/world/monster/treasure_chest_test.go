/*
===========================================================================

treasure_chest_test.go - the Treasure Rush chests' references

A chest reference wears its model row's model and body, at its own
size, takes one damage per hit, never acts, pays nothing native, and
leaves the model row (a native monster) untouched. A model the template
does not hold, or a taken id, refuses the whole set.

===========================================================================
*/
package monster

import (
	"math"
	"strings"
	"testing"
)

/*
================
treasureTestTemplate
================
*/
func treasureTestTemplate() Template {
	return TemplateFromParts(map[uint32]MonsterRef{
		1933: {RefObjID: 1933, Codename: "MOB_EVENT_PANDORA", Name: "Pandora's Box", TidWord: 0xc6, MaxHP: 54, Level: 9,
			ExpToGive: 24, WalkSpeed: 8, RunSpeed: 22, BodyRadius: 6, DefaultSkillIDs: [10]uint32{1}},
	}, nil)
}

/*
================
TestTreasureChestReferences
================
*/
func TestTreasureChestReferences(t *testing.T) {
	template := treasureTestTemplate()
	built, err := AppendTreasureChests(template, []TreasureChestSpec{
		{Rarity: TreasureSilver, Name: "Silver Treasure Chest", MaxHP: 5, Model: "MOB_EVENT_PANDORA", ModelScale: 1.2,
			Ring: TreasureRing{Shown: true, Slot: 0, Tint: [3]float64{0.9, 0.9, 1}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	chest := built.Refs[TreasureChestRefID(TreasureSilver)]
	if chest.TreasureChest != TreasureSilver || !chest.OneDamageHits || !chest.Scripted() || chest.MaxHP != 5 || chest.Level != 1 ||
		chest.ExpToGive != 0 || chest.WalkSpeed != 0 || chest.RunSpeed != 0 || chest.DefaultSkillIDs != [10]uint32{} ||
		math.Abs(chest.BodyRadius-7.2) > 1e-9 || chest.Name != "Silver Treasure Chest" || chest.Codename != "MOB_TREASURE_RUSH_SILVER" {
		t.Fatalf("silver chest = %+v", chest)
	}
	look, ok := built.TreasureLook(chest.RefObjID)
	if !ok || look.ModelRefObjID != 1933 || look.ModelScale != 1.2 || !look.Ring.Shown {
		t.Fatalf("look = %+v, %v", look, ok)
	}
	if built.Refs[1933] != template.Refs[1933] || built.Refs[1933].Scripted() {
		t.Fatal("the model row changed")
	}
	if _, ok := built.TreasureLook(1933); ok {
		t.Fatal("the model row has a chest look")
	}
	if again := built.withTempleEntry(built); again.TreasureLooks == nil {
		t.Fatal("a later template rebuild drops the chests' looks")
	}
}

/*
================
TestTreasureChestReferencesRefuseAMissingModel
================
*/
func TestTreasureChestReferencesRefuseAMissingModel(t *testing.T) {
	_, err := AppendTreasureChests(treasureTestTemplate(), []TreasureChestSpec{
		{Rarity: TreasureBronze, Name: "Bronze Treasure Chest", MaxHP: 5, Model: "MOB_EVENT_PANDORA", ModelScale: 1},
		{Rarity: TreasureGolden, Name: "Golden Treasure Chest", MaxHP: 5, Model: "MOB_NOT_STAGED", ModelScale: 1.5},
	})
	if err == nil || !strings.Contains(err.Error(), "MOB_NOT_STAGED") {
		t.Fatalf("err = %v", err)
	}
}
