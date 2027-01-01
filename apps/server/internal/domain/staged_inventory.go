/*
===========================================================================

staged_inventory.go - the bags and pets of a staged copy, shared by the row

A commit stages a copy of every character it writes and compares the next
commit against it. Nearly all of a character is the bag and the pets in it,
and between two commits nearly all of that reads the same. So a staged copy
takes what did not change from the one before it, row by row and pet by
pet, and copies the rest. Nothing writes a staged copy, so the share is as
detached from the live record as a clone.

The comparisons are compiled, because they run for every row under the
store's write lock. Each answers as reflect.DeepEqual does, and a test
walks the struct's fields, so a field added later and forgotten here fails
the test and never a save.

===========================================================================
*/
package domain

import (
	"reflect"
	"slices"
)

/*
================
inventoryRowEqual

One inventory row against another, in compiled code: exactly what
reflect.DeepEqual answers for the two rows, without the walk. Every
scalar field reads with ==, which is DeepEqual's own comparison for
them, and MagicOptions keeps DeepEqual's nil-versus-empty rule. A
summoned creature and a linked storage are whole records of their own
and come last (cosEqual, containerEqual).

TestStagedInventoryRowEqualityAgreesWithDeepEqual holds this against
DeepEqual field by field, so a field added to InventoryRow and
forgotten here fails a test, never a save. The staged clone's row
share ran on DeepEqual alone; on a quiet record that walk was most
of the clone's cost under the store's write lock (#5140).
================
*/
func inventoryRowEqual(a, b *InventoryRow) bool {
	return a.RecordID == b.RecordID && a.Slot == b.Slot && a.RefObjID == b.RefObjID &&
		a.TypeFlags == b.TypeFlags && a.Plus == b.Plus && a.Durability == b.Durability &&
		a.StackCount == b.StackCount && a.Data == b.Data && a.ForgeBound == b.ForgeBound &&
		a.EarnedBought == b.EarnedBought && a.CharacterBound == b.CharacterBound &&
		a.RewardSale == b.RewardSale && a.AccountSupply == b.AccountSupply && a.WarehouseOwner == b.WarehouseOwner &&
		a.RentExpiresUnix == b.RentExpiresUnix && a.Sockets == b.Sockets &&
		a.TradeOwner == b.TradeOwner && a.Codename == b.Codename && a.VarianceBits == b.VarianceBits &&
		(a.MagicOptions == nil) == (b.MagicOptions == nil) && slices.Equal(a.MagicOptions, b.MagicOptions) &&
		cosEqual(a.Summon, b.Summon) && containerEqual(a.LinkedStorage, b.LinkedStorage)
}

/*
================
cosEqual

One pet against another, in compiled code like inventoryRowEqual and with
DeepEqual's answer. Every pet a player owns is compared at every commit
of that player, under the store's write lock, and the walk over their
bags was 2% of the GameWorld's CPU (#4587). The bag comes last: it is the
longest and moves the least. TestPetEqualityAgreesWithDeepEqual fails for
a field added to CharacterCOS and forgotten here.
================
*/
func cosEqual(a, b *CharacterCOS) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.BroodStage == b.BroodStage && a.BroodSource == b.BroodSource && a.BroodUntil == b.BroodUntil &&
		a.BroodHatchHP == b.BroodHatchHP && a.BroodMaxHP == b.BroodMaxHP && a.BroodBook == b.BroodBook &&
		a.BroodRank == b.BroodRank && a.Training == b.Training && a.ResolveStacks == b.ResolveStacks &&
		a.ArcaneMagicPercent == b.ArcaneMagicPercent && a.FollowRunFactor == b.FollowRunFactor &&
		a.FollowRunSet == b.FollowRunSet && a.MercenaryAttributes == b.MercenaryAttributes &&
		a.SummonGeneration == b.SummonGeneration && a.RentalExpiresAtUnix == b.RentalExpiresAtUnix &&
		a.RentalRemainingSeconds == b.RentalRemainingSeconds && a.NativeBodyStatus == b.NativeBodyStatus &&
		a.Experience == b.Experience && a.Level == b.Level && a.Satiety == b.Satiety &&
		a.InventorySlot == b.InventorySlot && a.CommandMode == b.CommandMode && a.GID == b.GID &&
		a.RefObjID == b.RefObjID && a.Codename == b.Codename && a.Name == b.Name && a.CurrentHP == b.CurrentHP &&
		a.CurrentMP == b.CurrentMP && a.StateFlags == b.StateFlags && a.Summoned == b.Summoned && a.Mounted == b.Mounted &&
		(a.Rentals == nil) == (b.Rentals == nil) && slices.Equal(a.Rentals, b.Rentals) &&
		childEqual(a.TransportStand, b.TransportStand) && childEqual(a.Fellow, b.Fellow) &&
		containerEqual(a.Container, b.Container)
}

