/*
===========================================================================

itemrecipe.go - what an alchemy tablet or monster material is worked into

An alchemy tablet's itemdata row names four elements with their amounts and
the item they make; a monster material's row names the four elements it
yields. The client's tooltip prints both lists (client 562E10), but the browser
holds no itemdata: it learns an item only from the reference the server
sends. The recipe therefore travels with that reference, already resolved
to names, and the client only prints it. The fuse itself stays with
alchemy/process.go, which reads the same columns.

===========================================================================
*/
package enterworld

import "strconv"

const (
	// The kinds of the alchemy family (TypeID 3/3/11) a recipe names.
	alchemyMagicStoneKind      = 1
	alchemyAttributeStoneKind  = 2
	alchemyTabletKind          = 3
	alchemyMaterialKind        = 4
	alchemyElementKind         = 5
	alchemyMagicStoneExtraKind = 7
	// recipeDescriptions is how many leading (Param, Desc) pairs client 562E10 walks.
	recipeDescriptions = 5
	// itemParamFirstOffset is Param1 in the native record; its field name
	// carries the offset ("itemParam1_29c").
	itemParamFirstOffset = 0x29c
	itemParamBytes       = 4
)

/*
================
ItemRecipe

Parts in authored order. Product is absent on a material, and on a tablet
whose product is no stone: client 562E10 names stones only.
================
*/
type ItemRecipe struct {
	Product            string       `json:"product,omitempty"`
	ProductDescription string       `json:"productDescription,omitempty"`
	Parts              []RecipePart `json:"parts"`
}

/*
================
RecipePart
================
*/
type RecipePart struct {
	Name  string `json:"name"`
	Count uint32 `json:"count"`
}

/*
================
alchemyKind

The kind of an item of the alchemy family, or 0 for any other item.
================
*/
func alchemyKind(ref *ItemRef) int64 {
	if ref == nil || ref.TypeIDs[0] != 3 || ref.TypeIDs[1] != 3 || ref.TypeIDs[2] != 11 {
		return 0
	}
	return ref.TypeIDs[3]
}

/*
================
ItemRecipeOf

The recipe of a tablet or a material, nil for every other item and for a
row that names no element.
================
*/
func ItemRecipeOf(ref *ItemRef, items ItemRefSource) *ItemRecipe {
	kind := alchemyKind(ref)
	if items == nil || (kind != alchemyTabletKind && kind != alchemyMaterialKind) {
		return nil
	}
	recipe := &ItemRecipe{}
	for i, codename := range ref.ParamDescriptions[:recipeDescriptions] {
		named, ok := items.ItemRefByCodename(codename)
		if !ok {
			continue
		}
		switch alchemyKind(named) {
		case alchemyElementKind:
			recipe.Parts = append(recipe.Parts, RecipePart{Name: named.Name, Count: itemParam(ref, i)})
		case alchemyMagicStoneKind, alchemyAttributeStoneKind, alchemyMagicStoneExtraKind:
			recipe.Product, recipe.ProductDescription = named.Name, named.DescriptionSymbol
		}
	}
	if len(recipe.Parts) == 0 {
		return nil
	}
	return recipe
}

/*
================
itemParam

The item's itemdata Param, counted from zero.
================
*/
func itemParam(ref *ItemRef, index int) uint32 {
	offset := strconv.FormatInt(int64(itemParamFirstOffset+index*itemParamBytes), 16)
	value, ok := ref.NativeFields.Lookup("itemParam" + strconv.Itoa(index+1) + "_" + offset)
	if !ok || value < 0 {
		return 0
	}
	return uint32(value)
}

/*
================
ItemReferenceFields

Every numeric field an item reference carries beyond its itemdata row. The
entry snapshot, the reference sent for an item gained in play and the
website's export all go through here, so an item reads the same in each.
================
*/
func ItemReferenceFields(ref *ItemRef, skills SkillDataSource, magic MagicOptionSource) NativeFields {
	return ItemStoneNativeFields(ItemUseNativeFields(ref, skills), ref, magic)
}
