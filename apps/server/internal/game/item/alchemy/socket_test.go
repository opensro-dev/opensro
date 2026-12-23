/*
===========================================================================

socket_test.go - making, filling and clearing sockets (#3911)

===========================================================================
*/
package alchemy

import (
	"errors"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const (
	testSword uint32 = iota + 1
	testChest
	testHelm
	testLowSword
	testWeaponStone
	testOtherStone
	testArmourStone
	testMaker
	testEraser
	testPotion
)

const (
	gearSlot  uint8 = 13
	stoneSlot uint8 = 14
	toolSlot  uint8 = 15
)

/*
================
socketCatalog

Degree 11 gear, a degree 1 sword, grade E stones of three levels.
================
*/
func socketCatalog(t *testing.T) (*Catalog, func(id uint32, slot uint8, count uint16) inventory.Item) {
	t.Helper()
	c := &Catalog{Items: map[string]Reference{}}
	names := map[uint32]string{}
	add := func(id uint32, name string, flags uint16, class, sockets, gear int, skills ...string) {
		names[id] = name
		c.Items[name] = Reference{ID: id, Name: name, Flags: flags, Class: class, SocketCount: sockets, Params: [5]uint32{0, uint32(gear)}, StoneSkills: skills}
	}
	add(testSword, "SWORD", wire.PackTypeFlags(3, 1, 6, 2), 31, 3, 0)
	add(testChest, "CHEST", wire.PackTypeFlags(3, 1, 3, 3), 31, 3, 0)
	add(testHelm, "HELM", wire.PackTypeFlags(3, 1, 3, 1), 31, 0, 0)
	add(testLowSword, "LOW", wire.PackTypeFlags(3, 1, 6, 2), 1, 2, 0)
	add(testWeaponStone, "STONE_W", socketStoneFlags, 5, -1, stoneOnWeapon, "W1", "W2", "W3")
	add(testOtherStone, "STONE_W2", socketStoneFlags, 5, -1, stoneOnWeapon, "X1", "X2", "X3")
	add(testArmourStone, "STONE_A", socketStoneFlags, 5, -1, stoneOnArmour, "A1", "A2", "A3")
	add(testMaker, "MAKER", socketMakerFlags, 0, -1, 0)
	add(testEraser, "ERASER", socketEraserFlags|cashFlag, 0, -1, 0)
	add(testPotion, "POTION", wire.PackTypeFlags(3, 3, 1, 1), 0, -1, 0)
	rules, err := c.LoadSocketRules(testStoneSkill)
	if err != nil {
		t.Fatal(err)
	}
	c.Sockets = rules
	return c, func(id uint32, slot uint8, count uint16) inventory.Item {
		return inventory.Item{RefObjID: id, Codename: names[id], TypeFlags: c.Items[names[id]].Flags, Slot: slot, Quantity: count}
	}
}

/*
================
testStoneSkill

"W3" is skill 1000*'W' + '3'.
================
*/
func testStoneSkill(codename string) (uint32, bool) {
	last := len(codename) - 1
	return 1000*uint32(codename[0]) + uint32(codename[last]), true
}

/*
================
testSkillID
================
*/
func testSkillID(stone uint32, level int) uint32 {
	letter := map[uint32]string{testWeaponStone: "W", testOtherStone: "X", testArmourStone: "A"}[stone]
	id, _ := testStoneSkill(letter + string(rune('0'+level)))
	return id
}

/*
================
rolls
================
*/
func rolls(values ...uint32) Roll {
	return func() (uint32, error) {
		if len(values) == 0 {
			return 0, errors.New("no roll left")
		}
		value := values[0]
		values = values[1:]
		return value, nil
	}
}

/*
================
TestMakeSocket
================
*/
func TestMakeSocket(t *testing.T) {
	c, item := socketCatalog(t)
	full := item(testLowSword, gearSlot, 1)
	full.Sockets = domain.ItemSockets{{Made: true}, {Made: true}}
	made := item(testSword, gearSlot, 1)
	made.Sockets = domain.ItemSockets{{Made: true}}
	maker := item(testMaker, toolSlot, 2)
	worn := item(testSword, 6, 1)
	cases := []struct {
		name   string
		items  []inventory.Item
		target uint8
		index  uint8
		want   error
	}{
		{"makes one", []inventory.Item{item(testSword, gearSlot, 1), maker}, gearSlot, 2, nil},
		{"worn item", []inventory.Item{worn, maker}, 6, 0, SocketErrSlot},
		{"empty slot", []inventory.Item{maker}, gearSlot, 0, SocketErrSlot},
		{"index past three", []inventory.Item{item(testSword, gearSlot, 1), maker}, gearSlot, 3, SocketErrSlot},
		{"not gear", []inventory.Item{item(testPotion, gearSlot, 1), maker}, gearSlot, 0, SocketErrNotGear},
		{"no maker", []inventory.Item{item(testSword, gearSlot, 1)}, gearSlot, 0, SocketErrMaterial},
		{"no sockets on helms", []inventory.Item{item(testHelm, gearSlot, 1), maker}, gearSlot, 0, SocketErrNoSockets},
		{"at its limit", []inventory.Item{full, maker}, gearSlot, 2, SocketErrFull},
		{"already made", []inventory.Item{made, maker}, gearSlot, 0, SocketErrMade},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			before := tc.items[0]
			out, err := c.MakeSocket(tc.items, tc.target, tc.index)
			if !errors.Is(err, tc.want) {
				t.Fatalf("error %v, want %v", err, tc.want)
			}
			if tc.items[0].Sockets != before.Sockets {
				t.Fatal("the bag it was given changed")
			}
			if err == nil && (!out.Items[0].Sockets[tc.index].Made || out.Items[1].Quantity != 1 || out.Used != toolSlot) {
				t.Fatalf("outcome %+v", out)
			}
		})
	}
}

