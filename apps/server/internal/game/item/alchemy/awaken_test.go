/*
===========================================================================

awaken_test.go - Awaken Stone upgrades: the tables, the checks, the result
and the packets (#4574)

===========================================================================
*/
package alchemy

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const (
	awakenTestSword uint32 = iota + 1
	awakenTestNextSword
	awakenTestSealed
	awakenTestSealedResult
	awakenTestHelm
	awakenTestStone
	awakenTestSpecial
	awakenTestLaterStone
	awakenTestHelmStone
	awakenTestLowSword
)

const (
	awakenTestNoRepair uint16 = 1
	awakenTestRepair   uint16 = 2
	awakenTestStrength uint16 = 3

	awakenTestWeapons = 0x06000000
	awakenTestArmour  = 0x01020300
)

/*
================
awakenTables

The files as the build stages them: two upgrades and the chances.
================
*/
func awakenTables() map[string][]string {
	return map[string][]string{
		awakenGearTable: {"1\t1\t7\t2\t0", "1\t3\t7\t4\t3", "0\t5\t7\t99\t0"},
		awakenChanceTable: {
			"1\tmagic\t1\tordinary\t30", "1\tmagic\t2\tspecial\t100",
			"3\tlegend\t1\tordinary\t30", "3\tlegend\t2\tspecial\t100",
			"8\tplus\t11\tother\t20",
		},
	}
}

