/*
===========================================================================

character_equal_test.go - a compiled comparison answers what the walk answers

The commit skips a dirty character whose record still equals its
committed copy, so a comparison that misses a difference is a save
that is never written. The walk (equalPersistedWalk with no compiled
comparisons) is the definition of equal. These tests change one leaf
at a time, in every type that has a compiled comparison and in a whole
character, and require the compiled answer to be the walk's: a field
added to one of those types and not to its comparison fails here.

===========================================================================
*/
package store

import (
	"fmt"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
)

const (
	// The fixture rows: three to a bag, so a difference can sit in the
	// first, a middle and the last row.
	equalFixtureRows       = 3
	equalFixtureFirstSlot  = int64(13)
	equalFixtureRefObjID   = uint32(3117)
	equalFixtureRecordID   = uint64(900001)
	equalFixtureTypeFlags  = uint16(0x00C0)
	equalFixturePlus       = int64(2)
	equalFixtureDurability = int64(96)
	equalFixtureStack      = int64(1)
	equalFixtureRentUnix   = int64(1_800_000_000)
	equalFixtureData       = uint32(77)
	equalFixtureFirstSkill = uint32(1000)
	equalFixtureSkills     = 5
	equalFixtureMacroByte  = byte(3)
)

/*
================
equalFixtureRow

A row with every scalar set and two magic options.
================
*/
func equalFixtureRow(index int) domain.InventoryRow {
	return domain.InventoryRow{
		TradeOwner: "owner", RecordID: equalFixtureRecordID + uint64(index), Slot: equalFixtureFirstSlot + int64(index),
		RefObjID: equalFixtureRefObjID, Codename: "ITEM_EU_SWORD_01_A", TypeFlags: equalFixtureTypeFlags,
		Plus: equalFixturePlus, VarianceBits: varianceCanary, Durability: equalFixtureDurability,
		StackCount: equalFixtureStack, MagicOptions: []uint64{1, 2}, Data: equalFixtureData,
		ForgeBound: true, EarnedBought: true, CharacterBound: true, RentExpiresUnix: equalFixtureRentUnix,
		Sockets: domain.ItemSockets{{Made: true, Stone: 1, Level: 1}, {Made: true, Stone: 2, Level: 2}, {Made: true, Stone: 3, Level: 3}},
	}
}

/*
================
equalFixtureBag
================
*/
func equalFixtureBag() []domain.InventoryRow {
	bag := make([]domain.InventoryRow, 0, equalFixtureRows)
	for index := 0; index < equalFixtureRows; index++ {
		bag = append(bag, equalFixtureRow(index))
	}
	return bag
}

/*
================
equalFixtureIDs
================
*/
func equalFixtureIDs() []uint32 {
	ids := make([]uint32, 0, equalFixtureSkills)
	for index := uint32(0); index < equalFixtureSkills; index++ {
		ids = append(ids, equalFixtureFirstSkill+index)
	}
	return ids
}

/*
================
equalFixtureMacro

Macro settings with a value in every array, so no leaf starts at the
zero a mutation could land back on.
================
*/
func equalFixtureMacro() domain.MacroSettings {
	macro := domain.MacroSettings{PotionOn: true, HasPotion: true}
	for i := range macro.Potion {
		macro.Potion[i] = equalFixtureMacroByte
	}
	for i := range macro.Hunt {
		macro.Hunt[i] = equalFixtureMacroByte
	}
	for i := range macro.SkillFlags {
		macro.SkillFlags[i] = equalFixtureMacroByte
	}
	return macro
}

/*
================
scalarSlices

One field of every scalar slice type that has a compiled comparison.
================
*/
type scalarSlices struct {
	Bytes   []uint8
	Words   []uint16
	IDs     []uint32
	Options []uint64
	Stamps  []int64
	Names   []string
}

/*
================
equalFixtureScalarSlices
================
*/
func equalFixtureScalarSlices() *scalarSlices {
	return &scalarSlices{
		Bytes: []uint8{1, 2}, Words: []uint16{1, 2}, IDs: equalFixtureIDs(),
		Options: []uint64{1, 2}, Stamps: []int64{1, 2}, Names: []string{"a", "b"},
	}
}

/*
================
equalFixtureCharacter

A character with every compiled type in it: a bag, id lists and macro
settings, on top of the seeded record's world and gold.
================
*/
func equalFixtureCharacter() *domain.Character {
	c := seededCharacter()
	c.MissionInventory = equalFixtureBag()
	c.Skills = equalFixtureIDs()
	c.CompletedQuestIds = equalFixtureIDs()
	c.Macro = equalFixtureMacro()
	return c
}