/*
================
TestFillSocket
================
*/
func TestFillSocket(t *testing.T) {
	c, item := socketCatalog(t)
	gear := func(id uint32, sockets domain.ItemSockets) inventory.Item {
		it := item(id, gearSlot, 1)
		it.Sockets = sockets
		return it
	}
	made := domain.ItemSockets{{Made: true}, {Made: true}}
	held := domain.ItemSockets{{Made: true}, {Made: true, Stone: testWeaponStone, Level: 1}}
	cases := []struct {
		name  string
		gear  inventory.Item
		stone uint32
		index uint8
		want  error
	}{
		{"weapon", gear(testSword, made), testWeaponStone, 0, nil},
		{"chest", gear(testChest, made), testArmourStone, 1, nil},
		{"no socket", gear(testSword, made), testWeaponStone, 2, SocketErrNotMade},
		{"filled", gear(testSword, held), testOtherStone, 1, SocketErrFilled},
		{"the same stone twice", gear(testSword, held), testWeaponStone, 0, SocketErrSameStone},
		{"item under the stone's degree", gear(testLowSword, made), testWeaponStone, 0, SocketErrLowDegree},
		{"weapon stone on a chest", gear(testChest, made), testWeaponStone, 0, SocketErrWrongStone},
		{"armour stone on a weapon", gear(testSword, made), testArmourStone, 0, SocketErrWrongStone},
		{"armour stone on a helm", gear(testHelm, made), testArmourStone, 0, SocketErrWrongStone},
		{"not a stone", gear(testSword, made), testPotion, 0, SocketErrNotGear},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			items := []inventory.Item{tc.gear, item(tc.stone, stoneSlot, 1)}
			out, err := c.FillSocket(items, gearSlot, stoneSlot, tc.index, rolls(2, 1, 5))
			if !errors.Is(err, tc.want) {
				t.Fatalf("error %v, want %v", err, tc.want)
			}
			// Picks 2, 1 and 2 of three levels: the lowest is level 2.
			want := domain.ItemSocket{Made: true, Stone: tc.stone, Level: 2, Skill: testSkillID(tc.stone, 2)}
			if err == nil && (len(out.Items) != 1 || out.Items[0].Sockets[tc.index] != want || out.Used != stoneSlot) {
				t.Fatalf("outcome %+v", out)
			}
		})
	}
}

