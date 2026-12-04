/*
===========================================================================

commerce_seed_test.go - the immutable item reference seed

The seed is the bootstrap's reference dictionary: shop contents and the
fortress forge items, compressed at rest and detached on every read.

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/json"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"sort"
	"testing"
)

/*
================
TestCompressedCommerceSeedPreservesWireAndDetachedReads
================
*/
func TestCompressedCommerceSeedPreservesWireAndDetachedReads(t *testing.T) {
	rt, _ := merchantFixture(t)
	offers := rt.Commerce.Tabs[1]
	ref := offers[0].Ref
	offers[0].Contents = []commerce.Content{{Ref: ref}}
	rt.prepareCommerceReferences()
	want := rt.commerceReferences([]inventory.Item{{RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags()}}, nil)
	got := rt.CommerceReferenceSeed()
	if len(got) != 1 || got[0].Opcode != want.Opcode || !bytes.Equal(got[0].Payload, want.Payload) {
		t.Fatal("seed wire bytes changed")
	}
	got[0].Payload[0] ^= 255
	if !bytes.Equal(rt.CommerceReferenceSeed()[0].Payload, want.Payload) {
		t.Fatal("caller mutated retained seed")
	}
}

/*
================
TestCommerceSeedNamesTheForgeItems

The production window draws forge items no shop sells; the seed carries
every fortress's resolvable forge rows, and leaves out one the data lacks.
================
*/
func TestCommerceSeedNamesTheForgeItems(t *testing.T) {
	rt, _ := merchantFixture(t)
	const janganItem, janganMissing, banditItem = uint32(19227), uint32(19228), uint32(19231)
	rt.fortressForges = fortressForgeTable{
		1: {janganItem: {}, janganMissing: {}},
		6: {banditItem: {}},
	}
	deps := rt.deps.(*enterworld.Deps)
	deps.Items.(staticItemSource)["ITEM_TEST_FORGE_JANGAN"] = &enterworld.ItemRef{RefObjID: janganItem, Codename: "ITEM_TEST_FORGE_JANGAN", Name: "Jangan Forge"}
	deps.Items.(staticItemSource)["ITEM_TEST_FORGE_BANDIT"] = &enterworld.ItemRef{RefObjID: banditItem, Codename: "ITEM_TEST_FORGE_BANDIT", Name: "Bandit Forge"}
	rt.prepareCommerceReferences()
	forged := rt.fortressForges.refs()
	var names []string
	for _, frame := range rt.CommerceReferenceSeed() {
		var body struct {
			Items []struct {
				ID   uint32 `json:"refObjId"`
				Name string `json:"name"`
			} `json:"items"`
		}
		if err := json.Unmarshal(frame.Payload, &body); err != nil {
			t.Fatal(err)
		}
		for _, item := range body.Items {
			if forged[item.ID] {
				names = append(names, item.Name)
			}
		}
	}
	sort.Strings(names)
	if len(names) != 2 || names[0] != "Bandit Forge" || names[1] != "Jangan Forge" {
		t.Fatalf("seeded forge references = %v, want both fortresses' resolvable rows", names)
	}
}

/*
================
TestCommerceReferencesResolvesByRefObjIDBeforeCodename

Storage and inventory rows deduplicate by RefObjID; if a persisted row's
codename is empty or stale while RefObjID is valid, commerceReferences still
resolves the canonical item reference (icon, name, maxStack, nativeFields)
by RefObjID.
================
*/
func TestCommerceReferencesResolvesByRefObjIDBeforeCodename(t *testing.T) {
	rt, _ := merchantFixture(t)
	deps := rt.deps.(*enterworld.Deps)
	potion := deps.Items.(staticItemSource)["ITEM_ETC_HP_POTION_01"]
	potion.Name = "HP Recovery Potion (Small)"
	potion.Icon = "item/etc/hp_potion_01.ddj"
	potion.DescriptionSymbol = "SN_ITEM_ETC_HP_POTION_01_TT_DESC"

	frame := rt.commerceReferences([]inventory.Item{
		{
			RefObjID:  potion.RefObjID,
			Codename:  "",
			TypeFlags: potion.TypeFlags(),
		},
	}, nil)
	var body struct {
		Items []struct {
			ID                uint32                  `json:"refObjId"`
			Codename          string                  `json:"codename"`
			Name              string                  `json:"name"`
			MaxStack          uint16                  `json:"maxStack"`
			Icon              string                  `json:"icon"`
			DescriptionSymbol string                  `json:"descriptionSymbol"`
			NativeFields      enterworld.NativeFields `json:"nativeFields"`
		} `json:"items"`
	}
	if err := json.Unmarshal(frame.Payload, &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Items) != 1 {
		t.Fatalf("items = %d, want 1", len(body.Items))
	}
	got := body.Items[0]
	if got.ID != potion.RefObjID || got.Name != potion.Name || got.Icon != potion.Icon || got.DescriptionSymbol != potion.DescriptionSymbol || got.MaxStack != 50 {
		t.Fatalf("resolved reference = %+v, want id=%d name=%q icon=%q desc=%q maxStack=50", got, potion.RefObjID, potion.Name, potion.Icon, potion.DescriptionSymbol)
	}
	// The codename travels too: the client knows an item bought mid-session
	// (a switch scroll) by it, as it knows a bootstrap row by its own.
	if got.Codename != potion.Codename {
		t.Fatalf("codename = %q, want %q", got.Codename, potion.Codename)
	}
}
