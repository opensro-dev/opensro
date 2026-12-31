/*
===========================================================================

craftpublish_test.go - the recipes and the learned list at world entry
(#4575)

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/binary"
	"reflect"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
)

/*
================
TestPublishedCraftRecipes

A build's recipes come in their table's order, with every teacher's price.
================
*/
func TestPublishedCraftRecipes(t *testing.T) {
	const firstRecipe, firstOrder = craftTestRecipe + 1, -1
	rt, _ := craftRuntime()
	first := rt.Alchemy.Crafting.Recipes[craftTestRecipe]
	first.ID, first.Order = firstRecipe, firstOrder
	rt.Alchemy.Crafting.Recipes[firstRecipe] = first
	got := rt.PublishedCraftRecipes()
	if len(got) != 2 || got[0].ID != firstRecipe || len(got[0].Lessons) != 0 {
		t.Fatalf("published %+v", got)
	}
	want := enterworld.CraftRecipePublication{ID: craftTestRecipe, Code: "MK_TEST", Level: 1, Seconds: craftTestSeconds,
		Materials: []enterworld.CraftGroupPublication{
			{One: true, Items: []enterworld.CraftItemPublication{{RefObjID: craftTestElement, Amount: 5, Degree: craftTestDegree}, {RefObjID: craftTestOther, Amount: 10}}},
			{Items: []enterworld.CraftItemPublication{{RefObjID: craftTestStone, Amount: 2}}},
		},
		Results: []enterworld.CraftItemPublication{{RefObjID: craftTestResult, Amount: 1, Chance: 1}},
		Lessons: map[string]uint64{rt.NpcRoster[0].Codename: craftTestPrice},
	}
	if !reflect.DeepEqual(got[1], want) {
		t.Fatalf("published %+v, want %+v", got[1], want)
	}
	rt.Alchemy.Crafting = nil
	if off := rt.PublishedCraftRecipes(); off != nil {
		t.Fatalf("published %+v with the setting off", off)
	}
}

/*
================
TestPublishedJobRecipe

A recipe that makes one of several shows the later client's stand-in, and a
group of every job weapon names its kind.
================
*/
func TestPublishedJobRecipe(t *testing.T) {
	rt, _ := craftRuntime()
	recipe := rt.Alchemy.Crafting.Recipes[craftTestRecipe]
	recipe.OneResult, recipe.Makes, recipe.Icon, recipe.Tab = true, "Dismantle Weapon", "question.ddj", 2
	weapons := alchemy.CraftGroup{Code: "MGROUP_MK_TRADE_WEAPON", One: true}
	ids := []uint32{}
	for id := range uint32(craftListedItems + 1) {
		weapons.Items = append(weapons.Items, alchemy.CraftAmount{RefObjID: id + 1, Amount: 1})
		ids = append(ids, id+1)
	}
	recipe.Materials[0] = weapons
	rt.Alchemy.Crafting.Recipes[craftTestRecipe] = recipe
	got := rt.PublishedCraftRecipes()[0]
	if want := (enterworld.CraftGroupPublication{One: true, Caption: "UIIT_STT_MK_MATERIAL_TRADE_WEAPON", AnyOf: ids}); !reflect.DeepEqual(got.Materials[0], want) {
		t.Fatalf("group %+v", got.Materials[0])
	}
	want := []enterworld.CraftItemPublication{{RefObjID: craftTestResult, Name: "Dismantle Weapon", Icon: "question.ddj", Amount: 1}}
	if got.Tab != 2 || !reflect.DeepEqual(got.Results, want) {
		t.Fatalf("tab %d, results %+v", got.Tab, got.Results)
	}
}

/*
================
TestCraftEntryFrames
================
*/
func TestCraftEntryFrames(t *testing.T) {
	rt, c := craftRuntime()
	if frames := rt.craftEntryFrames(c); len(frames) != 1 || !bytes.Equal(frames[0].Payload, []byte{0}) {
		t.Fatalf("a new character got %+v", frames)
	}
	c.LearnRecipe(craftTestRecipe)
	want := append(binary.LittleEndian.AppendUint32([]byte{1}, craftTestRecipe), 0, 0, 0, 0)
	if frames := rt.craftEntryFrames(c); len(frames) != 1 || !bytes.Equal(frames[0].Payload, want) {
		t.Fatalf("a learned recipe came as %+v, want %x", frames, want)
	}
	rt.Alchemy.Crafting.Untaught = []uint32{craftTestRecipe + 1}
	want = append(binary.LittleEndian.AppendUint32(append([]byte{2}, want[1:]...), craftTestRecipe+1), 0, 0, 0, 0)
	if frames := rt.craftEntryFrames(c); !bytes.Equal(frames[0].Payload, want) {
		t.Fatalf("a recipe everyone knows came as %+v, want %x", frames, want)
	}
	rt.Alchemy.Crafting = nil
	if frames := rt.craftEntryFrames(c); frames != nil {
		t.Fatalf("the setting off sent %+v", frames)
	}
}
