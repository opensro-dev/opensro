/*
===========================================================================

alchemy_audit_test.go - the attempt record: every result once, no refusal

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
notedAttempts

A runtime at a 2% table whose rolls are given, and what it notes.
================
*/
func notedAttempts(t *testing.T, plus uint8, rolls []uint32, slots []byte) []domain.AlchemyAttempt {
	t.Helper()
	rt, character := alchemyRuntime()
	rates, err := alchemy.ParseReinforceRates("2")
	if err != nil {
		t.Fatal(err)
	}
	rt.Alchemy.Rates = rates
	rt.AlchemyRoll = func() (uint32, error) {
		n := rolls[0]
		rolls = rolls[1:]
		return n, nil
	}
	character.MissionInventory[0].Plus = int64(plus)
	var noted []domain.AlchemyAttempt
	rt.NoteAlchemyInDoor = func(c *domain.Character, attempt domain.AlchemyAttempt) {
		if c != character {
			t.Fatal("noted on another character")
		}
		noted = append(noted, attempt)
	}
	rt.HandleAlchemyReinforce(testDivision, character, slots)
	return noted
}

/*
================
TestAlchemyAttemptIsNotedOnce
================
*/
func TestAlchemyAttemptIsNotedOnce(t *testing.T) {
	const weapon = "ITEM_CH_SWORD_01_A_RARE"
	want := domain.AlchemyAttempt{Kind: domain.AlchemyReinforce, Item: weapon, Material: "elixir", Chance: 2}
	for _, tc := range []struct {
		from, to uint8
		rolls    []uint32
		result   string
	}{
		{0, 1, []uint32{1}, domain.AlchemySuccess},
		// The first value past the chance fails, and a safe plus resets.
		{3, 0, []uint32{2}, domain.AlchemyFail},
		{alchemy.ReinforceRiskPlus, 0, []uint32{99, 0}, domain.AlchemyDestroyed},
	} {
		want.PlusFrom, want.PlusTo, want.Result = tc.from, tc.to, tc.result
		got := notedAttempts(t, tc.from, tc.rolls, []byte{2, 20, 21})
		if len(got) != 1 || got[0] != want {
			t.Errorf("%s: noted %+v, want one %+v", tc.result, got, want)
		}
	}
	if got := notedAttempts(t, 0, nil, []byte{2, 20, 22}); len(got) != 0 {
		t.Errorf("a refused request was noted: %+v", got)
	}
}

/*
================
TestAlchemyAttemptNamesTheCubesElixir

A Magic Cube holding its last elixir, beside a powder: the record names
the elixir that was spent, never the cube, which stays in the bag.
================
*/
func TestAlchemyAttemptNamesTheCubesElixir(t *testing.T) {
	rt, character := alchemyRuntime()
	weapon := character.MissionInventory[0]
	elixirFlags, powderFlags := wire.PackTypeFlags(3, 3, 10, 1), wire.PackTypeFlags(3, 3, 10, 2)
	cubeFlags := wire.PackTypeFlags(3, 2, 3, 1)
	rt.Alchemy.MagicCube = true
	degree := rt.Alchemy.Items[weapon.Codename].Degree()
	rt.Alchemy.Items["cube"] = alchemy.Reference{ID: 3, Name: "cube", Flags: cubeFlags}
	rt.Alchemy.Items["powder"] = alchemy.Reference{ID: 4, Name: "powder", Flags: powderFlags, Params: [5]uint32{uint32(degree)}}
	elixir := enterworld.InventoryRow{Slot: 0, RefObjID: 2, Codename: "elixir", TypeFlags: elixirFlags, StackCount: 1}
	character.MissionInventory = append(character.MissionInventory[:1],
		enterworld.InventoryRow{Slot: 21, RefObjID: 3, Codename: "cube", TypeFlags: cubeFlags, StackCount: 1, Data: 1,
			LinkedStorage: &domain.COSContainer{Capacity: 10, Rows: []domain.InventoryRow{elixir}}},
		enterworld.InventoryRow{Slot: 22, RefObjID: 4, Codename: "powder", TypeFlags: powderFlags, StackCount: 1})
	var noted []domain.AlchemyAttempt
	rt.NoteAlchemyInDoor = func(_ *domain.Character, attempt domain.AlchemyAttempt) { noted = append(noted, attempt) }
	rt.HandleAlchemyReinforce(testDivision, character, []byte{3, 20, 21, 22})
	if len(noted) != 1 || noted[0].Material != "elixir+powder" {
		t.Fatalf("noted %+v, want one attempt with elixir+powder", noted)
	}
}

/*
================
TestAlchemyResultNames
================
*/
func TestAlchemyResultNames(t *testing.T) {
	for want, outcome := range map[string]alchemy.Outcome{
		domain.AlchemySuccess:       {Success: true},
		domain.AlchemyFail:          {},
		domain.AlchemyDestroyed:     {Destroyed: true},
		domain.AlchemyImmortalSaved: {ImmortalSaved: true},
		domain.AlchemyProofSaved:    {ProofSaved: true},
	} {
		if got := alchemyResult(outcome); got != want {
			t.Errorf("%+v is %q, want %q", outcome, got, want)
		}
	}
}

/*
================
TestAlchemyMaterialsNameEverySlot
================
*/
func TestAlchemyMaterialsNameEverySlot(t *testing.T) {
	bag := []inventory.Item{{Slot: 20, Codename: "weapon"}, {Slot: 21, Codename: "elixir"}, {Slot: 22, Codename: "powder"}}
	if got := alchemyMaterials(bag, []uint8{20, 21, 22}, 20, nil); got != "elixir+powder" {
		t.Fatalf("materials %q", got)
	}
	if alchemyKind(alchemy.OpStoneResult) != domain.AlchemyStone {
		t.Fatal("a stone is not a reinforcement")
	}
}
