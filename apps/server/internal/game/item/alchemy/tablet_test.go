/*
===========================================================================

tablet_test.go - every tablet makes its stone

Astral, Immortal, Luck and Steady stones have no assimilation chance, so
their reference rows leave parameter 2 empty. Their tablets used to fail
for that, silently, with the right elements on the page.

===========================================================================
*/
package alchemy

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/tier"
)

const (
	tabletFlags = 0x1dec
	// Sabakun's scroll shares the tablet's type. It is the jewel's recipe,
	// which is not ported (nasrun.go).
	nasrunRecipe = "ITEM_ETC_NASRUN_ARCHEMY_RECIPE"
	// v1.150 ships 389 tablets; fewer than this is a broken table.
	fewestTablets = 300
)

/*
================
tabletPage

A bag with one tablet and exactly the elements its row names, and the
slots a full page sends.
================
*/
func tabletPage(t *testing.T, c *Catalog, tablet Reference) ([]inventory.Item, []uint8) {
	t.Helper()
	slot := uint8(inventory.EquipmentSlotEnd)
	items := []inventory.Item{{Slot: slot, RefObjID: tablet.ID, Codename: tablet.Name, TypeFlags: tablet.Flags, Quantity: 1}}
	slots := []uint8{slot}
	for k := 0; k < 4; k++ {
		e, ok := c.Items[tablet.Descriptions[k]]
		if !ok {
			t.Fatalf("%s: no element %q", tablet.Name, tablet.Descriptions[k])
		}
		slot++
		items = append(items, inventory.Item{Slot: slot, RefObjID: e.ID, Codename: e.Name, TypeFlags: e.Flags, Quantity: uint16(tablet.Params[k])})
		slots = append(slots, slot)
	}
	return items, slots
}

/*
================
TestTabletOfStoneWithoutAssimilation

The stone comes out at 0 and the draw is never asked. A magic stone with
the same empty parameter stays an error: its row is broken.
================
*/
func TestTabletOfStoneWithoutAssimilation(t *testing.T) {
	c, items := processFixture()
	stone := c.Items["stone"]
	stone.Params[1] = 0
	request := ProcessRequest{BagEnd: domain.DefaultInventorySize, Mode: 2, Quantity: 1, Slots: []uint8{13, 14, 15, 16, 17}}
	noDraw := func() (uint32, error) { t.Fatal("drew an assimilation chance"); return 0, nil }

	c.Items["stone"] = stone
	if _, err := c.Compound(items, request, noDraw); err == nil {
		t.Fatal("a magic stone without its distribution was made")
	}

	stone.Flags = plainStoneFlags
	c.Items["stone"] = stone
	out, err := c.Compound(items, request, noDraw)
	if err != nil {
		t.Fatal(err)
	}
	made := out.Items[len(out.Items)-1]
	if made.Codename != "stone" || made.Plus != 0 || made.Quantity != 1 {
		t.Fatalf("made %+v", made)
	}
}

/*
================
TestEveryPublishedTabletMakesItsProduct
================
*/
func TestEveryPublishedTabletMakesItsProduct(t *testing.T) {
	tier.Long(t, "every published tablet makes its product")
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)
	c, err := LoadCatalog(dir, enterworld.NewTextdataItems(dir))
	if err != nil {
		t.Fatal(err)
	}
	made := 0
	for name, tablet := range c.Items {
		if tablet.Flags&0xfffe != tabletFlags || name == nasrunRecipe {
			continue
		}
		items, slots := tabletPage(t, c, tablet)
		request := ProcessRequest{BagEnd: domain.DefaultInventorySize, Mode: 2, Quantity: 1, Slots: slots}
		out, err := c.Compound(items, request, func() (uint32, error) { return 0, nil })
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if len(out.Items) != 1 || out.Items[0].Codename != tablet.Descriptions[4] {
			t.Errorf("%s: left %+v", name, out.Items)
		}
		made++
	}
	if made < fewestTablets {
		t.Fatalf("%d tablets made their product", made)
	}
}
