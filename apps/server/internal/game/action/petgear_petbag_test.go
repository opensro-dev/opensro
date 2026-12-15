/*
===========================================================================

petgear_petbag_test.go - attack-pet gear is a carry item, not a quest item

The port's pet gear rows (collar, harness, charm; SRO_ATTACK_PET_EXPANSION)
are cloned from a 3/3/9 ETC row, the native quest class. They must still
behave as plain carry items: a pick pet keeps one it picks up in its own
bag, and the owner may drag one into a companion's bag
(BR-261215-2339-1870).

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// petGearTestCodename and petGearTestRef are the first collar's
	// published identity (scripts/data/published-identities.json).
	petGearTestCodename        = "ITEM_COS_PET_COLLAR_01"
	petGearTestRef      uint32 = 30101
)

/*
================
petGearTestRefs

The test item references plus one collar row under its shipped type
IDs and trade bit (the 1.150 projection's row 30101), and the pick
pet's character reference.
================
*/
func petGearTestRefs() cosTestItemSource {
	items := testItems()
	items[petGearTestCodename] = &enterworld.ItemRef{RefObjID: petGearTestRef, Codename: petGearTestCodename, TypeIDs: [4]int64{3, 3, 9, 0},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"canTrade": 1})}
	refs := testCosSource(items)
	refs.characters["PET"] = &enterworld.CharacterRef{Codename: "PET", RefObjID: 9, TidWord: 0x21c6, RunSpeed: 100}
	return refs
}

/*
================
TestPickPetKeepsPetGearInItsBag

A collar the pick pet picks up lands in the pet's bag. Read as a quest
item, it went to the owner's bag instead.
================
*/
func TestPickPetKeepsPetGearInItsBag(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, petGearTestRefs())
	rt.Now = func() time.Time { return time.UnixMilli(1000) }
	gid, _ := enterworld.CosObjectIDForCharacter(c)
	c.ActiveCOS = &enterworld.CharacterCOS{GID: gid, RefObjID: 9, Codename: "PET", CurrentHP: 100, Summoned: true,
		Container: &domain.COSContainer{Capacity: 4}}
	rt.ConstrainMovement = func(_ string, from, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) { return to, nil }
	rt.BindPetSession(testDivision, c, 1)
	rt.TickHook()(1000)
	pose := rt.PetPresentation(testDivision, c.Name).World.Spawn
	bagBefore := len(c.MissionInventory)
	drop := rt.Ground.Add(testDivision, grounditem.Item{RefObjID: petGearTestRef, Codename: petGearTestCodename,
		TypeFlags: wire.PackTypeFlags(3, 3, 9, 0), StackCount: 1,
		Position: grounditem.Point{RegionID: pose.RegionID, X: float32(pose.X), Z: float32(pose.Z)}, Y: float32(pose.Y)})
	p, err := wire.ItemMoveRequest{MovementType: wire.MoveTypeCosPickup, CosGID: gid, GroundGID: drop.Gid}.Encode()
	if err != nil {
		t.Fatal(err)
	}
	rt.HandleItemMove(testDivision, c, p)
	rows := c.CompanionByGID(gid).Container.Rows
	if len(rows) != 1 || rows[0].RefObjID != petGearTestRef {
		t.Fatalf("pet bag holds %+v, want the collar", rows)
	}
	if len(c.MissionInventory) != bagBefore {
		t.Fatalf("the owner's bag grew from %d to %d rows", bagBefore, len(c.MissionInventory))
	}
}

/*
================
TestPlayerToCosPetGearAdmitted

A collar dragged from the bag into a companion's bag moves; a quest item
on the same type IDs is still refused (costransfer_quest_test.go).
================
*/
func TestPlayerToCosPetGearAdmitted(t *testing.T) {
	c := testCharacter()
	c.MissionInventory[0].RefObjID = petGearTestRef
	c.MissionInventory[0].Codename = petGearTestCodename
	c.MissionInventory[0].TypeFlags = wire.PackTypeFlags(3, 3, 9, 0)
	rt, _ := newTestRuntime(c, petGearTestRefs())
	gid, _ := enterworld.CosObjectIDForCharacter(c)
	c.ActiveCOS = &enterworld.CharacterCOS{GID: gid, RefObjID: 9, Codename: "PET", CurrentHP: 100, Summoned: true,
		Container: &domain.COSContainer{Capacity: 4}}
	payload, err := (wire.ItemMoveRequest{MovementType: wire.MoveTypePlayerToCos, CosGID: gid, SourceSlot: 20, DestSlot: 0}).Encode()
	if err != nil {
		t.Fatal(err)
	}
	got := rt.HandleItemMove(testDivision, c, payload)
	if len(got.Frames) == 0 || got.Frames[0].Opcode != wire.OpItemMoveResponse || got.Frames[0].Payload[0] != 1 {
		t.Fatalf("collar refused at the companion's bag: %+v", got.Frames)
	}
	rows := c.CompanionByGID(gid).Container.Rows
	if len(rows) != 1 || rows[0].RefObjID != petGearTestRef {
		t.Fatalf("companion bag holds %+v, want the collar", rows)
	}
}
