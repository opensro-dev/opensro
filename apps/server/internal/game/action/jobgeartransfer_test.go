/*
===========================================================================

jobgeartransfer_test.go - putting job gear on and taking it off

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const (
	gearRingAt     = 21
	gearSecondAt   = 22
	gearHatAt      = 23
	gearThiefHatAt = 24
	gearSwordAt    = 20
	gearHatSlot    = 0
	gearRingSlot   = 9
	gearLevel      = 3
)

/*
================
jobGearRuntime

A hunter of job level 3 with two rings and a hat of the hunters' gear and a
hat of the thieves', all asking for that level.
================
*/
func jobGearRuntime() (*Runtime, *enterworld.Character) {
	c := testCharacter()
	c.Job = domain.CharacterJob{Type: domain.JobHunter, Grade: gearLevel, Alias: "Hunter"}
	items := testItems()
	add := func(slot int64, code string, place int64) {
		ref := &enterworld.ItemRef{RefObjID: uint32(9200 + slot), Codename: code, TypeIDs: [4]int64{3, 1, 8, place}, Country: 3, RequiredSex: 2,
			ReqQuadTypes: [4]int64{4, -1, -1, -1}, ReqQuadValues: [4]int64{50}, Combat: &enterworld.ItemCombatRef{}}
		items[code] = ref
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: slot, RefObjID: ref.RefObjID, Codename: code,
			TypeFlags: ref.TypeFlags(), VarianceBits: "7", StackCount: 1})
	}
	add(gearRingAt, "RING", 10)
	add(gearSecondAt, "SECOND_RING", 10)
	add(gearHatAt, "HAT", 1)
	add(gearThiefHatAt, "THIEF_HAT", 11)
	rt, _ := newTestRuntime(c, items)
	rt.JobGear = true
	return rt, c
}

/*
================
gearIn

The codename worn in slot, or none.
================
*/
func gearIn(c *enterworld.Character, slot int64) string {
	for _, row := range c.WornJobGear() {
		if row.Slot == slot {
			return row.Codename
		}
	}
	return ""
}

/*
================
TestJobGearGoesOnAndOff

The body survives the round trip, a worn ring changes places with the new
one, and each answer carries the owner's stats.
================
*/
func TestJobGearGoesOnAndOff(t *testing.T) {
	rt, c := jobGearRuntime()
	bag := len(c.MissionInventory)
	move := func(kind, source, slot uint8, answer ...byte) {
		t.Helper()
		out := rt.HandleItemMove(testDivision, c, []byte{kind, source, slot})
		if len(out.Frames) != 2 || !bytes.Equal(out.Frames[0].Payload, answer) || out.Frames[1].Opcode != wire.OpBaseStats || len(out.Broadcast) != 0 {
			t.Fatalf("move %#x %d->%d: %+v", kind, source, slot, out)
		}
	}
	move(wire.MoveTypePlayerToJobGear, gearRingAt, gearRingSlot, 1, 0x2F, gearRingAt, gearRingSlot, 1, 0, 0)
	move(wire.MoveTypePlayerToJobGear, gearSecondAt, gearRingSlot, 1, 0x2F, gearSecondAt, gearRingSlot, 1, 0, 0)
	if row, ok := inventoryRowAt(c, gearSecondAt); !ok || row.Codename != "RING" || gearIn(c, gearRingSlot) != "SECOND_RING" {
		t.Fatalf("the rings did not change places: %+v / %+v", c.MissionInventory, c.WornJobGear())
	}
	move(wire.MoveTypePlayerToJobGear, gearSecondAt, gearRingSlot+1, 1, 0x2F, gearSecondAt, gearRingSlot+1, 1, 0, 0)
	if len(c.WornJobGear()) != 2 || len(c.MissionInventory) != bag-2 {
		t.Fatalf("two rings: %+v", c.WornJobGear())
	}
	// Off goes to the first free place, whatever place was asked, on a
	// server that turned the gear off too.
	if !rt.statCatalogs().JobGear {
		t.Error("worn gear is not counted")
	}
	rt.JobGear = false
	if rt.statCatalogs().JobGear {
		t.Error("worn gear is counted with the switch off")
	}
	move(wire.MoveTypeJobGearToPlayer, gearRingSlot, gearRingAt, 1, 0x30, gearRingSlot, 13, 1, 0, 0)
	row, ok := inventoryRowAt(c, 13)
	if !ok || row.Codename != "SECOND_RING" || row.VarianceBits != "7" {
		t.Fatalf("the ring came back as %+v", row)
	}
	move(wire.MoveTypeJobGearToPlayer, gearRingSlot+1, 13, 1, 0x30, gearRingSlot+1, 14, 1, 0, 0)
	if c.JobGear != nil {
		t.Fatalf("an empty bag is kept: %+v", *c.JobGear)
	}
}