/*
================
equalRoots

Every value the leaf-by-leaf comparison runs over, each built fresh on
every call so one mutation never leaks into the next.
================
*/
func equalRoots() map[string]func() reflect.Value {
	row := func(dress func(*domain.InventoryRow)) func() reflect.Value {
		return func() reflect.Value {
			fresh := equalFixtureRow(0)
			dress(&fresh)
			return reflect.ValueOf(&fresh).Elem()
		}
	}
	return map[string]func() reflect.Value{
		"a plain inventory row": row(func(*domain.InventoryRow) {}),
		"a row with a summon":   row(func(r *domain.InventoryRow) { r.Summon = &domain.CharacterCOS{} }),
		"a row with a storage":  row(func(r *domain.InventoryRow) { r.LinkedStorage = &domain.COSContainer{} }),
		"a bag": func() reflect.Value {
			bag := equalFixtureBag()
			return reflect.ValueOf(&bag).Elem()
		},
		"macro settings": func() reflect.Value {
			macro := equalFixtureMacro()
			return reflect.ValueOf(&macro).Elem()
		},
		"the scalar slices": func() reflect.Value { return reflect.ValueOf(equalFixtureScalarSlices()).Elem() },
		"a whole character": func() reflect.Value { return reflect.ValueOf(equalFixtureCharacter()).Elem() },
	}
}

/*
================
leaf

One place a value can differ, and where it is.
================
*/
type leaf struct {
	path  string
	value reflect.Value
}

/*
================
leavesOf

Every leaf under v, in a fixed order: scalars, strings, maps and nil
pointers as themselves, an empty slice as itself, and everything
inside structs, arrays, non-empty slices and non-nil pointers.
================
*/
func leavesOf(path string, v reflect.Value, out []leaf) []leaf {
	switch v.Kind() {
	case reflect.Pointer:
		if v.IsNil() {
			return append(out, leaf{path, v})
		}
		return leavesOf(path, v.Elem(), out)
	case reflect.Struct:
		return fieldLeaves(path, v, out)
	case reflect.Slice, reflect.Array:
		return elementLeaves(path, v, out)
	}
	return append(out, leaf{path, v})
}

/*
================
fieldLeaves

A time is one leaf: reflection may not set its fields.
================
*/
func fieldLeaves(path string, v reflect.Value, out []leaf) []leaf {
	if v.Type() == mutationTimeType {
		return append(out, leaf{path, v})
	}
	for i := 0; i < v.NumField(); i++ {
		if field := v.Field(i); field.CanSet() {
			out = leavesOf(path+"."+v.Type().Field(i).Name, field, out)
		}
	}
	return out
}

/*
================
elementLeaves
================
*/
func elementLeaves(path string, v reflect.Value, out []leaf) []leaf {
	if v.Len() == 0 {
		return append(out, leaf{path, v})
	}
	for i := 0; i < v.Len(); i++ {
		out = leavesOf(fmt.Sprintf("%s[%d]", path, i), v.Index(i), out)
	}
	return out
}

/*
================
requireSameVerdict

The walk must say want, and the compiled comparisons must say what the
walk says.
================
*/
func requireSameVerdict(t *testing.T, what string, a, b reflect.Value, want bool) {
	t.Helper()
	walked := equalPersistedWalk(a, b, nil)
	if walked != want {
		t.Fatalf("%s: the walk says equal=%v, want %v (the fixture's mutation is not one the walk can see)", what, walked, want)
	}
	if compiled := equalPersistedWalk(a, b, typedEquals); compiled != walked {
		t.Fatalf("%s: the compiled comparison says equal=%v, the walk %v", what, compiled, walked)
	}
}

/*
================
TestTypedEqualityAgreesWithTheWalkLeafByLeaf

For every root: two fresh copies are equal; then, one leaf at a time,
one copy's leaf is changed and both the walk and the compiled
comparison must call the pair different.
================
*/
func TestTypedEqualityAgreesWithTheWalkLeafByLeaf(t *testing.T) {
	t.Parallel()
	for name, build := range equalRoots() {
		requireSameVerdict(t, name+", untouched", build(), build(), true)
		count := len(leavesOf(name, build(), nil))
		if count == 0 {
			t.Fatalf("%s has no leaf to change", name)
		}
		for index := 0; index < count; index++ {
			a, b := build(), build()
			changed := leavesOf(name, b, nil)[index]
			if !mutatePersistedFieldValue(changed.value) {
				t.Fatalf("%s: no generic mutation for a %s", changed.path, changed.value.Kind())
			}
			requireSameVerdict(t, changed.path, a, b, false)
		}
	}
}

