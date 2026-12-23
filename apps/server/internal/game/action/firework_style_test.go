/*
===========================================================================

firework_style_test.go - exercise the shipped Spin and Spray item rows.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	styleFireworkSlot    = 21
	styleUseBytes        = 3
	visualItemOffset     = 4
	firstStyleFireworkID = 67
)

var styleFireworks = []string{"ITEM_ETC_FIREWORK_SPIN", "ITEM_ETC_FIREWORK_SPRAY"}

/*
================
TestStyleFireworksWithoutAssets

Exercise both disabled references on source-only CI too.
================
*/
func TestStyleFireworksWithoutAssets(t *testing.T) {
	for index, code := range styleFireworks {
		checkStyleFirework(t, &enterworld.ItemRef{
			RefObjID: uint32(firstStyleFireworkID + index), Codename: code,
			TypeIDs: [4]int64{3, 3, 6, 1}, Country: 3,
			NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 0, "maxStack": 1}),
			ReqQuadTypes: [4]int64{-1, -1, -1, -1},
		})
	}
}

/*
================
TestStyleFireworksFromItemdata

The beta shop sells a Spin with CanUse zero. Test the actual reference,
its sibling and an attempted replay after the last piece has gone.
================
*/
func TestStyleFireworksFromItemdata(t *testing.T) {
	source := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))
	for _, code := range styleFireworks {
		ref, found := source.ItemRefByCodename(code)
		if !found {
			t.Fatalf("missing shipped firework %s", code)
		}
		checkStyleFirework(t, ref)
	}
}

/*
================
checkStyleFirework

Ordinary admission, one spend and one visual for each audience.
================
*/
func checkStyleFirework(t *testing.T, ref *enterworld.ItemRef) {
	t.Helper()
	c := testCharacter()
	items := testItems()
	items[ref.Codename] = ref
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: styleFireworkSlot, RefObjID: ref.RefObjID, Codename: ref.Codename,
		TypeFlags: ref.TypeFlags(), StackCount: 1,
	})
	rt, _ := newTestRuntime(c, items)
	body := wire.NewWriter(styleUseBytes).U8(styleFireworkSlot).U16(ref.TypeFlags()).Payload()
	t.Setenv(commerce.EnvStyleShop, "off")
	assertItemUseRefusedUnchanged(t, rt, c, body)
	t.Setenv(commerce.EnvStyleShop, "on")
	assertItemUseRefusedUnchanged(t, rt, c, append(body, 1))
	livingHP := c.CurrentHP
	c.CurrentHP = new(int64)
	assertItemUseRefusedUnchanged(t, rt, c, body, wire.ErrCodeItemUseDead)
	c.CurrentHP = livingHP
	result := rt.HandleItemUse(testDivision, c, body)
	assertOpcodes(t, result.Frames, wire.OpItemUseResponse, opCommerceItemReferences, wire.OpItemUseVisual)
	assertOpcodes(t, result.Broadcast, opCommerceItemReferences, wire.OpItemUseVisual)
	for _, visual := range []wire.Frame{result.Frames[2], result.Broadcast[1]} {
		if binary.LittleEndian.Uint32(visual.Payload[visualItemOffset:]) != ref.RefObjID {
			t.Fatalf("wrong effect for %s", ref.Codename)
		}
	}
	assertItemUseRefusedUnchanged(t, rt, c, body)
}

/*
================
TestStyleFireworksDoNotUnlockOtherItems

No other closed reference or malformed permission may become usable.
================
*/
func TestStyleFireworksDoNotUnlockOtherItems(t *testing.T) {
	t.Setenv(commerce.EnvStyleShop, "on")
	ref := &enterworld.ItemRef{
		Codename: styleFireworks[0], TypeIDs: [4]int64{3, 3, 6, 1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 0}),
		ReqQuadTypes: [4]int64{-1, -1, -1, -1},
	}
	c := testCharacter()
	check := func() {
		t.Helper()
		if got := itemUseRequirements(c, ref); got != wire.ErrCodeInvalidRequest {
			t.Fatalf("unexpected permission for %s %v: %d", ref.Codename, ref.TypeIDs, got)
		}
	}
	ref.Codename = "ITEM_ETC_FIREWORK_BOOMB_R"
	check()
	ref.Codename = styleFireworks[0]
	ref.TypeIDs[3] = 2
	check()
	ref.TypeIDs[3] = 1
	ref.NativeFields = ref.NativeFields.With("canUse", 2)
	check()
	ref.NativeFields = ref.NativeFields.Without("canUse")
	check()
}