/*
================
TestClearSocket
================
*/
func TestClearSocket(t *testing.T) {
	c, item := socketCatalog(t)
	sword := item(testSword, gearSlot, 1)
	sword.Sockets = domain.ItemSockets{{Made: true}, {Made: true, Stone: testWeaponStone, Level: 3}}
	eraser := item(testEraser, toolSlot, 1)
	if _, err := c.ClearSocket([]inventory.Item{sword}, gearSlot, 1); !errors.Is(err, SocketErrMaterial) {
		t.Fatalf("no eraser: %v", err)
	}
	if _, err := c.ClearSocket([]inventory.Item{sword, eraser}, gearSlot, 0); !errors.Is(err, SocketErrEmpty) {
		t.Fatalf("empty socket: %v", err)
	}
	out, err := c.ClearSocket([]inventory.Item{sword, eraser}, gearSlot, 1)
	if err != nil || len(out.Items) != 1 || out.Items[0].Sockets[1] != (domain.ItemSocket{Made: true}) {
		t.Fatalf("outcome %+v, %v", out, err)
	}
}

/*
================
TestSocketCount

A row without a count of its own follows the later table's rule.
================
*/
func TestSocketCount(t *testing.T) {
	for _, tc := range []struct {
		name     string
		flags    uint16
		authored int
		want     int
	}{
		{"ITEM_CH_SWORD_05_A", wire.PackTypeFlags(3, 1, 6, 2), -1, 3},
		{"ITEM_CH_M_HEAVY_05_BA_A", wire.PackTypeFlags(3, 1, 1, 3), -1, 3},
		{"ITEM_CH_M_HEAVY_05_HA_A", wire.PackTypeFlags(3, 1, 1, 1), -1, 0},
		{"ITEM_CH_SWORD_01_A_DEF", wire.PackTypeFlags(3, 1, 6, 2), -1, 0},
		{"ITEM_FORT_FORTRESS_HAMMER_06", wire.PackTypeFlags(3, 1, 6, 16), -1, 0},
		{"ITEM_EU_SWORD_12_A", wire.PackTypeFlags(3, 1, 6, 2), 0, 0},
		{"ITEM_CH_SHIELD_11_A", wire.PackTypeFlags(3, 1, 4, 1), 3, 3},
		{"ITEM_CH_NECKLACE_05_A", wire.PackTypeFlags(3, 1, 5, 1), -1, 0},
	} {
		if got := socketCount(Reference{Name: tc.name, Flags: tc.flags, SocketCount: tc.authored}); got != tc.want {
			t.Errorf("%s: %d sockets, want %d", tc.name, got, tc.want)
		}
	}
}

/*
================
TestSocketRules
================
*/
func TestSocketRules(t *testing.T) {
	c, item := socketCatalog(t)
	if got := c.Sockets.Stones[testWeaponStone].Skills; len(got) != 3 || got[2] != testSkillID(testWeaponStone, 3) {
		t.Errorf("the stone's skills = %v", got)
	}
	noSkill := func(string) (uint32, bool) { return 0, false }
	if _, err := c.LoadSocketRules(noSkill); err == nil {
		t.Error("stones whose skills are missing were accepted")
	}
	c.Sockets = nil
	if _, err := c.MakeSocket([]inventory.Item{item(testSword, gearSlot, 1)}, gearSlot, 0); !errors.Is(err, SocketErrSlot) {
		t.Errorf("switch off: %v", err)
	}
	if _, err := (&Catalog{Items: map[string]Reference{}}).LoadSocketRules(testStoneSkill); err == nil {
		t.Error("tables without sockets were accepted")
	}
}
