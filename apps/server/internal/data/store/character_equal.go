/*
===========================================================================

character_equal.go - deep equality over a character row's plain data

characterChanged (character_sections.go) asks whether a dirty character
still equals its committed copy. The answer is a walk of the record,
and it runs under the store's write lock: every commit walks every
dirty row, and a commit a request handler triggers inside a tick walks
every row the tick has touched so far. On the live shard that walk was
3.1 s of a 30 s profile at 205 sessions, more than half of what the
commit held the lock for, while the tick waited on that lock and on the
gates the handler held with it.

The walk was reflection all the way down: about 190 ns for one
inventory row, 10 ns for one skill id. Most of a row is made of a few
types, so those are compared as the types they are (typedEquals): a
list of ids with one slices.Equal, an inventory row field by field in
compiled code. Everything else still takes the reflect walk, which
stays the definition of equal: a typed comparison must answer exactly
what the walk answers for the same two values, and the tests hold each
one to it leaf by leaf, so a field added to a typed type and forgotten
here fails a test, never a save.

===========================================================================
*/
package store

import (
	"maps"
	"reflect"
	"slices"

	"opensro.online/server/internal/domain"
)

const spawnFields = 5

/*
================
typedEqual

One compiled comparison of two addressable values of the type it is
filed under.
================
*/
type typedEqual func(a, b reflect.Value) bool

// typedEquals files a compiled comparison under each type that makes up
// the bulk of a character row. Built once; read-only afterwards.
var typedEquals = buildTypedEquals()

/*
================
buildTypedEquals

The id lists and option lists (scalar slices), the macro settings (one
plain struct of fixed arrays), and the inventory row, alone and as a
bag.
================
*/
func buildTypedEquals() map[reflect.Type]typedEqual {
	table := make(map[reflect.Type]typedEqual)
	filePlainSlice[uint8](table)
	filePlainSlice[uint16](table)
	filePlainSlice[uint32](table)
	filePlainSlice[uint64](table)
	filePlainSlice[int64](table)
	filePlainSlice[string](table)
	filePlainStruct[domain.PKRecord](table)
	filePlainStruct[domain.PremiumClock](table)
	filePlainStruct[domain.CharacterMastery](table)
	filePlainStruct[domain.QuickSlotBinding](table)
	filePlainStruct[domain.FriendRecord](table)
	filePlainStruct[domain.PetSkillWindow](table)
	fileCounterMap[uint32, int64](table)
	fileCounterMap[uint32, uint32](table)
	fileCounterMap[uint8, int64](table)
	if reflect.TypeFor[domain.WorldSpawn]().NumField() == spawnFields {
		table[reflect.TypeFor[domain.WorldSpawn]()] = sameSpawn
	}
	filePlainStruct[domain.MacroSettings](table)
	filePlainStruct[domain.PetTraining](table)
	table[reflect.TypeFor[domain.InventoryRow]()] = func(a, b reflect.Value) bool {
		return inventoryRowsEqual(typedPointer[domain.InventoryRow](a), typedPointer[domain.InventoryRow](b), table)
	}
	table[reflect.TypeFor[[]domain.InventoryRow]()] = func(a, b reflect.Value) bool {
		return inventoryBagsEqual(*typedPointer[[]domain.InventoryRow](a), *typedPointer[[]domain.InventoryRow](b), table)
	}
	return table
}

/*
================
fileCounterMap

Cooldowns and counters keep distinct nil and empty representations.
================
*/
func fileCounterMap[K, V ~uint32 | ~uint8 | ~int64](table map[reflect.Type]typedEqual) {
	table[reflect.TypeFor[map[K]V]()] = func(a, b reflect.Value) bool {
		return maps.Equal(*typedPointer[map[K]V](a), *typedPointer[map[K]V](b))
	}
}

/*
================
sameSpawn

Compare the saved position directly. The registration checks the shape.
================
*/
func sameSpawn(a, b reflect.Value) bool {

	x, y := typedPointer[domain.WorldSpawn](a), typedPointer[domain.WorldSpawn](b)
	return sameCoordinate(x.RegionID, y.RegionID) && sameCoordinate(x.X, y.X) &&
		sameCoordinate(x.Y, y.Y) && sameCoordinate(x.Z, y.Z) && sameCoordinate(x.Angle, y.Angle)
}

/*
================
sameCoordinate

Missing coordinates differ from explicit zeroes.
================
*/
func sameCoordinate[T int64 | float64](a, b *T) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

