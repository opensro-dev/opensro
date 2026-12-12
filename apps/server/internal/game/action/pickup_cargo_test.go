/*
===========================================================================

pickup_cargo_test.go - pickup cargo regression and scoped recovery

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"reflect"
	"testing"
	"time"
)

/*
================
TestPickupCargoRepairAndNoRecapture
================
*/
func TestPickupCargoRepairAndNoRecapture(t *testing.T) {
	c := testCharacter()
	const code = "ITEM_ETC_TRADE_CH_01"
	items := testItems()
	items[code] = &enterworld.ItemRef{RefObjID: 2147, Codename: code, TypeIDs: [4]int64{3, 3, 8, 1}}
	refs := testCosSource(items)
	ref := &enterworld.CharacterRef{RefObjID: 41811, Codename: "COS_P_CHARMANDER", TidWord: 0x21c6, RunSpeed: 100}
	refs.characters[ref.Codename] = ref
	rt, _ := newTestRuntime(c, refs)
	rt.Now = func() time.Time { return time.UnixMilli(1000) }
	gid, _ := enterworld.CosObjectIDForCharacter(c)
	other := c.MissionInventory[0]
	other.Slot = 43
	row := domain.InventoryRow{Slot: 0, RefObjID: 2147, Codename: code, TypeFlags: 3180, StackCount: 40}
	pet := &domain.CharacterCOS{Codename: ref.Codename, GID: gid, RefObjID: ref.RefObjID, CurrentHP: 100, Summoned: true, Container: &domain.COSContainer{Capacity: 140, Rows: []domain.InventoryRow{other, row}}}
	c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: 43, Codename: "SCROLL", Summon: pet})
	plan := PickupCargoRepair{Division: testDivision, Character: c.ID, Scroll: "SCROLL", Pet: ref.Codename, Rows: []domain.InventoryRow{row}}
	plan.Rows[0].StackCount--
	if rt.RepairPickupCargo(testDivision, c, plan) {
		t.Fatal("changed stack")
	}
	plan.Rows[0] = row
	ref.TidWord = 0x11c6
	if rt.RepairPickupCargo(testDivision, c, plan) {
		t.Fatal("transport")
	}
	ref.TidWord = 0x21c6
	if !rt.RepairPickupCargo(testDivision, c, plan) || rt.RepairPickupCargo(testDivision, c, plan) || !reflect.DeepEqual(pet.Container.Rows, []domain.InventoryRow{other}) {
		t.Fatal("lost unrelated rows or repeated")
	}
	pet.Container.Rows = []domain.InventoryRow{row}
	c.MissionInventory = c.MissionInventory[:len(c.MissionInventory)-1]
	c.ActiveCOS = pet
	rt.ConstrainMovement = func(_ string, from, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) { return to, nil }
	rt.BindPetSession(testDivision, c, 1)
	rt.TickHook()(1000)
	send := func(q wire.ItemMoveRequest) OpResult {
		p, err := q.Encode()
		if err != nil {
			t.Fatal(err)
		}
		return rt.HandleItemMove(testDivision, c, p)
	}
	send(wire.ItemMoveRequest{MovementType: wire.MoveTypeCosDrop, CosGID: gid, SourceSlot: 0})
	ground := rt.Ground.All(testDivision)
	if len(ground) != 1 {
		t.Fatal("could not drop")
	}
	res := send(wire.ItemMoveRequest{MovementType: wire.MoveTypeCosPickup, CosGID: gid, GroundGID: ground[0].Gid})
	if len(res.Frames) == 0 || res.Frames[0].Payload[0] != 2 || len(pet.Container.Rows) != 0 || len(rt.Ground.All(testDivision)) != 1 {
		t.Fatal("collected freight")
	}
}
