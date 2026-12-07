/*
===========================================================================

questrewardroom_test.go - the finisher talk's reward room test

The room is empty places only: a granted item takes fresh stacks
(its count over its stack size, rounded up) once the hand-in's
removals leave the bag - never a merge into a partial stack.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
)

/*
================
fillBagExcept

Bag rows filling every bag place of c but free of them, under one
filler codename.
================
*/
func fillBagExcept(c *enterworld.Character, free int) []enterworld.InventoryRow {
	var rows []enterworld.InventoryRow
	for slot := inventory.EquipmentSlotEnd; int(slot) < int(inventory.BagEnd(c))-free; slot++ {
		rows = append(rows, enterworld.InventoryRow{Slot: int64(slot), Codename: "ITEM_FILLER", StackCount: 1})
	}
	return rows
}

func TestQuestRewardRoomCountsEmptyPlacesOnly(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	potion := []inventory.ItemAmount{{Codename: "ITEM_ETC_HP_POTION_01", Count: 1}}
	swords := func(count uint32) []inventory.ItemAmount {
		return []inventory.ItemAmount{{Codename: "ITEM_CH_SWORD_01_A_RARE", Count: count}}
	}
	// A full bag refuses, even with a partial stack of the granted
	// item already held: no merging into it.
	c.MissionInventory = fillBagExcept(c, 0)
	c.MissionInventory[0].Codename = "ITEM_ETC_HP_POTION_01"
	c.MissionInventory[0].StackCount = 20
	if rt.QuestRewardRoom(c, nil, potion) {
		t.Fatal("a full bag fitted a granted potion beside its partial stack")
	}
	if rt.QuestRewardRoom(c, nil, swords(1)) {
		t.Fatal("a full bag fitted a granted sword")
	}
	// Two free places take two single stacks, not three.
	c.MissionInventory = fillBagExcept(c, 2)
	if !rt.QuestRewardRoom(c, nil, swords(2)) {
		t.Fatal("two free places refused two swords")
	}
	if rt.QuestRewardRoom(c, nil, swords(3)) {
		t.Fatal("two free places fitted three swords")
	}
	// One free place takes a full stack of fifty, not fifty-one.
	c.MissionInventory = fillBagExcept(c, 1)
	fifty := []inventory.ItemAmount{{Codename: "ITEM_ETC_HP_POTION_01", Count: 50}}
	fiftyOne := []inventory.ItemAmount{{Codename: "ITEM_ETC_HP_POTION_01", Count: 51}}
	if !rt.QuestRewardRoom(c, nil, fifty) {
		t.Fatal("one free place refused a full potion stack")
	}
	if rt.QuestRewardRoom(c, nil, fiftyOne) {
		t.Fatal("one free place fitted two potion stacks")
	}
	// The hand-in's removals free their places first.
	c.MissionInventory = fillBagExcept(c, 0)
	c.MissionInventory[0].Codename = "ITEM_FILL_A"
	c.MissionInventory[1].Codename = "ITEM_FILL_A"
	consume := []inventory.ItemAmount{{Codename: "ITEM_FILL_A", Count: 2}}
	if !rt.QuestRewardRoom(c, consume, swords(2)) {
		t.Fatal("the removals did not free room for two swords")
	}
	if rt.QuestRewardRoom(c, consume, swords(3)) {
		t.Fatal("the removals freed room for three swords")
	}
	// What cannot be judged here is not a room failure: the hand-in
	// itself answers for an uncoverable removal or an unknown item.
	missing := []inventory.ItemAmount{{Codename: "ITEM_NOT_HELD", Count: 1}}
	if !rt.QuestRewardRoom(c, missing, nil) {
		t.Fatal("an uncoverable removal read as a room failure")
	}
	unknown := []inventory.ItemAmount{{Codename: "ITEM_UNKNOWN", Count: 1}}
	if !rt.QuestRewardRoom(c, nil, unknown) {
		t.Fatal("an unsizable grant read as a room failure")
	}
}
