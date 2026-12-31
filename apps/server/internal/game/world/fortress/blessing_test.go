/*
===========================================================================

blessing_test.go - the fortress blessing table

===========================================================================
*/
package fortress

import "testing"

/*
================
TestBlessingTable

The later server's eight rows: ids 1 to 8, each on a fortress the port
serves, at one of the table's two prices.
================
*/
func TestBlessingTable(t *testing.T) {
	want := []Blessing{
		{1, 1, "SKILL_FORT_BUFF_PHYSICAL_DMG_UP_01", 700_000, 1_800},
		{2, 1, "SKILL_FORT_BUFF_MAGIC_DMG_UP_01", 700_000, 1_800},
		{3, 1, "SKILL_FORT_BUFF_HIT_01", 120_000, 800},
		{4, 6, "SKILL_FORT_BUFF_DMG_ABS_01", 700_000, 1_800},
		{5, 6, "SKILL_FORT_BUFF_SPEEDUP_01", 120_000, 800},
		{6, 3, "SKILL_FORT_BUFF_PHYSICAL_DMG_UP_01", 700_000, 1_800},
		{7, 3, "SKILL_FORT_BUFF_MAGIC_DMG_UP_01", 700_000, 1_800},
		{8, 3, "SKILL_FORT_BUFF_EVATION_01", 120_000, 800},
	}
	for _, row := range want {
		got, ok := BlessingByID(row.ID)
		if !ok || got != row {
			t.Errorf("blessing %d = %+v, want %+v", row.ID, got, row)
		}
		if !IsBlessingSkill(row.Skill) {
			t.Errorf("%s is not known as a blessing", row.Skill)
		}
	}
	for _, id := range []uint32{0, uint32(len(want)) + 1} {
		if _, ok := BlessingByID(id); ok {
			t.Errorf("blessing %d exists", id)
		}
	}
	if IsBlessingSkill("SKILL_CH_SWORD_BASE_01") {
		t.Error("an ordinary skill passes as a blessing")
	}
}

/*
================
TestBlessingSwitch
================
*/
func TestBlessingSwitch(t *testing.T) {
	for value, on := range map[string]bool{"": false, "off": false, "0": false, "on": true, " ON ": true, "1": true, "true": true} {
		t.Setenv(EnvFortressBless, value)
		if BlessingEnabled() != on {
			t.Errorf("%q = %v, want %v", value, !on, on)
		}
	}
}