/*
================
containerEqual

A pet's or a cube's bag against another, with DeepEqual's answer.
================
*/
func containerEqual(a, b *COSContainer) bool {
	if a == nil || b == nil {
		return a == b
	}
	if a.Capacity != b.Capacity || len(a.Rows) != len(b.Rows) || (a.Rows == nil) != (b.Rows == nil) {
		return false
	}
	for index := range a.Rows {
		if !inventoryRowEqual(&a.Rows[index], &b.Rows[index]) {
			return false
		}
	}
	return true
}

/*
================
childEqual

reflect.DeepEqual of two small records, answered without it when one is
absent, as it mostly is.
================
*/
func childEqual[T any](a, b *T) bool {
	if a == nil || b == nil {
		return a == b
	}
	return reflect.DeepEqual(a, b)
}

/*
================
stagedInventoryRows

The staged copy's inventory, shared row by row with the previous staged
copy: a row the door did not touch keeps the previous copy's row (its
summon and magic options already detached there), a touched row is
cloned whole from the live one. stagedChild shares the slice only when
nothing in it moved, and in play something almost always moved (a
potion drunk, a drop picked up), so the slice-level share rarely fired
and every stage re-cloned every row's children (#3164: inventory rows
were 0.23 TB of the live clone bytes). Rows match by position, the
order the slice-level share already required. With no previous copy
every row is cloned, as cloneInventoryRows does.
================
*/
func stagedInventoryRows(source, previous []InventoryRow) []InventoryRow {
	if source == nil {
		return nil
	}
	if len(source) == 0 {
		// An empty bag stays empty, never the previous copy's nil:
		// the persisted record distinguishes the two (a nil slice
		// and an empty one encode differently), and the staged copy
		// must claim exactly what the record holds or the commit
		// path's section comparison can skip a write restart needs.
		return []InventoryRow{}
	}
	// Defer the backing array until the first changed row. Equal prefix
	// rows already belong to an immutable detached copy, even on a resize.
	prefix := 0
	for prefix < len(source) && prefix < len(previous) && inventoryRowEqual(&source[prefix], &previous[prefix]) {
		prefix++
	}
	if prefix == len(source) && prefix == len(previous) {
		return previous
	}
	clone := make([]InventoryRow, len(source))
	copy(clone, previous[:prefix])
	for index := prefix; index < len(source); index++ {
		if index > prefix && index < len(previous) && inventoryRowEqual(&source[index], &previous[index]) {
			clone[index] = previous[index]
			continue
		}
		var before InventoryRow
		if index < len(previous) {
			before = previous[index]
		}
		clone[index] = source[index]
		clone[index].Summon = stagedCOS(source[index].Summon, before.Summon)
		clone[index].MagicOptions = cloneSlice(source[index].MagicOptions)
		clone[index].LinkedStorage = stagedContainer(source[index].LinkedStorage, before.LinkedStorage)
	}
	return clone
}

/*
================
stagedCOS

The staged copy of a pet: the previous one while it reads the same. A
pet out in the world changes with every hit, step of hunger and
experience point, its bag rarely: the children that still read the same
are the previous copy's. Copying the bag each time was 2% of everything
the GameWorld allocated (#4587).
================
*/
func stagedCOS(source, previous *CharacterCOS) *CharacterCOS {
	if source == nil || previous == nil {
		return CloneCOS(source)
	}
	if cosEqual(source, previous) {
		return previous
	}
	clone := *source
	clone.TransportStand = stagedChild(source.TransportStand, previous.TransportStand, cloneWorldSpawn)
	clone.Rentals = stagedChild(source.Rentals, previous.Rentals, cloneSlice)
	clone.Fellow = stagedChild(source.Fellow, previous.Fellow, cloneFellowLoadout)
	clone.Container = stagedContainer(source.Container, previous.Container)
	return &clone
}

/*
================
stagedContainer

A pet's or a cube's bag under the row-by-row share of the mission bag.
================
*/
func stagedContainer(source, previous *COSContainer) *COSContainer {
	if source == nil || previous == nil {
		return cloneLinkedStorage(source)
	}
	return &COSContainer{Capacity: source.Capacity, Rows: stagedInventoryRows(source.Rows, previous.Rows)}
}

/*
================
stagedAvatarInventory

The avatar bag under the same row-by-row share as the mission bag.
================
*/
func stagedAvatarInventory(source, previous *AvatarInventory) *AvatarInventory {
	if source == nil {
		return nil
	}
	var previousRows []InventoryRow
	if previous != nil {
		previousRows = previous.Rows
	}
	return &AvatarInventory{
		Capacity: source.Capacity,
		Rows:     stagedInventoryRows(source.Rows, previousRows),
		Spirit:   source.Spirit,
	}
}