/*
================
TestJobGearRefusals

A refused move leaves both bags as they were.
================
*/
func TestJobGearRefusals(t *testing.T) {
	wear := func(source, slot uint8) []byte { return []byte{wire.MoveTypePlayerToJobGear, source, slot} }
	for name, test := range map[string]struct {
		change func(*Runtime, *enterworld.Character)
		move   []byte
		code   uint8
	}{
		"switched off":      {func(rt *Runtime, _ *enterworld.Character) { rt.JobGear = false }, wear(gearHatAt, gearHatSlot), wire.ErrCodeInvalidRequest},
		"another slot":      {nil, wear(gearHatAt, 1), wire.ErrCodeInvalidRequest},
		"past the bag":      {nil, wear(gearRingAt, 11), wire.ErrCodeInvalidRequest},
		"no job gear":       {nil, wear(gearSwordAt, 6), wire.ErrCodeInvalidRequest},
		"nothing there":     {nil, wear(40, gearHatSlot), wire.ErrCodeInvalidRequest},
		"nothing worn":      {nil, []byte{wire.MoveTypeJobGearToPlayer, 3, 40}, wire.ErrCodeInvalidRequest},
		"a thief's piece":   {nil, wear(gearThiefHatAt, gearHatSlot), jobWearErrNoJob},
		"without a job":     {func(_ *Runtime, c *enterworld.Character) { c.Job = domain.CharacterJob{} }, wear(gearHatAt, gearHatSlot), jobWearErrNoJob},
		"a low job level":   {func(_ *Runtime, c *enterworld.Character) { c.Job.Grade = gearLevel - 1 }, wear(gearHatAt, gearHatSlot), jobWearErrGradeLimit},
		"off to a full bag": {fillJobGearBag, []byte{wire.MoveTypeJobGearToPlayer, 5, 40}, wire.ErrCodeStorageFull},
	} {
		t.Run(name, func(t *testing.T) {
			rt, c := jobGearRuntime()
			if test.change != nil {
				test.change(rt, c)
			}
			bag, worn := len(c.MissionInventory), len(c.WornJobGear())
			out := rt.HandleItemMove(testDivision, c, test.move)
			if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, []byte{2, test.code}) {
				t.Fatalf("answered %+v, want refusal %#x", out.Frames, test.code)
			}
			if len(c.MissionInventory) != bag || len(c.WornJobGear()) != worn {
				t.Fatal("the refused move changed a bag")
			}
		})
	}
}

/*
================
fillJobGearBag

A worn pair of shoes and no free place.
================
*/
func fillJobGearBag(_ *Runtime, c *enterworld.Character) {
	c.WearJobGear([]enterworld.InventoryRow{{Slot: 5, RefObjID: 1, Codename: "SHOES", TypeFlags: wire.PackTypeFlags(3, 1, 8, 6), StackCount: 1}})
	c.MissionInventory = nil
	for slot := inventory.EquipmentSlotEnd; slot < inventory.BagEnd(c); slot++ {
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: int64(slot), RefObjID: 1, TypeFlags: 0x6c, StackCount: 1})
	}
}

/*
================
TestJobStaysWhileItsGearIsWorn
================
*/
func TestJobStaysWhileItsGearIsWorn(t *testing.T) {
	rt, _, c := jobFixture(t)
	c.Job = domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"}
	c.WearJobGear([]enterworld.InventoryRow{{Slot: 0, RefObjID: 1, Codename: "HAT", TypeFlags: wire.PackTypeFlags(3, 1, 8, 1), StackCount: 1}})
	leave := wire.NewWriter(4).U32(jobTestNpc).Payload()
	if out := rt.HandleJobWithdraw(testDivision, c, leave); !bytes.Equal(out.Frames[0].Payload, []byte{2, jobErrWearing}) || c.Job.Type != domain.JobTrader {
		t.Fatalf("left with the gear on: %x", out.Frames[0].Payload)
	}
	c.WearJobGear(nil)
	if out := rt.HandleJobWithdraw(testDivision, c, leave); !bytes.Equal(out.Frames[0].Payload, []byte{1}) {
		t.Fatalf("could not leave: %x", out.Frames[0].Payload)
	}
}

/*
================
TestCraftedGearRollsItsStats

A new piece has rolled stats; what the bag already held keeps its own.
================
*/
func TestCraftedGearRollsItsStats(t *testing.T) {
	rt, c := jobGearRuntime()
	rt.DropRoll = func() (uint32, error) { return 32767, nil }
	items := invItemsFromBag(c)
	if err := rt.rollCraftedGear(alchemy.CraftOutcome{Items: items, Made: []uint8{gearRingAt}}); err != nil {
		t.Fatal(err)
	}
	for _, item := range items {
		want := uint64(7)
		if item.Slot == gearRingAt {
			want = 31 | 31<<5
		}
		if item.Slot != gearSwordAt && item.VarianceBits != want {
			t.Errorf("%s rolled %d, want %d", item.Codename, item.VarianceBits, want)
		}
	}
}
