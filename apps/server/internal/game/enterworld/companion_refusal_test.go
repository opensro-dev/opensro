/*
===========================================================================

companion_refusal_test.go - a refused companion restore names its record

The player enters without such a companion; the log line is the only place
that says which one failed and which check (#4019).

===========================================================================
*/
package enterworld

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/item/wire"
)

const (
	// One byte past the u16 length of a trade good's owner name.
	tradeOwnerTooLong = 65536
	// The trade-goods band, whose body carries that name.
	tradeGoodsTypeFlags = 0x46c
)

/*
================
TestCompanionRefusalNamesTheMovedID

A fox stored under an id the catalogue moved (50853, now 51295) is
refused with both ids named; an unknown codename and a GID held twice
name their own check.
================
*/
func TestCompanionRefusalNamesTheMovedID(t *testing.T) {
	t.Parallel()

	fox := &CharacterCOS{RefObjID: 50853, Codename: "COS_P_FOX_001", GID: 7}
	moved := &CharacterRef{RefObjID: 51295, Codename: "COS_P_FOX_001", TidWord: 3 << 11}
	cases := []struct {
		name   string
		ref    *CharacterRef
		cos    *CharacterCOS
		unique bool
		want   []string
	}{
		{"moved id", moved, fox, true, []string{"stored id 50853", "catalogue id 51295"}},
		{"unknown codename", nil, fox, true, []string{"not in the catalogue"}},
		{"gid held twice", moved, &CharacterCOS{RefObjID: 51295, Codename: "COS_P_FOX_001", GID: 7}, false, []string{"held by another"}},
	}
	for _, c := range cases {
		err := companionRefusal(c.cos, c.ref, 7, true, c.unique)
		for _, want := range c.want {
			if err == nil || !strings.Contains(err.Error(), want) {
				t.Fatalf("%s: %v does not name %q", c.name, err, want)
			}
		}
	}
}

/*
================
TestUnknownCompanionLeavesTheOwnerPlayable

The entry of an owner whose summoned companion the catalogue lost used to be
refused, every time.
================
*/
func TestUnknownCompanionLeavesTheOwnerPlayable(t *testing.T) {
	t.Parallel()

	lost := &CharacterCOS{RefObjID: 50853, Codename: "COS_P_FOX_001", GID: 7, CurrentHP: 1, Summoned: true, Mounted: true}
	character := &Character{ID: 3, Name: "owner", ActiveCOS: lost}
	entry := &LocalPlayerEntry{StartProfile: StartProfileForRaceProfile()}
	packets := buildBootstrapPackets(&Deps{Items: cosBootstrapRefSource{}}, "global-official", character, entry, nil, ObjectIDForCharacter(character))
	finalized := false
	for _, packet := range packets {
		switch packet.NativeOpcode {
		case wire.OpCosRecordCreate, wire.OpCosRideState, OpcodeObjectListChunk:
			t.Fatalf("the lost companion was sent: %+v", packet)
		case OpcodeObjectListFinalize:
			finalized = true
		}
	}
	if !finalized {
		t.Fatal("the entry has no object list")
	}
}

/*
================
TestItemWithoutBodyLeavesTheBagPresentable
================
*/
func TestItemWithoutBodyLeavesTheBagPresentable(t *testing.T) {
	t.Parallel()

	tooLong := strings.Repeat("x", tradeOwnerTooLong)
	character := &Character{Name: "owner", MissionInventory: []InventoryRow{
		{Slot: 13, RefObjID: 5, TypeFlags: tradeGoodsTypeFlags, StackCount: 1, TradeOwner: tooLong},
		{Slot: 14, RefObjID: 5, TypeFlags: tradeGoodsTypeFlags, StackCount: 1, TradeOwner: "seller"},
	}}
	if rows := presentableItems("global-official", character); len(rows) != 1 || rows[0].Slot != 14 {
		t.Fatalf("presentable rows = %+v, want only slot 14", rows)
	}
	if len(character.MissionInventory) != 2 {
		t.Fatal("the saved bag lost a row")
	}
}
