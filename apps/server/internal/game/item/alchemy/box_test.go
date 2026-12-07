package alchemy

import (
	"errors"
	"fmt"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

// dissolveTierFixture builds a catalogue whose one weapon has the
// given degree (equipment class 34 is degree 12, 31 degree 11), both
// rondos, the degree's elements and one stone of each kind, so a
// dismantle can run. The weapon's price makes the rondo charge 11.
func dissolveTierFixture(degree int, box bool) (*Catalog, []inventory.Item) {
	c := &Catalog{Items: map[string]Reference{}, Magic: map[uint16]Magic{}, AlchemyBox: box}
	class := uint32((degree-1)*3 + 1)
	c.Items["weapon"] = Reference{ID: 1, Name: "weapon", Flags: wire.PackTypeFlags(3, 1, 6, 2), Class: int(class), Price: 200000}
	c.Items[dissolveRondo] = Reference{ID: 30, Name: dissolveRondo, Flags: 0x35ec, Stack: 5000}
	c.Items[advancedRondo] = Reference{ID: 31, Name: advancedRondo, Flags: 0x35ec, Stack: 5000}
	for k, kind := range []string{"EARTH", "WATER", "FIRE", "WIND"} {
		name := fmt.Sprintf("ITEM_ETC_ARCHEMY_ELEMENT_%s_%02d", kind, degree)
		c.Items[name] = Reference{ID: uint32(40 + k), Name: name, Flags: 0x2dec, Class: degree, Stack: 5000}
	}
	c.Items["attr"] = Reference{ID: 50, Name: "attr", Flags: 0x15ec, Class: degree, Stack: 1, Params: [5]uint32{1, 0x0a141e00}}
	c.Items["blue"] = Reference{ID: 51, Name: "blue", Flags: 0x0dec, Class: degree, Stack: 1, Params: [5]uint32{1, 0x0a141e00}}
	c.DissolveDrops = map[int]DissolvePool{degree: {Attribute: []WeightedStone{{"attr", 1}}, Magic: []WeightedStone{{"blue", 1}}}}
	weapon := c.Items["weapon"]
	items := []inventory.Item{{Slot: 13, RefObjID: weapon.ID, Codename: "weapon", TypeFlags: weapon.Flags, Quantity: 1}}
	return c, items
}

func tierBag(c *Catalog, items []inventory.Item, rondo string, quantity uint16) []inventory.Item {
	ref := c.Items[rondo]
	return append(items, inventory.Item{Slot: 14, RefObjID: ref.ID, Codename: rondo, TypeFlags: ref.Flags, Quantity: quantity})
}

func TestDissolveDegree12NeedsAdvancedRondoWithBox(t *testing.T) {
	c, items := dissolveTierFixture(12, true)
	roll := func() (uint32, error) { return 0, nil }
	request := ProcessRequest{BagEnd: domain.DefaultInventorySize, Mode: 3, Quantity: 1, Slots: []uint8{13}}

	// The Destroyer Rondo does not serve a degree-12 dismantle: the
	// answer is the box's HIGH_RONDO refusal and nothing is consumed.
	wrong := tierBag(c, items, dissolveRondo, 20)
	before := append([]inventory.Item(nil), wrong...)
	if _, err := c.Dissolve(wrong, request, roll); !errors.Is(err, Refusal(advancedRondoRefusal)) {
		t.Fatalf("destroyer rondo admitted for degree 12: %v", err)
	}
	if !reflect.DeepEqual(wrong, before) {
		t.Fatal("refused dismantle mutated the bag")
	}

	// Naming the Destroyer Rondo in the second slot is a shape refusal.
	named := tierBag(c, items, advancedRondo, 11)
	namedWrong := append([]inventory.Item(nil), named...)
	namedWrong[1] = inventory.Item{Slot: 14, RefObjID: 30, Codename: dissolveRondo, TypeFlags: 0x35ec, Quantity: 11}
	if _, err := c.Dissolve(namedWrong, ProcessRequest{BagEnd: domain.DefaultInventorySize, Mode: 3, Quantity: 1, Slots: []uint8{13, 14}}, roll); !errors.Is(err, Refusal(0x12)) {
		t.Fatalf("named destroyer rondo admitted for degree 12: %v", err)
	}

	// Eleven Advanced Destroyer Rondos (Price/20000+1) dismantle it,
	// found in the bag or named in either slot order.
	out, err := c.Dissolve(tierBag(c, items, advancedRondo, 11), request, roll)
	if err != nil {
		t.Fatal(err)
	}
	for _, i := range out.Items {
		if i.Codename == "weapon" || i.Codename == advancedRondo {
			t.Fatalf("target or rondo survived: %+v", out.Items)
		}
	}
	namedOut, err := c.Dissolve(tierBag(c, items, advancedRondo, 11),
		ProcessRequest{BagEnd: domain.DefaultInventorySize, Mode: 3, Quantity: 1, Slots: []uint8{14, 13}}, roll)
	if err != nil || !reflect.DeepEqual(namedOut, out) {
		t.Fatal("named advanced rondo form diverged", err)
	}
}

func TestDissolveDegree12WithoutBoxKeepsDestroyerRondo(t *testing.T) {
	c, items := dissolveTierFixture(12, false)
	roll := func() (uint32, error) { return 0, nil }
	out, err := c.Dissolve(tierBag(c, items, dissolveRondo, 11),
		ProcessRequest{BagEnd: domain.DefaultInventorySize, Mode: 3, Quantity: 1, Slots: []uint8{13}}, roll)
	if err != nil {
		t.Fatal(err)
	}
	for _, i := range out.Items {
		if i.Codename == "weapon" || i.Codename == dissolveRondo {
			t.Fatalf("target or rondo survived: %+v", out.Items)
		}
	}
}

func TestDissolveDegree11WithBoxKeepsDestroyerRondo(t *testing.T) {
	c, items := dissolveTierFixture(11, true)
	roll := func() (uint32, error) { return 0, nil }
	request := ProcessRequest{BagEnd: domain.DefaultInventorySize, Mode: 3, Quantity: 1, Slots: []uint8{13}}
	// The advanced rondo alone does not serve degree 11: the classic
	// shortage refusal, nothing consumed.
	if _, err := c.Dissolve(tierBag(c, items, advancedRondo, 11), request, roll); !errors.Is(err, Refusal(7)) {
		t.Fatalf("advanced rondo admitted for degree 11: %v", err)
	}
	if _, err := c.Dissolve(tierBag(c, items, dissolveRondo, 11), request, roll); err != nil {
		t.Fatal(err)
	}
}

func TestParseAlchemyBox(t *testing.T) {
	for text, want := range map[string]bool{"": false, "off": false, "0": false, "false": false, "on": true, "1": true, "true": true, " ON ": true} {
		got, err := ParseAlchemyBox(text)
		if err != nil || got != want {
			t.Fatalf("ParseAlchemyBox(%q) = %v, %v", text, got, err)
		}
	}
	if _, err := ParseAlchemyBox("enabled"); err == nil {
		t.Fatal("malformed value accepted")
	}
}
