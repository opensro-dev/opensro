/*
===========================================================================

quest_drop_owner_test.go - a member's quest drop is not the party's

In a party that shares items, a member may take another's reserved drop,
but never a quest item one: the quest belongs to the member it dropped
for (report 1586047779946635418).

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// questDropRef is no pet gear row, so the type word alone decides.
const questDropRef = 3674

/*
================
memberDrop

One item reserved to owner, of the quest class (3/3/9) or a plain one.
================
*/
func memberDrop(codename string, quest bool, owner uint32) grounditem.Item {
	group := uint8(1)
	if quest {
		group = 9
	}
	return grounditem.Item{RefObjID: questDropRef, Codename: codename, TypeFlags: wire.PackTypeFlags(3, 3, group, 0), StackCount: 1, OwnerJID: owner}
}

/*
================
TestPartyMayNotTakeAMembersQuestDrop

By hand: the peer's quest drop is locked until its reservation ends. A
plain drop, the alchemy quest's items and the picker's own quest drop pass.
================
*/
func TestPartyMayNotTakeAMembersQuestDrop(t *testing.T) {
	for _, c := range []struct {
		name, codename string
		quest, own     bool
		locked         bool
	}{
		{name: "a member's quest item", codename: "ITEM_QSP_TEST", quest: true, locked: true},
		{name: "the picker's own quest item", codename: "ITEM_QSP_TEST", quest: true, own: true},
		{name: "a member's plain item", codename: "ITEM_ETC_TEST"},
		{name: "a member's alchemy quest item", codename: questAlchemyPrefix + "_1", quest: true},
	} {
		rt, clock, picker, peer, _ := sharedPickupFixture(t)
		owner := peer
		if c.own {
			owner = picker
		}
		drop := memberDrop(c.codename, c.quest, enterworld.ObjectIDForCharacter(owner))
		spawn := simulation.SeedWorldState(picker).Spawn
		drop.Position = grounditem.Point{RegionID: spawn.RegionID, X: float32(spawn.X), Z: float32(spawn.Z)}
		drop.Y, drop.DroppedAt = float32(spawn.Y), clock.Now()
		drop = rt.Ground.Add(testDivision, drop)
		result := rt.HandleTargetInteract(testDivision, picker, wire.TargetInteract{Gid: drop.Gid}.Encode())
		refusal := wire.EncodeItemMoveError(wire.ErrCodeLockedByOther)
		locked := len(result.Frames) > 0 && bytes.Equal(result.Frames[0].Payload, refusal)
		if locked != c.locked || locked != (rt.Ground.Count(testDivision) == 1) {
			t.Errorf("%s: locked %v with %d left on the ground, want locked %v", c.name, locked, rt.Ground.Count(testDivision), c.locked)
		}
	}
}

/*
================
TestPetMayNotTakeAMembersQuestDrop

A pickup pet follows its owner's rule: the peer's quest drop stays, and
the picker holds no quest item afterwards. Once public, anyone takes it.
================
*/
func TestPetMayNotTakeAMembersQuestDrop(t *testing.T) {
	rt, picker, peer, pet, heap := sharedPetFixture(t)
	bag := len(picker.MissionInventory)
	pick := func(owner uint32) {
		drop := heap(memberDrop("ITEM_QSP_TEST", true, owner))
		payload, err := wire.ItemMoveRequest{MovementType: wire.MoveTypeCosPickup, CosGID: pet, GroundGID: drop.Gid}.Encode()
		if err != nil {
			t.Fatal(err)
		}
		rt.HandleItemMove(testDivision, picker, payload)
	}
	pick(enterworld.ObjectIDForCharacter(peer))
	if left := rt.Ground.Count(testDivision); left != 1 || len(picker.MissionInventory) != bag || len(picker.ActiveCOS.Container.Rows) != 0 {
		t.Fatalf("the pet took a member's quest drop: %d left on the ground", left)
	}
	pick(0)
	if left := rt.Ground.Count(testDivision); left != 1 || len(picker.MissionInventory) != bag+1 {
		t.Fatalf("a public quest drop was refused: %d left on the ground", left)
	}
}
