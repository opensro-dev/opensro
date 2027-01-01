/*
===========================================================================

itemrecipe_test.go - synthetic tablet and material recipe tests

All fixtures are invented rows; no shipped textdata is read here.

===========================================================================
*/
package enterworld

import (
	"reflect"
	"testing"
)

/*
================
recipeTestItems

Four elements, one stone and one potion.
================
*/
func recipeTestItems() fakeItems {
	items := fakeItems{}
	add := func(codename, name string, types [4]int64) {
		items[codename] = &ItemRef{Codename: codename, Name: name, DescriptionSymbol: "SN_" + codename, TypeIDs: types}
	}
	for _, name := range []string{"EARTH", "WATER", "FIRE", "WIND"} {
		add(name, name+" element", [4]int64{3, 3, 11, alchemyElementKind})
	}
	add("STONE", "Stone of test", [4]int64{3, 3, 11, alchemyMagicStoneKind})
	add("POTION", "Potion of test", [4]int64{3, 3, 13, 1})
	return items
}

/*
================
recipeTestRef
================
*/
func recipeTestRef(kind int64, product string) *ItemRef {
	ref := &ItemRef{TypeIDs: [4]int64{3, 3, 11, kind}}
	copy(ref.ParamDescriptions[:], []string{"EARTH", "WATER", "FIRE", "WIND", product})
	ref.NativeFields = NewNativeFields(map[string]float64{
		"itemParam1_29c": 74, "itemParam2_2a0": 126, "itemParam3_2a4": 110, "itemParam4_2a8": 49, "itemParam5_2ac": 10,
	})
	return ref
}

/*
================
TestItemRecipeOf
================
*/
func TestItemRecipeOf(t *testing.T) {
	items := recipeTestItems()
	parts := []RecipePart{{"EARTH element", 74}, {"WATER element", 126}, {"FIRE element", 110}, {"WIND element", 49}}
	tests := []struct {
		name string
		ref  *ItemRef
		want *ItemRecipe
	}{
		{"tablet", recipeTestRef(alchemyTabletKind, "STONE"), &ItemRecipe{Product: "Stone of test", ProductDescription: "SN_STONE", Parts: parts}},
		{"potion tablet names no product", recipeTestRef(alchemyTabletKind, "POTION"), &ItemRecipe{Parts: parts}},
		{"material", recipeTestRef(alchemyMaterialKind, "planning note"), &ItemRecipe{Parts: parts}},
		{"element", recipeTestRef(alchemyElementKind, ""), nil},
		{"stone", recipeTestRef(alchemyMagicStoneKind, "STONE"), nil},
		{"tablet without elements", &ItemRef{TypeIDs: [4]int64{3, 3, 11, alchemyTabletKind}}, nil},
		{"no item", nil, nil},
	}
	for _, test := range tests {
		if got := ItemRecipeOf(test.ref, items); !reflect.DeepEqual(got, test.want) {
			t.Errorf("%s: recipe = %+v, want %+v", test.name, got, test.want)
		}
	}
	if got := ItemRecipeOf(recipeTestRef(alchemyTabletKind, "STONE"), nil); got != nil {
		t.Errorf("without an item source: recipe = %+v", got)
	}
}
