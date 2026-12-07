/*
===========================================================================

skillmonsterdummy_test.go - the winter Snow Slave's attack that strikes nobody

===========================================================================
*/

package enterworld

import "testing"

/*
================
dummyAttackRow

The v1.696 client's MSKILL_EV_DUMMY_ATTACK01 (37669 there, 33538 once
the winter import stages it): a self-selected cast with range 200,
3 s of action, 30 s reuse and AI weight 100, whose program is dura
10000 over a defp with no values. program overrides the program
columns from 69; reach overrides the action range.
================
*/
func dummyAttackRow(reach string, program ...string) string {
	fields := make([]string, 118)
	for i := range fields {
		fields[i] = "0"
	}
	for col, value := range map[int]string{0: "1", 1: "33538", 3: "MSKILL_EV_DUMMY_ATTACK01", 4: "xxx", 7: "1", 8: "2",
		13: "3000", 14: "30000", 15: "30000", 19: "1", 21: reach, 26: "1", 47: "3", 50: "255", 51: "255",
		57: "255", 58: "255", 59: "255", 60: "255", 66: "100", 67: "66", 68: "3"} {
		fields[col] = value
	}
	copy(fields[69:], program)
	return joinSkillRow(fields)
}

/*
================
TestSnowSlaveDummyAttackParses

The shipped row pins as a dummy attack, never as a self buff or a hit.
The same row with an empty reach, a buff that carries values, or a
damage program is not a dummy attack.
================
*/
func TestSnowSlaveDummyAttackParses(t *testing.T) {
	const dura, defp = "1685418593", "1684366960"
	row, ok := loadDuplicateRows(t, dummyAttackRow("200", dura, "10000", defp)).SkillByID(33538)
	if !ok {
		t.Fatal("the dummy attack row did not load")
	}
	if !row.MonsterDummyAttack || row.MonsterSelfEffect.Pinned || row.Attack.Present || row.TargetRequired {
		t.Fatalf("dummy=%v self=%+v attack=%v target=%v", row.MonsterDummyAttack, row.MonsterSelfEffect, row.Attack.Present, row.TargetRequired)
	}
	if row.ActionRange != 200 || row.AIWeight != 100 || row.CoolTimeMs != 30000 {
		t.Fatalf("range=%v weight=%d cooldown=%d", row.ActionRange, row.AIWeight, row.CoolTimeMs)
	}
	for name, source := range map[string]string{
		"no reach":    dummyAttackRow("0", dura, "10000", defp),
		"valued buff": dummyAttackRow("200", dura, "10000", defp, "16", "0", "0"),
		"no buff":     dummyAttackRow("200", dura, "10000"),
	} {
		row, ok := loadDuplicateRows(t, source).SkillByID(33538)
		if ok && row.MonsterDummyAttack {
			t.Fatalf("%s: pinned as a dummy attack", name)
		}
	}
}