/*
================
TestTypedEqualityKeepsTheWalksSliceRules

A nil slice and an empty one are different, and so are two lengths, for
the id lists and for a bag, exactly as the walk has it.
================
*/
func TestTypedEqualityKeepsTheWalksSliceRules(t *testing.T) {
	t.Parallel()
	type lists struct {
		IDs []uint32
		Bag []domain.InventoryRow
	}
	pair := func(a, b lists) (reflect.Value, reflect.Value) {
		return reflect.ValueOf(&a).Elem(), reflect.ValueOf(&b).Elem()
	}
	full := lists{IDs: equalFixtureIDs(), Bag: equalFixtureBag()}
	for _, tc := range []struct {
		name  string
		other lists
		equal bool
	}{
		{"the same lists", lists{IDs: equalFixtureIDs(), Bag: equalFixtureBag()}, true},
		{"one id fewer", lists{IDs: equalFixtureIDs()[:equalFixtureSkills-1], Bag: equalFixtureBag()}, false},
		{"one row fewer", lists{IDs: equalFixtureIDs(), Bag: equalFixtureBag()[:equalFixtureRows-1]}, false},
		{"no lists at all", lists{}, false},
	} {
		a, b := pair(full, tc.other)
		requireSameVerdict(t, tc.name, a, b, tc.equal)
	}
	// Each list alone, so one rule cannot answer for the other.
	a, b := pair(lists{}, lists{IDs: []uint32{}})
	requireSameVerdict(t, "a nil id list against an empty one", a, b, false)
	a, b = pair(lists{}, lists{Bag: []domain.InventoryRow{}})
	requireSameVerdict(t, "a nil bag against an empty one", a, b, false)
}

/*
================
TestTypedEqualityIsFiledForPlainDataOnly

Go's == is the walk's equality only for plain data. Filing a type that
holds a pointer would compare identities; the table refuses it when it
is built.
================
*/
func TestTypedEqualityIsFiledForPlainDataOnly(t *testing.T) {
	t.Parallel()
	type holdsPointer struct {
		Value *int64
	}
	for _, tc := range []struct {
		kind  reflect.Type
		plain bool
	}{
		{reflect.TypeFor[uint32](), true},
		{reflect.TypeFor[domain.MacroSettings](), true},
		{reflect.TypeFor[holdsPointer](), false},
		{reflect.TypeFor[domain.InventoryRow](), false},
		{reflect.TypeFor[[]uint32](), false},
	} {
		if got := plainData(tc.kind); got != tc.plain {
			t.Errorf("plainData(%s) = %v, want %v", tc.kind, got, tc.plain)
		}
	}
	defer func() {
		if recover() == nil {
			t.Fatal("a type holding a pointer was filed as plain data")
		}
	}()
	filePlainSlice[holdsPointer](make(map[reflect.Type]typedEqual))
}

/*
================
TestCounterAndSpawnEquality

Check addressable values against the independent reflective walk.
================
*/
func TestCounterAndSpawnEquality(t *testing.T) {
	var empty map[uint32]int64
	left, right := map[uint32]int64{}, map[uint32]int64{}
	value := reflect.ValueOf
	requireSameVerdict(t, "nil map", value(&empty).Elem(), value(&left).Elem(), false)
	left[1], right[1] = 3, 3
	requireSameVerdict(t, "same cooldown", value(&left).Elem(), value(&right).Elem(), true)
	right[1]++
	requireSameVerdict(t, "different cooldown", value(&left).Elem(), value(&right).Elem(), false)
	x, y := domain.WorldSpawn{}, domain.WorldSpawn{}
	x.Z = new(float64)
	requireSameVerdict(t, "missing height", value(&x).Elem(), value(&y).Elem(), false)
	y.Z = new(float64)
	requireSameVerdict(t, "same height", value(&x).Elem(), value(&y).Elem(), true)
	*y.Z = 1
	requireSameVerdict(t, "changed height", value(&x).Elem(), value(&y).Elem(), false)
}
