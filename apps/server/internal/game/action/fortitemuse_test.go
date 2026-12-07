/*
===========================================================================

fortitemuse_test.go - a siege world refuses the quest and 3/3/15 items

In every shipped fortress world a quest item and a 3/3/15 item answer
0x18F3 and spend nothing; the same quest item still runs in the field.

===========================================================================
*/

package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
fortItemRuntime

A runtime whose character holds two of a 3/3/tid3/0 item in slot 21,
standing in the given world (0 for the field). The quest hook admits
every use and counts its calls.
================
*/
func fortItemRuntime(t *testing.T, tid3 uint8, world instance.DefinitionID) (*Runtime, *enterworld.Character, *int) {
	t.Helper()
	character := testCharacter()
	flags := wire.PackTypeFlags(3, 3, tid3, 0)
	character.MissionInventory = append(character.MissionInventory, enterworld.InventoryRow{
		Slot: 21, RefObjID: 9001, Codename: "ITEM_TEST_FORT_ITEM", TypeFlags: flags, VarianceBits: "0", StackCount: 2,
	})
	if world != 0 {
		packed := uint32(instance.Pack(world, 1))
		if character.World == nil {
			character.World = &domain.CharacterWorld{}
		}
		character.World.PackedInstance = &packed
	}
	items := testItems()
	items["ITEM_TEST_FORT_ITEM"] = &enterworld.ItemRef{RefObjID: 9001, Codename: "ITEM_TEST_FORT_ITEM",
		TypeIDs: [4]int64{3, 3, int64(tid3), 0}, NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 50, "canUse": 1})}
	rt, _ := newTestRuntime(character, items)
	calls := 0
	rt.UseQuestItem = func(*enterworld.Character, string, simulation.Spawn, int64) ([]wire.Frame, bool) {
		calls++
		return nil, true
	}
	return rt, character, &calls
}

/*
================
fortItemUse
================
*/
func fortItemUse(rt *Runtime, c *enterworld.Character, tid3 uint8) OpResult {
	flags := wire.PackTypeFlags(3, 3, tid3, 0)
	return rt.HandleItemUse(testDivision, c, []byte{21, byte(flags), byte(flags >> 8)})
}

/*
================
TestFortressWorldRefusesQuestAndClass15Items
================
*/
func TestFortressWorldRefusesQuestAndClass15Items(t *testing.T) {
	for _, id := range fortressWorldIDs(t) {
		for _, tid3 := range []uint8{9, 15} {
			rt, c, calls := fortItemRuntime(t, tid3, id)
			out := fortItemUse(rt, c, tid3)
			if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, wire.EncodeItemUseError(errCodeFortItemUse)) {
				t.Fatalf("3/3/%d in fortress world %d answered %+v", tid3, id, out.Frames)
			}
			if *calls != 0 || c.MissionInventory[len(c.MissionInventory)-1].StackCount != 2 {
				t.Fatalf("3/3/%d in fortress world %d ran its hook or spent the item", tid3, id)
			}
		}
	}
}

/*
================
TestFieldKeepsTheQuestItemUse
================
*/
func TestFieldKeepsTheQuestItemUse(t *testing.T) {
	rt, c, calls := fortItemRuntime(t, 9, 0)
	fortItemUse(rt, c, 9)
	if *calls != 1 {
		t.Fatalf("the quest item in the field ran its hook %d times", *calls)
	}
}
