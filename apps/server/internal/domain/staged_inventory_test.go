/*
===========================================================================
staged_inventory_test.go - unchanged bags, pets and late edits in staged saves
===========================================================================
*/
package domain

import (
	"reflect"
	"strings"
	"testing"
)

/*
================
TestStagedInventoryLateChange
================
*/
func TestStagedInventoryLateChange(t *testing.T) {
	live := []InventoryRow{{Slot: 1, MagicOptions: []uint64{1}}, {Slot: 2, MagicOptions: []uint64{2}}}
	old := stagedInventoryRows(live, nil)
	if got := testing.AllocsPerRun(25, func() { stagedInventoryRows(live, old) }); got != 0 {
		t.Fatalf("unchanged inventory allocated %g times", got)
	}
	live[1].MagicOptions[0] = 3
	next := stagedInventoryRows(live, old)
	live[0].MagicOptions[0], live[1].MagicOptions[0] = 4, 5
	if next[0].MagicOptions[0] != 1 || next[1].MagicOptions[0] != 3 || old[1].MagicOptions[0] != 2 {
		t.Fatal("late edit lost the detached prefix or mutated an earlier stage")
	}
	short := stagedInventoryRows(next[:1], next)
	if len(short) != 1 || short[0].Slot != 1 {
		t.Fatal("shortened bag retained trailing rows")
	}
}

/*
================
BenchmarkUnchangedInventory
================
*/
func BenchmarkUnchangedInventory(b *testing.B) {
	rows := make([]InventoryRow, 120)
	previous := stagedInventoryRows(rows, nil)
	b.ReportAllocs()
	for b.Loop() {
		stagedInventoryRows(rows, previous)
	}
}

/*
================
walkingPetOwner

A populated record whose active pet and first pet scroll carry a bag of
magic-option rows, and its staged copy.
================
*/
func walkingPetOwner(bagRows int) (live, staged *Character) {
	live = clonePopulatedCharacter()
	for _, pet := range []*CharacterCOS{live.ActiveCOS, live.MissionInventory[0].Summon} {
		pet.Rentals = []COSRental{{ID: 1}}
		pet.TransportStand = cloneWorldSpawn(live.World.Spawn)
		pet.Fellow = &FellowLoadout{}
		pet.Container = &COSContainer{Capacity: uint8(bagRows)}
		for slot := range bagRows {
			pet.Container.Rows = append(pet.Container.Rows, InventoryRow{Slot: int64(slot), MagicOptions: []uint64{uint64(slot)}})
		}
	}
	return live, CloneCharacterStaged(live, nil)
}

/*
================
TestStagedPetSharesItsQuietBag

A pet that took a hit is a new copy around the bag, stand, rentals and
loadout of the last staged one; a row moved in its bag is copied alone.
The copy always reads as a full clone does, and shares nothing a later
write to the live pet could reach.
================
*/
func TestStagedPetSharesItsQuietBag(t *testing.T) {
	live, before := walkingPetOwner(4)
	pets := func(c *Character) map[string]*CharacterCOS {
		return map[string]*CharacterCOS{"active pet": c.ActiveCOS, "pet scroll": c.MissionInventory[0].Summon}
	}
	check := func(staged *Character) {
		t.Helper()
		if !reflect.DeepEqual(staged, CloneCharacter(live)) {
			t.Fatal("the staged copy differs from the full clone")
		}
		var shared []string
		sharedMutableNodes(reflect.ValueOf(live), reflect.ValueOf(staged), "Character", 0, &shared)
		if len(shared) > 0 {
			t.Fatalf("the staged copy shares mutable nodes with the record: %s", strings.Join(shared, ", "))
		}
	}

	for _, pet := range pets(live) {
		pet.CurrentHP = 77
	}
	hit := CloneCharacterStaged(live, before)
	check(hit)
	for name, pet := range pets(hit) {
		old := pets(before)[name]
		if pet == old || old.CurrentHP == 77 {
			t.Fatalf("%s: the hit reached the earlier staged copy", name)
		}
		if &pet.Container.Rows[0] != &old.Container.Rows[0] || &pet.Rentals[0] != &old.Rentals[0] ||
			pet.TransportStand != old.TransportStand || pet.Fellow != old.Fellow {
			t.Fatalf("%s: an unchanged child was copied again", name)
		}
	}

	for _, pet := range pets(live) {
		pet.Container.Rows[2].MagicOptions[0] = 99
	}
	moved := CloneCharacterStaged(live, hit)
	check(moved)
	for name, pet := range pets(moved) {
		old := pets(hit)[name]
		if old.Container.Rows[2].MagicOptions[0] == 99 || pet.Container.Rows[2].MagicOptions[0] != 99 {
			t.Fatalf("%s: the moved row reads wrong in one of the two copies", name)
		}
		if &pet.Container.Rows[1].MagicOptions[0] != &old.Container.Rows[1].MagicOptions[0] {
			t.Fatalf("%s: a quiet row of the bag was copied again", name)
		}
	}

	for _, pet := range pets(live) {
		pet.Container, pet.Rentals, pet.TransportStand, pet.Fellow = nil, nil, nil, nil
	}
	check(CloneCharacterStaged(live, moved))
}