/*
================
filePlainSlice

Files []T for a T that is plain data: no pointer, slice, map or
interface anywhere inside it, so Go's == on two values is the deep
equality the walk computes (a NaN is unequal to itself in both). A T
that is not plain would be compared by identity where the walk compares
by value; that is a programming error caught here, at package init.
================
*/
func filePlainSlice[T comparable](table map[reflect.Type]typedEqual) {
	if !plainData(reflect.TypeFor[T]()) {
		panic("store: typed equality filed for " + reflect.TypeFor[T]().String() + ", which is not plain data")
	}
	table[reflect.TypeFor[[]T]()] = func(a, b reflect.Value) bool {
		return sameSlices(*typedPointer[[]T](a), *typedPointer[[]T](b))
	}
}

/*
================
filePlainStruct

Files a plain struct T, alone and as a slice.
================
*/
func filePlainStruct[T comparable](table map[reflect.Type]typedEqual) {
	filePlainSlice[T](table)
	table[reflect.TypeFor[T]()] = func(a, b reflect.Value) bool {
		return *typedPointer[T](a) == *typedPointer[T](b)
	}
}

/*
================
plainData

Whether == on two values of t is deep equality: scalars, strings, and
arrays and structs made of nothing else.
================
*/
func plainData(t reflect.Type) bool {
	switch t.Kind() {
	case reflect.Bool, reflect.String,
		reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64,
		reflect.Float32, reflect.Float64:
		return true
	case reflect.Array:
		return plainData(t.Elem())
	case reflect.Struct:
		return plainFields(t)
	}
	return false
}

/*
================
plainFields
================
*/
func plainFields(t reflect.Type) bool {
	for i := 0; i < t.NumField(); i++ {
		if !plainData(t.Field(i).Type) {
			return false
		}
	}
	return true
}

/*
================
typedPointer

An addressable value as a pointer to its own type. A pointer rides an
interface without an allocation, where the value itself would be boxed.
================
*/
func typedPointer[T any](v reflect.Value) *T {
	return v.Addr().Interface().(*T)
}

/*
================
sameSlices

Two slices of plain data, equal as the walk reads them: a nil slice and
an empty one are not (they can encode differently).
================
*/
func sameSlices[T comparable](a, b []T) bool {
	return (a == nil) == (b == nil) && slices.Equal(a, b)
}

/*
================
inventoryRowsEqual

One inventory row against another, field by field. Walk only the children of a
summoner or storage. Keep compiled comparisons inside them: a full pet
bag used to send every cargo row back through reflection.

Every field of domain.InventoryRow is read here, the json:"-" one
included, because the walk reads them all inside a nested struct.
TestTypedEqualityAgreesWithTheWalkLeafByLeaf fails when a field is
added to the row and not to this function.
================
*/
func inventoryRowsEqual(a, b *domain.InventoryRow, typed map[reflect.Type]typedEqual) bool {
	return a.RecordID == b.RecordID && a.Slot == b.Slot && a.RefObjID == b.RefObjID &&
		a.TypeFlags == b.TypeFlags && a.Plus == b.Plus && a.Durability == b.Durability &&
		a.StackCount == b.StackCount && a.Data == b.Data && a.ForgeBound == b.ForgeBound &&
		a.EarnedBought == b.EarnedBought && a.CharacterBound == b.CharacterBound &&
		a.RewardSale == b.RewardSale && a.AccountSupply == b.AccountSupply && a.WarehouseOwner == b.WarehouseOwner &&
		a.RentExpiresUnix == b.RentExpiresUnix && a.Sockets == b.Sockets &&
		a.TradeOwner == b.TradeOwner && a.Codename == b.Codename && a.VarianceBits == b.VarianceBits &&
		sameSlices(a.MagicOptions, b.MagicOptions) &&
		(a.Summon == b.Summon || equalPersistedWalk(reflect.ValueOf(a.Summon), reflect.ValueOf(b.Summon), typed)) &&
		(a.LinkedStorage == b.LinkedStorage || equalPersistedWalk(reflect.ValueOf(a.LinkedStorage), reflect.ValueOf(b.LinkedStorage), typed))
}

/*
================
inventoryBagsEqual

Two bags, row by row, with the walk's nil-versus-empty rule.
================
*/
func inventoryBagsEqual(a, b []domain.InventoryRow, typed map[reflect.Type]typedEqual) bool {
	if len(a) != len(b) || (a == nil) != (b == nil) {
		return false
	}
	for i := range a {
		if !inventoryRowsEqual(&a[i], &b[i], typed) {
			return false
		}
	}
	return true
}

