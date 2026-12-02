/*
===========================================================================

operator_remove_test.go - one named bag row removed, published and durable

===========================================================================
*/
package action

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestOperatorRemoveItemPersistsAndPublishes
================
*/
func TestOperatorRemoveItemPersistsAndPublishes(t *testing.T) {
	d := openDoorRuntime(t, t.TempDir(), testCharacter())
	var sent []wire.Frame
	d.rt.PushCharacterFrames = func(division, name string, frames []wire.Frame) {
		if division != testDivision || name != d.character.Name {
			t.Fatal("receipt sent to another character")
		}
		sent = append(sent, frames...)
	}
	removed, err := d.rt.OperatorRemoveItem(testDivision, d.character.Name, 20)
	if err != nil {
		t.Fatal(err)
	}
	if removed.Codename != "ITEM_CH_SWORD_01_A_RARE" || removed.Slot != 20 {
		t.Fatalf("removed %+v, want the slot 20 sword", removed)
	}
	if len(sent) == 0 {
		t.Fatal("removal published no receipt")
	}
	rows := d.character.Snapshot().MissionInventory
	for _, row := range rows {
		if row.Slot == 20 {
			t.Fatalf("slot 20 still occupied: %+v", rows)
		}
	}
	if health := d.authority.Health(); health.FailedWrites != 0 {
		t.Fatalf("storage: %+v", health)
	}
	if got := d.reboot(t).character.MissionInventory; !reflect.DeepEqual(rows, got) {
		t.Fatal("inventory did not survive authority restart")
	}
}

/*
================
TestOperatorRemoveItemRefuses
================
*/
func TestOperatorRemoveItemRefuses(t *testing.T) {
	for _, mode := range []string{"empty", "equipped", "missing"} {
		t.Run(mode, func(t *testing.T) {
			c := testCharacter()
			rt, _ := newTestRuntime(c, testItems())
			name, slot := c.Name, uint8(21)
			switch mode {
			case "equipped":
				c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
					Slot: 1, RefObjID: 11459, Codename: "ITEM_CH_SWORD_01_A_RARE", StackCount: 1})
				slot = 1
			case "missing":
				name = "missing"
			}
			before := c.Snapshot()
			rt.PushCharacterFrames = func(string, string, []wire.Frame) { t.Fatal("refused removal published") }
			if _, err := rt.OperatorRemoveItem(testDivision, name, slot); err == nil {
				t.Fatal("invalid removal accepted")
			}
			if !reflect.DeepEqual(before, c.Snapshot()) {
				t.Fatal("refused removal changed character")
			}
		})
	}
}

/*
================
TestOperatorRemoveItemRefusesExchange
================
*/
func TestOperatorRemoveItemRefusesExchange(t *testing.T) {
	rt, a, b, pushed := exchangeFixture(t)
	rt.HandleExchangeRequest(testDivision, a, wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(b)).Payload())
	rt.ExchangeConsent().ApplyConsent(nil, testDivision, b, 1, 1)
	before := a.Snapshot()
	count := len(pushed[a.Name])
	if _, err := rt.OperatorRemoveItem(testDivision, a.Name, 20); err == nil {
		t.Fatal("exchange inventory changed")
	}
	if !reflect.DeepEqual(before, a.Snapshot()) || len(pushed[a.Name]) != count {
		t.Fatal("refused removal changed inventory or sent receipts")
	}
}

/*
================
TestOperatorRemoveItemRefusesStall
================
*/
func TestOperatorRemoveItemRefusesStall(t *testing.T) {
	rt, owner, _, _ := stallFixture(t)
	result := rt.HandleStallCreate(testDivision, owner, wire.NewWriter(16).WStr("Inspection").Payload())
	if len(result.Frames) == 0 || result.Frames[0].Payload[0] != 1 {
		t.Fatal("stall was not created")
	}
	before := owner.Snapshot()
	if _, err := rt.OperatorRemoveItem(testDivision, owner.Name, 20); err == nil {
		t.Fatal("stall inventory changed")
	}
	if !reflect.DeepEqual(before, owner.Snapshot()) {
		t.Fatal("refused removal changed character")
	}
}
