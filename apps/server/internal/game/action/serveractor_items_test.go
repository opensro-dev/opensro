/*
===========================================================================

serveractor_items_test.go - an AI caravan actor's item use commits through
the tick's deferred door, not a commit of its own (#4587)

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const serverActorPotionCodename = "ITEM_ETC_HP_POTION_01"

/*
================
serverActorPotionCharacter

A runtime-only actor (the caravan AI's shape) carrying one HP potion row,
hurt so the potion has something to recover.
================
*/
func serverActorPotionCharacter() *enterworld.Character {
	character := testCharacter()
	character.RuntimeOnly = true
	currentHP := int64(40)
	currentMP := int64(80)
	character.CurrentHP = &currentHP
	character.CurrentMP = &currentMP
	character.MissionInventory = append(character.MissionInventory, enterworld.InventoryRow{
		Slot:         21,
		RefObjID:     3630,
		Codename:     serverActorPotionCodename,
		TypeFlags:    wire.PackTypeFlags(3, 3, 1, 1),
		VarianceBits: "0",
		StackCount:   2,
	})
	return character
}

/*
================
TestServerActorUseItemCommitsThroughTheTickDoor

The caravan AI runs on the simulation tick: the use's row must go through
the deferred door the tick batch flushes, never an immediate commit inside
the hook.
================
*/
func TestServerActorUseItemCommitsThroughTheTickDoor(t *testing.T) {
	character := serverActorPotionCharacter()
	rt, _ := newTestRuntime(character, testItems())
	deps := rt.deps.(*enterworld.Deps)
	immediate, deferred := 0, 0
	deps.UpdateCharacter = func(_ *enterworld.Character, label string, update func() bool) bool {
		if label == "item-use" {
			immediate++
		}
		return update()
	}
	deps.UpdateCharacterDeferred = func(_ *enterworld.Character, label string, update func() bool) bool {
		if label == "item-use" {
			deferred++
		}
		return update()
	}
	result := rt.ServerActorUseItem(testDivision, character.Name, serverActorPotionCodename)
	if !ItemUsed(result) {
		t.Fatalf("the potion was refused: %+v", result)
	}
	if deferred != 1 || immediate != 0 {
		t.Fatalf("item-use doors: deferred %d, immediate %d; want 1 deferred and none immediate", deferred, immediate)
	}
	if character.CurrentHP == nil || *character.CurrentHP != 65 {
		t.Fatalf("CurrentHP = %v, want the first-pulse 65", character.CurrentHP)
	}
}

/*
================
TestPlayerItemUseKeepsTheImmediateDoor

The same potion through the client door stays committed before the answer.
================
*/
func TestPlayerItemUseKeepsTheImmediateDoor(t *testing.T) {
	character := testCharacter()
	currentHP := int64(40)
	character.CurrentHP = &currentHP
	character.MissionInventory = append(character.MissionInventory, enterworld.InventoryRow{
		Slot:         21,
		RefObjID:     3630,
		Codename:     serverActorPotionCodename,
		TypeFlags:    wire.PackTypeFlags(3, 3, 1, 1),
		VarianceBits: "0",
		StackCount:   2,
	})
	rt, _ := newTestRuntime(character, testItems())
	deps := rt.deps.(*enterworld.Deps)
	immediate, deferred := 0, 0
	deps.UpdateCharacter = func(_ *enterworld.Character, label string, update func() bool) bool {
		if label == "item-use" {
			immediate++
		}
		return update()
	}
	deps.UpdateCharacterDeferred = func(_ *enterworld.Character, label string, update func() bool) bool {
		if label == "item-use" {
			deferred++
		}
		return update()
	}
	result := rt.HandleItemUse(testDivision, character, []byte{21, 0xEC, 0x08})
	if !ItemUsed(result) {
		t.Fatalf("the potion was refused: %+v", result)
	}
	if immediate != 1 || deferred != 0 {
		t.Fatalf("item-use doors: immediate %d, deferred %d; want 1 immediate and none deferred", immediate, deferred)
	}
}