/*
================
BenchmarkStagedPetHit

The staged copy of a player whose pet, with a full bag, took a hit.
================
*/
func BenchmarkStagedPetHit(b *testing.B) {
	live, staged := walkingPetOwner(100)
	b.ReportAllocs()
	for b.Loop() {
		live.MissionInventory[0].Summon.CurrentHP++
		staged = CloneCharacterStaged(live, staged)
	}
}

/*
================
moveField

Gives a record's field another value than its zero, whatever its type. A
type it does not know fails the test, so it is taught here.
================
*/
func moveField(t *testing.T, field reflect.Value, name string) {
	t.Helper()
	switch field.Kind() {
	case reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		field.SetUint(1)
	case reflect.Int32, reflect.Int64:
		field.SetInt(1)
	case reflect.Float32, reflect.Float64:
		field.SetFloat(1)
	case reflect.Bool:
		field.SetBool(true)
	case reflect.String:
		field.SetString("x")
	case reflect.Pointer:
		field.Set(reflect.New(field.Type().Elem()))
	case reflect.Slice:
		field.Set(reflect.MakeSlice(field.Type(), 1, 1))
	case reflect.Array:
		moveField(t, field.Index(field.Len()-1), name)
	case reflect.Struct:
		moveField(t, field.Field(field.NumField()-1), name)
	default:
		t.Fatalf("%s: no move for a %s", name, field.Kind())
	}
}

/*
================
TestPetEqualityAgreesWithDeepEqual

cosEqual and containerEqual answer as reflect.DeepEqual does for every
field moved by itself, read from the structs, so a field added later and
forgotten there fails here; then for what lies deeper: a bag's row, a
loadout's item, and nil against empty.
================
*/
func TestPetEqualityAgreesWithDeepEqual(t *testing.T) {
	petType, bagType := reflect.TypeFor[CharacterCOS](), reflect.TypeFor[COSContainer]()
	for i := range petType.NumField() {
		base, moved := &CharacterCOS{}, &CharacterCOS{}
		name := petType.Field(i).Name
		moveField(t, reflect.ValueOf(moved).Elem().Field(i), name)
		if cosEqual(base, moved) || cosEqual(moved, base) || !cosEqual(moved, CloneCOS(moved)) {
			t.Errorf("CharacterCOS.%s: a move is not seen, or a copy reads as a move", name)
		}
	}
	for i := range bagType.NumField() {
		base, moved := &COSContainer{}, &COSContainer{}
		name := bagType.Field(i).Name
		moveField(t, reflect.ValueOf(moved).Elem().Field(i), name)
		if containerEqual(base, moved) || containerEqual(moved, base) || !containerEqual(moved, cloneLinkedStorage(moved)) {
			t.Errorf("COSContainer.%s: a move is not seen, or a copy reads as a move", name)
		}
	}

	bag := func(options ...uint64) *CharacterCOS {
		return &CharacterCOS{Container: &COSContainer{Rows: []InventoryRow{{Slot: 1}, {Slot: 2, MagicOptions: options}}}}
	}
	worn := func(plus int64) *CharacterCOS {
		return &CharacterCOS{Fellow: &FellowLoadout{Equipment: [FellowGearSlots]*InventoryRow{{Plus: plus}}}}
	}
	shapes := []*CharacterCOS{
		nil, {}, bag(), bag(1), bag(2), worn(1), worn(2),
		{Rentals: []COSRental{}}, {Rentals: []COSRental{{ID: 1}}}, {Rentals: []COSRental{{ID: 2}}},
		{Container: &COSContainer{}}, {Container: &COSContainer{Rows: []InventoryRow{}}},
	}
	for i, a := range shapes {
		for j, b := range shapes {
			if got, want := cosEqual(a, CloneCOS(b)), reflect.DeepEqual(a, b); got != want {
				t.Errorf("shape %d against %d: compiled %v, DeepEqual %v", i, j, got, want)
			}
		}
	}
}