/*
================
writeAwakenTables
================
*/
func writeAwakenTables(t *testing.T, tables map[string][]string) string {
	t.Helper()
	dir := t.TempDir()
	for name, rows := range tables {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(strings.Join(rows, "\r\n")), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

/*
================
awakenItems

Two swords of the 11th degree with their results, a helm, and four stones.
================
*/
func awakenItems() *Catalog {
	c := &Catalog{Items: map[string]Reference{}, Magic: map[uint16]Magic{
		awakenTestNoRepair: {ID: awakenTestNoRepair, Tag: awakenNoRepairTag},
		awakenTestRepair:   {ID: awakenTestRepair, Tag: awakenRepairTag},
		awakenTestStrength: {ID: awakenTestStrength, Tag: 0x737472},
	}}
	add := func(id uint32, name string, flags uint16, class int, params ...uint32) {
		ref := Reference{ID: id, Name: name, Flags: flags, Class: class}
		copy(ref.Params[:], params)
		c.Items[name] = ref
	}
	sword, helm := wire.PackTypeFlags(3, 1, 6, 2), wire.PackTypeFlags(3, 1, 1, 1)
	add(awakenTestSword, "SWORD_11", sword, 31)
	add(awakenTestNextSword, "SWORD_12_A", sword, 34)
	add(awakenTestSealed, "SEALED_11", sword, 31)
	add(awakenTestSealedResult, "SWORD_12_C", sword, 36)
	add(awakenTestLowSword, "SWORD_10", sword, 28)
	add(awakenTestHelm, "HELM_11", helm, 31)
	add(awakenTestStone, "STONE", wire.PackTypeFlags(3, 3, 11, 14), 1, 11, 1, awakenTestWeapons)
	add(awakenTestSpecial, "SPECIAL", wire.PackTypeFlags(3, 3, 11, 15), 1, 11, 1, awakenTestWeapons)
	add(awakenTestLaterStone, "STONE_12", wire.PackTypeFlags(3, 3, 11, 14), 1, 12, 1, awakenTestWeapons)
	add(awakenTestHelmStone, "STONE_HELM", wire.PackTypeFlags(3, 3, 11, 14), 1, 11, 1, awakenTestArmour)
	return c
}

/*
================
awakenCatalog
================
*/
func awakenCatalog(t *testing.T) *Catalog {
	t.Helper()
	c := awakenItems()
	rules, err := c.LoadAwakenRules(writeAwakenTables(t, awakenTables()))
	if err != nil {
		t.Fatal(err)
	}
	c.Awaken = rules
	return c
}

/*
================
awakenBag

A piece of gear in the first bag slot and a stack of stones beside it.
================
*/
func awakenBag(c *Catalog, gear, stone uint32, count uint16) []inventory.Item {
	row := func(id uint32, slot uint8, count uint16) inventory.Item {
		for name, ref := range c.Items {
			if ref.ID == id {
				return inventory.Item{RefObjID: id, Codename: name, TypeFlags: ref.Flags, Slot: slot, Quantity: count}
			}
		}
		return inventory.Item{}
	}
	return []inventory.Item{row(gear, gearSlot, 1), row(stone, stoneSlot, count)}
}

/*
================
TestAwakenSuccessKeepsOnlySockets
================
*/
func TestAwakenSuccessKeepsOnlySockets(t *testing.T) {
	c := awakenCatalog(t)
	bag := awakenBag(c, awakenTestSword, awakenTestStone, 3)
	sockets := domain.ItemSockets{0: {Made: true, Stone: 77, Level: 2, Skill: 900}}
	bag[0].Plus, bag[0].VarianceBits, bag[0].Durability, bag[0].Sockets = 7, 0x3ff, 40, sockets
	bag[0].MagicOptions, bag[0].CharacterBound = []uint64{5<<32 | uint64(awakenTestStrength)}, true
	out, err := c.AwakenItem(bag, gearSlot, stoneSlot, rolls(29))
	if err != nil || !out.Success {
		t.Fatalf("roll 29 of 30: %+v, %v", out, err)
	}
	item := out.Items[0]
	if item.RefObjID != awakenTestNextSword || item.Codename != "SWORD_12_A" || item.Slot != gearSlot {
		t.Fatalf("made %+v", item)
	}
	if item.Plus != 0 || item.VarianceBits != 0 || item.Durability != 0 || len(item.MagicOptions) != 0 {
		t.Errorf("an option survived: %+v", item)
	}
	if item.Sockets != sockets || !item.CharacterBound {
		t.Errorf("sockets or the bond were lost: %+v", item)
	}
	if out.Items[1].Quantity != 2 || bag[0].Plus != 7 || bag[1].Quantity != 3 {
		t.Errorf("stones %d, the old bag changed to %+v", out.Items[1].Quantity, bag)
	}
}

/*
================
TestAwakenFailureUsesOnlyTheStone
================
*/
func TestAwakenFailureUsesOnlyTheStone(t *testing.T) {
	c := awakenCatalog(t)
	bag := awakenBag(c, awakenTestSword, awakenTestStone, 1)
	bag[0].Plus = 7
	out, err := c.AwakenItem(bag, gearSlot, stoneSlot, rolls(30))
	if err != nil || out.Success {
		t.Fatalf("roll 30 of 30: %+v, %v", out, err)
	}
	if len(out.Items) != 1 || out.Items[0].RefObjID != awakenTestSword || out.Items[0].Plus != 7 {
		t.Fatalf("a failure left %+v", out.Items)
	}
	if out, err = c.AwakenItem(awakenBag(c, awakenTestSword, awakenTestSpecial, 1), gearSlot, stoneSlot, rolls(99)); err != nil || !out.Success {
		t.Fatalf("a special stone never fails: %+v, %v", out, err)
	}
}

/*
================
TestAwakenRefusals

Each case spoils one thing of an upgrade that would start.
================
*/
func TestAwakenRefusals(t *testing.T) {
	c := awakenCatalog(t)
	option := func(id uint16, value uint64) []uint64 { return []uint64{value<<32 | uint64(id)} }
	cases := map[string]struct {
		gear, stone uint32
		spoil       func([]inventory.Item)
		allowed     bool
	}{
		"as it should be":           {awakenTestSword, awakenTestStone, nil, true},
		"gear without an upgrade":   {awakenTestHelm, awakenTestHelmStone, nil, false},
		"the top item":              {awakenTestNextSword, awakenTestLaterStone, nil, false},
		"a stone of another degree": {awakenTestSword, awakenTestLaterStone, nil, false},
		"a stone for other gear":    {awakenTestSword, awakenTestHelmStone, nil, false},
		"no stone":                  {awakenTestSword, awakenTestSealed, nil, false},
		"plus below the lowest":     {awakenTestSealed, awakenTestStone, func(bag []inventory.Item) { bag[0].Plus = 2 }, false},
		"the lowest plus":           {awakenTestSealed, awakenTestStone, func(bag []inventory.Item) { bag[0].Plus = 3 }, true},
		"not repairable":            {awakenTestSword, awakenTestStone, func(bag []inventory.Item) { bag[0].MagicOptions = option(awakenTestNoRepair, 1) }, false},
		"its last repair":           {awakenTestSword, awakenTestStone, func(bag []inventory.Item) { bag[0].MagicOptions = option(awakenTestRepair, 1) }, false},
		"two repairs left":          {awakenTestSword, awakenTestStone, func(bag []inventory.Item) { bag[0].MagicOptions = option(awakenTestRepair, 2) }, true},
		"worn gear":                 {awakenTestSword, awakenTestStone, func(bag []inventory.Item) { bag[0].Slot = 6 }, false},
		"an empty stack":            {awakenTestSword, awakenTestStone, func(bag []inventory.Item) { bag[1].Quantity = 0 }, false},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			bag := awakenBag(c, tc.gear, tc.stone, 1)
			if tc.spoil != nil {
				tc.spoil(bag)
			}
			_, _, err := c.CheckAwaken(bag, bag[0].Slot, bag[1].Slot)
			if tc.allowed != (err == nil) || err != nil && !errors.Is(err, AwakenErrCondition) {
				t.Fatalf("allowed %v, answer %v", tc.allowed, err)
			}
		})
	}
	bag := awakenBag(c, awakenTestSword, awakenTestStone, 1)
	if _, _, err := c.CheckAwaken(bag, gearSlot, gearSlot); err == nil {
		t.Error("an item served as its own stone")
	}
}

