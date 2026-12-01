/*
===========================================================================

uniquelevel_test.go - the level every unique's equipment tables roll at

The owner's rule is the level cap's degree: 90 native, 100 at cap 100, 110
once the cap-110 catalog carries gear there, and the native 90 when the
catalog does not.

===========================================================================
*/
package loot

import "testing"

/*
================
TestUniqueCapDropLevel

Without the cap-110 catalog every cap falls back to the native 90, because
that is the highest degree the installed content fills. With the catalog
installed the cap's own level rolls while that level's class row carries
gear; an empty top row falls back to the native 90 rather than dropping
nothing.
================
*/
func TestUniqueCapDropLevel(t *testing.T) {
	before, beforeEquipment := cap110Installed, equipment
	t.Cleanup(func() {
		cap110Installed, equipment = before, beforeEquipment
	})

	cap110Installed = false
	equipment = beforeEquipment
	for _, levelCap := range []uint8{0, 90, 100, expansionMonsterLevelCap} {
		if got := UniqueCapDropLevel(levelCap); got != nativeMonsterLevelCap {
			t.Fatalf("cap %d without the cap-110 catalog: drop level %d, want %d", levelCap, got, nativeMonsterLevelCap)
		}
	}

	cap110Installed = true
	equipment = topLevelEquipmentCatalog(beforeEquipment, expansionMonsterLevelCap, true)
	for _, levelCap := range []uint8{0, 90} {
		if got := UniqueCapDropLevel(levelCap); got != nativeMonsterLevelCap {
			t.Fatalf("cap %d with the cap-110 catalog: drop level %d, want the native %d", levelCap, got, nativeMonsterLevelCap)
		}
	}
	if got := UniqueCapDropLevel(expansionMonsterLevelCap); got != expansionMonsterLevelCap {
		t.Fatalf("cap-110 catalog drop level %d, want %d", got, expansionMonsterLevelCap)
	}

	equipment = topLevelEquipmentCatalog(beforeEquipment, 100, true)
	if got := UniqueCapDropLevel(100); got != 100 {
		t.Fatalf("filled cap-100 row drop level %d, want 100", got)
	}

	equipment = topLevelEquipmentCatalog(beforeEquipment, expansionMonsterLevelCap, false)
	if got := UniqueCapDropLevel(expansionMonsterLevelCap); got != nativeMonsterLevelCap {
		t.Fatalf("empty top row drop level %d, want the native %d", got, nativeMonsterLevelCap)
	}
}

/*
================
topLevelEquipmentCatalog

A copy of the catalog whose normal class row at the given level is either
filled with the highest class the catalog already uses (a cap-110 file that
carries gear) or emptied (a cap-110 file that does not).
================
*/
func topLevelEquipmentCatalog(source equipmentCatalog, level uint8, filled bool) equipmentCatalog {
	out := equipmentCatalog{buckets: source.buckets, classes: [2][][]classThreshold{
		append([][]classThreshold(nil), source.classes[0]...),
		append([][]classThreshold(nil), source.classes[1]...),
	}, widths: source.widths}
	if !filled {
		out.classes[0][level-1] = nil
		return out
	}
	out.classes[0][level-1] = []classThreshold{{group: source.widths[0] - 1, threshold: 1_000_000}}
	return out
}
