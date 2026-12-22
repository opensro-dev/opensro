/*
===========================================================================

gearexchange_shipped_test.go - the gear exchange over the shipped items

===========================================================================
*/
package action

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/gearexchange"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestGearExchangeCoversTheShippedGear

Every piece of clothing the data ships has a version for each race and sex,
and every piece of jewelry one for each race: a character is offered all it
cannot wear, each at a price, and nothing it can. The _SUPER trial armor
was made for the Chinese alone.
================
*/
func TestGearExchangeCoversTheShippedGear(t *testing.T) {
	clientdata.RequireGameData(t)
	items := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))
	var clothing, jewelry []*enterworld.ItemRef
	for _, listed := range items.ItemCommandReferences() {
		ref, ok := items.ItemRefByCodename(listed.Codename)
		if !ok || !enterworld.IsEquipment(ref) || strings.HasSuffix(ref.Codename, "_SUPER") {
			continue
		}
		if _, ok := raceTypeTwins[commerce.SwitchArmor][ref.TypeIDs[2]]; ok {
			clothing = append(clothing, ref)
		}
		if _, ok := raceTypeTwins[commerce.SwitchAccessory][ref.TypeIDs[2]]; ok {
			jewelry = append(jewelry, ref)
		}
	}
	if len(clothing) == 0 || len(jewelry) == 0 {
		t.Fatalf("the shipped data has %d pieces of clothing and %d of jewelry", len(clothing), len(jewelry))
	}
	for _, version := range gearTestVersions {
		c := testCharacter()
		c.ModelCodename = version.model
		rt, _ := newTestRuntime(c, items)
		rt.GearExchangePricing = gearexchange.DefaultPricing
		for _, ref := range append(clothing, jewelry...) {
			row := enterworld.InventoryRow{Slot: gearTestSlot, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 1}
			offer, offered := rt.gearExchangeOfferFor(c, row, gearexchange.Holdings{})
			mine := ref.Country == version.country && (ref.RequiredSex == version.sex || ref.RequiredSex == anyItemSex)
			if offered == mine || offered && offer.fee == 0 {
				t.Errorf("%s with %s: offered %v at %d", version.model, ref.Codename, offered, offer.fee)
			}
		}
	}
	t.Logf("%d pieces of clothing, %d of jewelry", len(clothing), len(jewelry))
}
