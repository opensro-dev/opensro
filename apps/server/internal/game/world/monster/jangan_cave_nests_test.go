/*
===========================================================================

jangan_cave_nests_test.go - SRO_JANGAN_CAVE_EXTRA_NESTS in both settings

===========================================================================
*/
package monster

import "testing"

/*
================
TestJanganCaveExtraNestsEnabled
================
*/
func TestJanganCaveExtraNestsEnabled(t *testing.T) {
	for raw, want := range map[string]bool{"": false, "off": false, "0": false, "on": true, "1": true, " TRUE ": true} {
		t.Setenv(EnvJanganCaveExtraNests, raw)
		if got := JanganCaveExtraNestsEnabled(); got != want {
			t.Fatalf("%q: got %v, want %v", raw, got, want)
		}
	}
}

/*
================
TestJanganCaveExtraNestsCopyShippedTombNests

Every embedded row names a nest of the shipped tomb table, on a floor
the cave rule covers, with a positive cap: the table cannot drift from
data/qinshi_tomb_nests.tsv without this failing.
================
*/
func TestJanganCaveExtraNestsCopyShippedTombNests(t *testing.T) {
	tomb := mustLoadPopulationEvidence(qinshiTombNestsTSV)
	if len(janganCaveExtraNests) == 0 {
		t.Fatal("the embedded table is empty")
	}
	for i, row := range janganCaveExtraNests {
		if _, ok := tomb[row.source]; !ok {
			t.Fatalf("row %d copies %s in region %d, which the tomb table does not hold", i, row.source.Codename, row.source.RegionID)
		}
		if row.source.RegionID < 32772 || row.source.RegionID > 32775 || row.maxCount < 1 {
			t.Fatalf("row %d: region %d, cap %d", i, row.source.RegionID, row.maxCount)
		}
	}
}

/*
================
TestWithJanganCaveExtraNests

Off leaves the template as it was. On, a copy takes the source's policy at
its own anchor and cap, outside the source's hive, and the source is
untouched; a copy without its source refuses.
================
*/
func TestWithJanganCaveExtraNests(t *testing.T) {
	refs := map[uint32]MonsterRef{1: {RefObjID: 1, Codename: "MOB_TQ_A"}}
	source := NestRow{SpawnPoint: SpawnPoint{RefObjID: 1, RegionID: 32772, X: 100, Y: 5, Z: 200}, RetailEvidence: true,
		MaxCount: 18, Radius: 800, GenerateRadius: 600, Respawn: true, RespawnDelayMinSec: 6, RespawnDelayMaxSec: 8,
		HiveKey: "h", HiveDensity: HiveDensityPolicy{Kind: 1}}
	template := TemplateFromParts(refs, []NestRow{source})
	off, err := template.WithJanganCaveExtraNests(false)
	if err != nil || len(off.Nests) != 1 {
		t.Fatalf("off: %d nests, %v", len(off.Nests), err)
	}
	row, err := parseNestCopy("MOB_TQ_A\t32772\t100\t5\t200\t32772\t900.0\t6.0\t1200.0\t9")
	if err != nil {
		t.Fatal(err)
	}
	on, err := template.withNestCopies(EnvJanganCaveExtraNests, []nestCopy{row}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(on.Nests) != 2 || on.Nests[0].MaxCount != 18 || on.Nests[0].HiveKey != "h" {
		t.Fatalf("source changed or copy missing: %+v", on.Nests)
	}
	copied := on.Nests[1]
	if copied.X != 900 || copied.Y != 6 || copied.Z != 1200 || copied.InstanceLimit() != 9 {
		t.Fatalf("copy anchor or cap: %+v", copied)
	}
	if copied.HiveKey != "" || copied.Radius != 800 || copied.GenerateRadius != 600 || copied.RespawnDelayMaxSec != 8 || !copied.Respawn {
		t.Fatalf("copy policy: %+v", copied)
	}
	row.source.Codename = "MOB_TQ_MISSING"
	if _, err := template.withNestCopies(EnvJanganCaveExtraNests, []nestCopy{row}, nil); err == nil {
		t.Fatal("a copy without its source was accepted")
	}
}

/*
================
TestCaveFillSharesSpaceWithExistingCamps

Third floor, beside the 28-slot Tomb Bug Ghost camp in BR-261213-1941.
================
*/
func TestCaveFillSharesSpaceWithExistingCamps(t *testing.T) {
	const floor = 32773
	source := NestRow{SpawnPoint: SpawnPoint{RefObjID: 1, RegionID: floor, X: 10788.95, Y: 696.51, Z: -5217.29}, MaxCount: 28, Respawn: true, RetailEvidence: true}
	tmpl := TemplateFromParts(map[uint32]MonsterRef{1: {RefObjID: 1}}, []NestRow{source})
	crowded := nestCopy{region: floor, x: 11262.6, y: 697.8, z: -5490, maxCount: 14}
	thin := crowded
	thin.y += 500
	thin.maxCount = 4
	other := crowded
	other.region++
	input := []nestCopy{crowded, thin, other}
	got := tmpl.balanceCaveCopies(input)
	if got[0].maxCount != 7 || got[1].maxCount != 11 || got[2] != other || input[0] != crowded || tmpl.Nests[0].InstanceLimit() != 28 {
		t.Fatalf("unexpected population: %+v", got)
	}
}

/*
================
TestCaveFillConservesEveryFloorBudget
================
*/
func TestCaveFillConservesEveryFloorBudget(t *testing.T) {
	var tmpl Template
	balanced := tmpl.balanceCaveCopies(janganCaveExtraNests)
	budget := make(map[uint16]int)
	for index, row := range balanced {
		budget[row.region] += row.maxCount - janganCaveExtraNests[index].maxCount
		if row.maxCount <= caveMaxOffset {
			t.Fatal("floor cannot support the crowding adjustment")
		}
	}
	for region, delta := range budget {
		if delta != 0 {
			t.Fatalf("floor %d changed by %d", region, delta)
		}
	}
}

/*
================
TestCaveCopySpreadAndMinimum
================
*/
func TestCaveCopySpreadAndMinimum(t *testing.T) {
	nests := []NestRow{{GenerateRadius: 500, Radius: 900}, {GenerateRadius: 200}}
	limitCaveSpread(nests)
	if nests[0].GenerateRadius != 350 || nests[0].Radius != 900 || nests[1].GenerateRadius != 200 {
		t.Fatalf("changed leash or widened a small camp: %+v", nests)
	}
	rows := []nestCopy{{maxCount: 1}, {maxCount: 1}}
	shareCaveSlots(rows, []caveSpot{{0, 3}, {1, 0}})
	if rows[0].maxCount != 1 || rows[1].maxCount != 1 {
		t.Fatal("empty anchor")
	}
}
