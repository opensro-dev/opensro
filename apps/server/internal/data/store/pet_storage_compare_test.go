/*
===========================================================================

pet_storage_compare_test.go - measure unchanged summoners with populated cargo

===========================================================================
*/

package store

import (
	"opensro.online/server/internal/domain"
	"testing"
)

const samplePetSlots = 56

/*
================
BenchmarkPetStorageComparison
================
*/
func BenchmarkPetStorageComparison(b *testing.B) {
	left, right := sampleStoragePet(), sampleStoragePet()
	b.ReportAllocs()
	for b.Loop() {
		if !inventoryRowsEqual(&left, &right, typedEquals) {
			b.Fatal("identical pets compared different")
		}
	}
}

/*
================
sampleStoragePet
================
*/
func sampleStoragePet() domain.InventoryRow {
	rows := make([]domain.InventoryRow, samplePetSlots)
	for i := range rows {
		rows[i] = equalFixtureRow(i)
	}
	return domain.InventoryRow{Summon: &domain.CharacterCOS{Container: &domain.COSContainer{Rows: rows, Capacity: samplePetSlots}}}
}

/*
================
TestPetStorageComparison
================
*/
func TestPetStorageComparison(t *testing.T) {
	a, b := sampleStoragePet(), sampleStoragePet()
	if !inventoryRowsEqual(&a, &b, typedEquals) {
		t.Fatal("cloned pet differs")
	}
	b.Summon.Container.Rows[samplePetSlots-1].MagicOptions = nil
	if inventoryRowsEqual(&a, &b, typedEquals) {
		t.Fatal("lost cargo edit")
	}
	b = sampleStoragePet()
	b.Summon.Training.Levels[0]++
	if inventoryRowsEqual(&a, &b, typedEquals) {
		t.Fatal("lost pet training")
	}
}
