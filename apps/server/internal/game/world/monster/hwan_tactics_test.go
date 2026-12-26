/*
===========================================================================

hwan_tactics_test.go - the Blue Berserk quests' monsters keep their own rows

===========================================================================
*/

package monster

import "testing"

/*
================
TestHwanMonstersFightOnSight

Every quest monster resolves its own row, aggressive with the ordinary player
query, whatever its original reference is; a fortress guard keeps the siege
query.
================
*/
func TestHwanMonstersFightOnSight(t *testing.T) {
	const guard = "COS_GUARD_CH_SPEAR_02_001"
	noDraw := func() float64 { t.Fatal("a single row consumed a draw"); return 0 }
	quest := map[string]string{
		"MOB_QT_CH_SOLDIER_01_1": guard, "MOB_QT_CH_SOLDIER_01_2": "COS_GUARD_CH_BOW_02_001",
		"MOB_QT_CH_SOLDIER_02_1": guard, "MOB_QT_CH_SOLDIER_02_2": guard,
		"MOB_QT_EU_SOLDIER_01_1": "COS_GUARD_EU_SPEAR_02_001", "MOB_QT_EU_SOLDIER_01_2": "COS_GUARD_EU_BOW_02_001",
		"MOB_QT_EU_SOLDIER_02_1": "COS_GUARD_EU_SPEAR_02_001", "MOB_QT_EU_SOLDIER_02_2": "COS_GUARD_EU_SPEAR_02_001",
		"MOB_QT_CH_CHARGHOST_01": "xxx", "MOB_QT_CH_CHARGHOST_02": "xxx", "MOB_QT_CH_TOMBSTONE_01": "MOB_CH_TOMBSTONE",
	}
	if len(quest) != hwanTacticsRows {
		t.Fatalf("%d monsters checked, want %d", len(quest), hwanTacticsRows)
	}
	for code, original := range quest {
		for _, grade := range []uint8{0, 4} {
			got, found := ResolveSummonTactics(MonsterRef{Codename: code, OriginalCodename: original}, grade, noDraw)
			if !found || !got.HasControls || got.SightRange != 120 || got.NativeFlags != 0 || !SightAggressive(got.Controls, nil) {
				t.Errorf("%s grade %d: found %v, sight %v, flags %#x, aggress type %d", code, grade, found,
					got.SightRange, got.NativeFlags, got.Controls.AggressType)
			}
		}
	}
	own, found := ResolveSummonTactics(MonsterRef{Codename: "COS_GUARD_CH_SPEAR_02_005", OriginalCodename: guard}, 0, noDraw)
	if !found || own.NativeFlags&0x100 == 0 {
		t.Errorf("the fortress guard lost its siege query: found %v, flags %#x", found, own.NativeFlags)
	}
}