/*
================
TestAwakenTablesRefused

A build whose tables cannot work stops the server instead of selling stones
that do nothing.
================
*/
func TestAwakenTablesRefused(t *testing.T) {
	cases := map[string]func(map[string][]string){
		"no gear":              func(m map[string][]string) { m[awakenGearTable] = nil },
		"no chances":           func(m map[string][]string) { delete(m, awakenChanceTable) },
		"an item of no build":  func(m map[string][]string) { m[awakenGearTable] = []string{"1\t1\t7\t99\t0"} },
		"another kind of gear": func(m map[string][]string) { m[awakenGearTable] = []string{"1\t5\t7\t2\t0"} },
		"the same degree":      func(m map[string][]string) { m[awakenGearTable] = []string{"1\t1\t7\t3\t0"} },
		"a short row":          func(m map[string][]string) { m[awakenGearTable] = []string{"1\t1\t7\t2"} },
		"a plus over a byte":   func(m map[string][]string) { m[awakenGearTable] = []string{"1\t1\t7\t2\t256"} },
		"gear listed twice": func(m map[string][]string) {
			m[awakenGearTable] = []string{"1\t1\t7\t2\t0", "1\t1\t7\t4\t0"}
		},
		"gear below the lowest": func(m map[string][]string) { m[awakenGearTable] = []string{"1\t10\t7\t1\t0"} },
		"a chance given twice": func(m map[string][]string) {
			m[awakenChanceTable] = append(m[awakenChanceTable], "1\tmagic\t2\tspecial\t0")
		},
		"no chance for a stone it holds": func(m map[string][]string) {
			m[awakenChanceTable] = slices.Delete(m[awakenChanceTable], 1, 2)
		},
		"a chance over all":     func(m map[string][]string) { m[awakenChanceTable][0] = "1\tmagic\t1\tordinary\t101" },
		"a chance that is text": func(m map[string][]string) { m[awakenChanceTable][0] = "1\tmagic\t1\tordinary\tmany" },
	}
	for name, spoil := range cases {
		t.Run(name, func(t *testing.T) {
			tables := awakenTables()
			spoil(tables)
			if rules, err := awakenItems().LoadAwakenRules(writeAwakenTables(t, tables)); err == nil {
				t.Fatalf("loaded %+v", rules)
			}
		})
	}
}

/*
================
TestAwakenOddsOfAbsentStones

A chance is needed only for the stones the build holds.
================
*/
func TestAwakenOddsOfAbsentStones(t *testing.T) {
	tables, c := awakenTables(), awakenItems()
	delete(c.Items, "SPECIAL")
	tables[awakenChanceTable] = []string{"1\tmagic\t1\tordinary\t30", "3\tlegend\t1\tordinary\t30"}
	if _, err := c.LoadAwakenRules(writeAwakenTables(t, tables)); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestAwakenWire
================
*/
func TestAwakenWire(t *testing.T) {
	for _, payload := range [][]byte{nil, {1}, {1, 0x17, 2, 13, 14}, {1, 0x14, 2, 13}, {1, 0x14, 3, 13, 14}, {1, 0x14, 2, 13, 14, 15}, {2, 0x14, 0}, {3, 0x14}} {
		if request, err := DecodeAwaken(payload); err == nil {
			t.Errorf("%x decoded as %+v", payload, request)
		}
	}
	if request, err := DecodeAwaken([]byte{1, 0x14, 2, 13, 14}); err != nil || request != (AwakenRequest{Target: 13, Stone: 14}) {
		t.Errorf("start: %+v, %v", request, err)
	}
	if request, err := DecodeAwaken([]byte{2, 0x14}); err != nil || !request.Stop {
		t.Errorf("stop: %+v, %v", request, err)
	}
	c := awakenCatalog(t)
	failed, err := c.AwakenItem(awakenBag(c, awakenTestSword, awakenTestStone, 1), gearSlot, stoneSlot, rolls(30))
	if err != nil {
		t.Fatal(err)
	}
	if got, want := AwakenFrame(failed).Payload, []byte{1, 0x14, 1, 1, stoneSlot, 0, 0, 0, 0, 0, 0, gearSlot, stoneSlot}; !bytes.Equal(got, want) {
		t.Errorf("failure %x, want %x", got, want)
	}
	made, err := c.AwakenItem(awakenBag(c, awakenTestSword, awakenTestStone, 300), gearSlot, stoneSlot, rolls(0))
	if err != nil {
		t.Fatal(err)
	}
	want := append([]byte{1, 0x14, 1, 1, stoneSlot, 0x2b, 1, 1, 0, 0, 0, gearSlot, stoneSlot}, made.Items[0].Body().Encode()...)
	if got := AwakenFrame(made).Payload; !bytes.Equal(got, want) {
		t.Errorf("success %x, want %x", got, want)
	}
	if got := AwakenRefusedFrame(AwakenErrCondition).Payload; !bytes.Equal(got, []byte{2, 0x14, 0x03, 0x9c}) {
		t.Errorf("refusal %x", got)
	}
}
