/*
===========================================================================

skillfitp_test.go - fitp, the fixed-target-position cast, and the curse id

fitp (0x66697470, RefSkill+0x578) follows the encoded parameter walk like
every other primary block; the row it sits on is also the skill instance
the snts stone curse installs on its victim.

===========================================================================
*/

package enterworld

import (
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

/*
================
TestFitpMarksFixedTargetPosition

The walk records fitp at +0x578 with its two authored words, and the bit
survives resident storage. A row without it keeps the live-target release.
================
*/
func TestFitpMarksFixedTargetPosition(t *testing.T) {
	var fixed SkillRow
	noteParameterIndex(parameterIndexFields(0x66697470, 0, 0, testTagSsou), &fixed)
	if !fixed.FixTargetPosition {
		t.Fatal("fitp did not mark the fixed target position")
	}
	if !compactSkill(fixed).value().FixTargetPosition {
		t.Fatal("resident storage dropped FixTargetPosition")
	}
	var plain SkillRow
	noteParameterIndex(parameterIndexFields(testTagSsou), &plain)
	if plain.FixTargetPosition {
		t.Fatal("a row without fitp marked the fixed target position")
	}
}

/*
================
TestUndineStoneRowKeepsItsIdentityAndFitPoint

The shard's Undine ATTACK03 tail - att, mc, efr kind 1 shape 3, dura,
snts and fitp - projects the action area, the curse pulses and the row's
own id as the curse instance's skill.
================
*/
func TestUndineStoneRowKeepsItsIdentityAndFitPoint(t *testing.T) {
	const id = 32658
	dir := t.TempDir()
	cells := map[int]string{
		1: strconv.Itoa(id), 2: "318", 3: "MSKILL_TEST_UNDINE_ATTACK03",
		5: "MSKILL_TEST_UNDINE_ATTACK03", 7: "1", 8: "2", 14: "2000", 18: "5000", 68: "3",
	}
	for col := skilldataColEncodedTail; col < 118; col++ {
		cells[col] = "0"
	}
	tail := []uint64{
		0x617474, 10, 500, 8189, 9059, 100, // att
		0x6d63, 2, 1, // mc
		0x656672, 1, 3, 20, 3, 0, 24, // efr kind 1, shape 3, width 20, 3 targets
		0x64757261, 30000, // dura
		0x73746e73, 5000, 5, 3000, // snts
		0x66697470, 0, 0, // fitp
		0x73736f75, // ssou
	}
	for i, word := range tail {
		cells[skilldataColEncodedTail+i] = strconv.FormatUint(word, 10)
	}
	if err := os.WriteFile(filepath.Join(dir, "skilldata.txt"), []byte("shard_a.txt\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "shard_a.txt"), []byte(syntheticSkillRow(cells)+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	skills := NewTextdataSkillsWithTomb(dir, false)
	if err := skills.Load(); err != nil {
		t.Fatalf("Load: %v", err)
	}
	row, ok := skills.SkillByID(id)
	if !ok {
		t.Fatalf("row %d did not load", id)
	}
	if !row.FixTargetPosition {
		t.Fatal("fitp lost on the shipped Undine shape")
	}
	if area := row.ActionArea; area.Shape != 3 || area.Radius != 20 || area.MaxTargets != 3 || area.Select != 24 {
		t.Fatalf("action area %+v, want shape 3 width 20 for 3 targets", area)
	}
	if stone := row.Abnormal.Stone; !stone.Present || stone.SkillID != id ||
		stone.DelayMs != 5000 || stone.Percent != 5 || stone.PeriodMs != 3000 || stone.DurationMs != 30000 {
		t.Fatalf("stone curse %+v, want the row's own id and snts 5000 5 3000 for 30000", stone)
	}
	if !compactSkill(row).value().FixTargetPosition {
		t.Fatal("resident storage dropped the loaded fitp bit")
	}
}