//============================================================================
// The walk
//============================================================================

/*
================
equalPersistedValues

Deep equality over plain persisted data: the walk, with the compiled
comparisons for the types that have one.
================
*/
func equalPersistedValues(a, b reflect.Value) bool {
	return equalPersistedWalk(a, b, typedEquals)
}

/*
================
equalPersistedWalk

Deep equality over plain persisted data, walked with reflect.Value so
no field value is boxed. Kinds outside the plain-data set (a future
func or channel field) report unequal: the caller encodes, which is
the safe direction, and never a comparison panic.

typed holds the compiled comparisons the walk may take for a struct or
a slice it reaches; nil walks everything, which is the definition the
compiled ones are tested against.
================
*/
func equalPersistedWalk(a, b reflect.Value, typed map[reflect.Type]typedEqual) bool {
	if a.Type() != b.Type() {
		return false
	}
	switch a.Kind() {
	case reflect.Pointer, reflect.Interface:
		if a.IsNil() {
			return b.IsNil()
		}
		if b.IsNil() {
			return false
		}
		return equalPersistedWalk(a.Elem(), b.Elem(), typed)
	case reflect.Struct:
		return equalStructs(a, b, typed)
	case reflect.Slice:
		return equalSlices(a, b, typed)
	case reflect.Array:
		return equalElements(a, b, typed)
	case reflect.Map:
		return equalMaps(a, b, typed)
	}
	return equalScalars(a, b)
}

/*
================
compiledEqual

The compiled comparison for a's type, when the walk may take one: typed
has it and both values are addressable (a map's values are not).
================
*/
func compiledEqual(a, b reflect.Value, typed map[reflect.Type]typedEqual) (equal, found bool) {
	if typed == nil || !a.CanAddr() || !b.CanAddr() {
		return false, false
	}
	compare, found := typed[a.Type()]
	if !found {
		return false, false
	}
	return compare(a, b), true
}

/*
================
equalStructs
================
*/
func equalStructs(a, b reflect.Value, typed map[reflect.Type]typedEqual) bool {
	if equal, found := compiledEqual(a, b, typed); found {
		return equal
	}
	for i := 0; i < a.NumField(); i++ {
		if !equalPersistedWalk(a.Field(i), b.Field(i), typed) {
			return false
		}
	}
	return true
}

/*
================
equalSlices

A nil slice and an empty one can encode differently (no omitempty), so
they are not value-equal here; when they do encode the same, the digest
gate still skips the write and the caller refreshes its copy.
================
*/
func equalSlices(a, b reflect.Value, typed map[reflect.Type]typedEqual) bool {
	if equal, found := compiledEqual(a, b, typed); found {
		return equal
	}
	if a.IsNil() != b.IsNil() {
		return false
	}
	return equalElements(a, b, typed)
}

/*
================
equalElements

Two slices or arrays, element by element.
================
*/
func equalElements(a, b reflect.Value, typed map[reflect.Type]typedEqual) bool {
	if a.Len() != b.Len() {
		return false
	}
	for i := 0; i < a.Len(); i++ {
		if !equalPersistedWalk(a.Index(i), b.Index(i), typed) {
			return false
		}
	}
	return true
}

/*
================
equalMaps
================
*/
func equalMaps(a, b reflect.Value, typed map[reflect.Type]typedEqual) bool {
	if a.Len() != b.Len() || a.IsNil() != b.IsNil() {
		return false
	}
	if a.Len() == 0 {
		return true
	}
	if equal, found := compiledEqual(a, b, typed); found {
		return equal
	}
	iter := a.MapRange()
	for iter.Next() {
		other := b.MapIndex(iter.Key())
		if !other.IsValid() || !equalPersistedWalk(iter.Value(), other, typed) {
			return false
		}
	}
	return true
}

/*
================
equalScalars

The leaf kinds. NaN compares unequal to itself: an encode follows, the
safe direction (reflect.DeepEqual agrees). Any other kind is unequal.
================
*/
func equalScalars(a, b reflect.Value) bool {
	switch a.Kind() {
	case reflect.String:
		return a.String() == b.String()
	case reflect.Bool:
		return a.Bool() == b.Bool()
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return a.Int() == b.Int()
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr:
		return a.Uint() == b.Uint()
	case reflect.Float32, reflect.Float64:
		return a.Float() == b.Float()
	}
	return false
}
