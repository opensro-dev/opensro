/*
===========================================================================

zerocap_test.go - standalone nests capped at zero take their native cap

The shard backup behind the population evidence zeroes single nests of
monsters it keeps live beside them (the Bandit Stronghold building).
restoreZeroCapNests gives them the native cap a second VSRO shard or ISRO-R's
archived Tab_RefNest_Back holds for the same nest; a hive member keeps its
zero, since its hive caps it.

===========================================================================
*/
package monster

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// strongholdFrontRegion and strongholdBackRegion hold the building.
	strongholdFrontRegion = 0x5BA0
	strongholdBackRegion  = 0x5CA0
	// strongholdNests is the building's nest count, and strongholdNestCap the
	// cap each holds in the VSRO shard that agrees with every live bandit nest.
	strongholdNests   = 22
	strongholdNestCap = 2
)

/*
================
TestRestoreZeroCapNestsTakesTheISRORCap

A standalone zero-cap nest takes the cap the table names for its anchor; a
hive member and a nest without evidence keep theirs, and a zero-cap nest
the table lacks stops the load rather than guessing.
================
*/
func TestRestoreZeroCapNestsTakesTheISRORCap(t *testing.T) {
	refs := map[uint32]MonsterRef{1: {Codename: "MOB_A"}}
	nest := func(x float64, cap int) NestRow {
		return NestRow{SpawnPoint: SpawnPoint{RefObjID: 1, RegionID: 10, X: x, Y: 5, Z: 7}, RetailEvidence: true, MaxCount: cap}
	}
	caps := map[populationEvidenceKey]int{evidenceKey("MOB_A", 10, 1, 5, 7): 6}
	hive := nest(2, 0)
	hive.HiveMaxCount = 4
	nests := []NestRow{nest(1, 0), nest(3, 9), hive, {SpawnPoint: SpawnPoint{RefObjID: 1, RegionID: 10, X: 4}}}
	restoreZeroCapNests(refs, nests, caps)
	for i, want := range []int{6, 9, 0, 0} {
		if nests[i].MaxCount != want {
			t.Errorf("nest %d: cap %d, want %d", i, nests[i].MaxCount, want)
		}
	}
	defer func() {
		if recover() == nil {
			t.Fatal("a zero-cap nest without an ISRO-R cap loaded")
		}
	}()
	restoreZeroCapNests(refs, []NestRow{nest(8, 0)}, caps)
}

/*
================
TestZeroCapEvidenceCoversEveryRow

Every generated row parses to a positive cap.
================
*/
func TestZeroCapEvidenceCoversEveryRow(t *testing.T) {
	if caps := loadZeroCapCaps(zeroCapCapsTSV); len(caps) != 173 {
		t.Fatalf("%d zero-cap evidence rows, want 173", len(caps))
	}
}

/*
================
TestShippedBanditStrongholdIsPopulated

Thread 1559583744489291979: every nest in the Bandit Stronghold building
(0x5BA0) spawns, and no standalone evidence nest is left at zero.
================
*/
func TestShippedBanditStrongholdIsPopulated(t *testing.T) {
	template := LoadTemplate(gamedatatest.TextdataDir(t))
	stronghold := 0
	for _, nest := range template.Nests {
		if nest.RetailEvidence && nest.MaxCount == 0 && nest.HiveMaxCount == 0 {
			t.Errorf("%s at %#x still capped at zero", template.Refs[nest.RefObjID].Codename, nest.RegionID)
		}
		if nest.RegionID == 0x5BA0 {
			stronghold++
			if nest.MaxCount <= 0 && nest.HiveMaxCount <= 0 {
				t.Errorf("Stronghold nest %s spawns nothing", template.Refs[nest.RefObjID].Codename)
			}
		}
	}
	if stronghold != 19 {
		t.Fatalf("%d nests in the Stronghold region", stronghold)
	}
}

/*
================
TestZeroCapEvidenceRefusesTheOperatorTable

A row whose cap came from ISRO-R's active Tab_RefNest, the operator's
tuning, stops the load; the native archive's row loads.
================
*/
func TestZeroCapEvidenceRefusesTheOperatorTable(t *testing.T) {
	const row = "MOB_A\t10\t1\t5\t7\t%s\t%s\n"
	if caps := loadZeroCapCaps(fmt.Sprintf(row, "14", zeroCapNativeTable)); caps[evidenceKey("MOB_A", 10, 1, 5, 7)] != 14 {
		t.Fatalf("the native row loaded as %v", caps)
	}
	defer func() {
		if recover() == nil {
			t.Fatal("a cap from the operator's Tab_RefNest loaded")
		}
	}()
	loadZeroCapCaps(fmt.Sprintf(row, "5", "Tab_RefNest"))
}

/*
================
TestBanditStrongholdTakesTheVSROShardCap

The building's 22 nests spawn within 80 units of their anchors, so the later
archive's 16 and 14 per nest packed 330 monsters into it. Each takes the
second VSRO shard's cap of 2, the inferred v1.188 value.
================
*/
func TestBanditStrongholdTakesTheVSROShardCap(t *testing.T) {
	nests := 0
	for key, cap := range loadZeroCapCaps(zeroCapCapsTSV) {
		if key.RegionID != strongholdFrontRegion && key.RegionID != strongholdBackRegion {
			continue
		}
		nests++
		if cap != strongholdNestCap {
			t.Errorf("%s at %#x: cap %d, want %d", key.Codename, key.RegionID, cap, strongholdNestCap)
		}
	}
	if nests != strongholdNests {
		t.Fatalf("%d Stronghold building nests, want %d", nests, strongholdNests)
	}
}
