/*
===========================================================================

operator_restore_test.go - a lost unique row comes back exactly

The item row ledger keeps the row an operator removal loses; the restore
puts that row back, published and durable, and refuses a row the ledger
could not have written.

===========================================================================
*/
package action

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestOperatorRestoreItemBringsTheLostRowBack

The slot 20 Seal sword is removed; the ledger's copy of it, restored,
is the same item (plus, stats, blues) in a free slot, and survives an
authority restart.
================
*/
func TestOperatorRestoreItemBringsTheLostRowBack(t *testing.T) {
	d := openDoorRuntime(t, t.TempDir(), testCharacter())
	var sent []wire.Frame
	d.rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) { sent = append(sent, frames...) }
	if _, err := d.rt.OperatorRemoveItem(testDivision, d.character.Name, 20); err != nil {
		t.Fatal(err)
	}
	lost, err := d.authority.LostItemRows(d.character.ID, 0)
	if err != nil || len(lost) != 1 || lost[0].Door != "operator-remove-item" {
		t.Fatalf("lost rows %+v (%v)", lost, err)
	}
	var row domain.InventoryRow
	if err := json.Unmarshal([]byte(lost[0].Row), &row); err != nil {
		t.Fatal(err)
	}
	sent = nil
	slot, err := d.rt.OperatorRestoreItem(testDivision, d.character.Name, row)
	if err != nil {
		t.Fatal(err)
	}
	if len(sent) == 0 {
		t.Fatal("the restore published no receipt")
	}
	rows := d.character.Snapshot().MissionInventory
	i := slices.IndexFunc(rows, func(r enterworld.InventoryRow) bool { return r.Slot == int64(slot) })
	if i < 0 || rows[i].Codename != row.Codename || rows[i].Plus != row.Plus ||
		rows[i].VarianceBits != row.VarianceBits || !slices.Equal(rows[i].MagicOptions, row.MagicOptions) {
		t.Fatalf("restored slot %d of %+v, want %+v", slot, rows, row)
	}
	if got := d.reboot(t).character.MissionInventory; !reflect.DeepEqual(rows, got) {
		t.Fatal("the restored row did not survive an authority restart")
	}
}

/*
================
TestOperatorRestoreItemRefuses

A plain +0 row, a stack, and a row whose codename names another
reference change nothing.
================
*/
func TestOperatorRestoreItemRefuses(t *testing.T) {
	seal := enterworld.InventoryRow{RefObjID: 11459, Codename: "ITEM_CH_SWORD_01_A_RARE", StackCount: 1, Plus: 3}
	plain := enterworld.InventoryRow{RefObjID: 11459, Codename: "ITEM_CH_SWORD_01_A", StackCount: 1}
	stack := seal
	stack.StackCount = 2
	wrongRef := seal
	wrongRef.RefObjID = 1
	for name, row := range map[string]enterworld.InventoryRow{"plain": plain, "stack": stack, "wrong-ref": wrongRef} {
		t.Run(name, func(t *testing.T) {
			c := testCharacter()
			rt, _ := newTestRuntime(c, testItems())
			before := c.Snapshot()
			rt.PushCharacterFrames = func(string, string, []wire.Frame) { t.Fatal("a refused restore published") }
			if _, err := rt.OperatorRestoreItem(testDivision, c.Name, row); err == nil {
				t.Fatal("restore accepted")
			}
			if !reflect.DeepEqual(before, c.Snapshot()) {
				t.Fatal("a refused restore changed the character")
			}
		})
	}
}
