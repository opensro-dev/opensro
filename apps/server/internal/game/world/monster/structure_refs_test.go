/*
===========================================================================

structure_refs_test.go - fortress structures' repair and revive fields

===========================================================================
*/
package monster

import (
	"opensro.online/server/internal/testsupport/clientdata"
	"strings"
	"testing"

	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/tier"
)

/*
================
TestStructureRefsCarryRepairAndRevive

_RefObjCommon columns 23, 27 and 28 on the shipped structures: the Jangan
fort stone's CostRepair is its 187200, no structure authors a CostRevive,
and 44 of the 55 structures the loader serves may be revived. (The raw
file holds 66 STRUCTURE_ rows, 44 revivable; the loader drops the eight
gate pulleys, which pack as NPCs, and the three flags, which serve in
the guards' band. The unbuilt _00 sites stand registered with no hit
points, so they are served, two of them revivable.)
================
*/
func TestStructureRefsCarryRepairAndRevive(t *testing.T) {
	tier.Long(t, "every shipped structure reference carries its repair and revive data")
	clientdata.RequireNativeGameData(t)
	refs := LoadMonsterRefs(gamedatatest.TextdataDir(t))
	stone, ok := refs[19553]
	if !ok || !stone.Structure || stone.CostRepair != 187200 {
		t.Fatalf("Jangan fort stone %+v", stone)
	}
	structures, revivable := 0, 0
	for _, ref := range refs {
		if !ref.Structure || !strings.HasPrefix(ref.Codename, "STRUCTURE_") {
			continue
		}
		structures++
		if ref.CanRevive {
			revivable++
		}
		if ref.CostRevive != 0 {
			t.Errorf("%s authors CostRevive %d", ref.Codename, ref.CostRevive)
		}
	}
	if structures != 55 || revivable != 44 {
		t.Fatalf("%d structures, %d revivable; want 55 and 44", structures, revivable)
	}
}

/*
================
TestStructureRefsCarryTheirRequiredLevel

_RefObjCommon's ReqLevel1 (column 33) on the shipped structures the
upgrade raises to: tiers 2, 3 and 4 need 40, 60 and 90, a _01 base 0 and
the headquarters 20, whatever the tier column says.
================
*/
func TestStructureRefsCarryTheirRequiredLevel(t *testing.T) {
	tier.Long(t, "every shipped structure reference carries its required level")
	clientdata.RequireNativeGameData(t)
	refs := LoadMonsterRefs(gamedatatest.TextdataDir(t))
	want := map[string]uint8{
		"STRUCTURE_BIG_GATE_JA_01": 0, "STRUCTURE_BIG_GATE_JA_02": 40, "STRUCTURE_BIG_GATE_JA_03": 60, "STRUCTURE_BIG_GATE_JA_04": 90,
		"STRUCTURE_FORT_STONE_JA_02": 40, "STRUCTURE_FORT_STONE_JA_03": 60, "STRUCTURE_FORT_STONE_JA_04": 90,
		"STRUCTURE_BLAZE_TOWER_02": 40, "STRUCTURE_DARK_TOWER_04": 90, "STRUCTURE_HEADQUARTERS_01": 20,
	}
	for _, ref := range refs {
		level, listed := want[ref.Codename]
		if !listed {
			continue
		}
		delete(want, ref.Codename)
		if ref.ReqLevel != level {
			t.Errorf("%s ReqLevel %d (tier %d), want %d", ref.Codename, ref.ReqLevel, ref.Level, level)
		}
	}
	if len(want) != 0 {
		t.Fatalf("structures not loaded: %v", want)
	}
}
