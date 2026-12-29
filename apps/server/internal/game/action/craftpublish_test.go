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
	rt.Alchemy.Crafting = nil
	if frames := rt.craftEntryFrames(c); frames != nil {
		t.Fatalf("the setting off sent %+v", frames)
	}
}
