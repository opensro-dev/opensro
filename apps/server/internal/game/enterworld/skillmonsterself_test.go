package enterworld

import (
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"testing"
)

func TestShippedConditionalChildSelfPrograms(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)
	skills := NewTextdataSkills(dir)
	for _, tc := range []struct{ id, tag, first, cast uint32 }{{10495, 0x64656670, 16, 0}, {10498, 0x647275, 20, 0}, {10507, 0x647275, 20, 929}, {10510, 0x6372, 10, 929}} {
		row, ok := skills.SkillByID(tc.id)
		if !ok || !row.MonsterSelfEffect.Pinned || row.MonsterSelfEffect.Tag != tc.tag || row.MonsterSelfEffect.First != tc.first || row.MonsterSelfEffect.Second != 0 || row.ActionCastingTimeMs != tc.cast || row.EffectDurationMs != 8000 {
			t.Fatalf("%d: self=%+v cast=%d duration=%d timing=%v range=%v replacement=%v", tc.id, row.MonsterSelfEffect, row.ActionCastingTimeMs, row.EffectDurationMs, row.TimingPinned, row.ActionRangePinned, row.ReplacementPinned)
		}
	}
}

/*
================
rocEnrageRow

The VSRO client's MSKILL_RM_ROC_ATTACK10 (id 31102), the row the Roc
import stages: a self-targeted cast whose whole program is mom 600000 10
6 1. program overrides the program columns from 69.
================
*/
func rocEnrageRow(program ...string) string {
	fields := make([]string, 118)
	for i := range fields {
		fields[i] = "0"
	}
	for col, value := range map[int]string{0: "1", 1: "31102", 3: "MSKILL_RM_ROC_ATTACK10", 4: "xxx", 7: "113", 8: "2",
		13: "2633", 14: "3000", 15: "3000", 19: "1", 26: "1", 47: "3", 50: "255", 51: "255", 57: "255", 58: "255",
		59: "255", 60: "255", 61: `skill\monster\monster_buff.ddj`, 62: "UIIT_MSG_STATE_MSKILL_RM_ROC_ATTACK10",
		64: "DE_UIIT_MSG_STATE_MSKILL_RM_ROC_ATTACK10", 67: "66", 68: "3"} {
		fields[col] = value
	}
	copy(fields[69:], program)
	return joinSkillRow(fields)
}

/*
================
TestRocEnrageParsesAsAStackingEffect

The staged row pins as an event-cast stacking buff (ten per step, one
step per ten minutes) and never as an AI self buff. A row with a
duration, or with a zero period, is not this program.
================
*/
func TestRocEnrageParsesAsAStackingEffect(t *testing.T) {
	const mom = "7171949"
	skills := loadDuplicateRows(t,
		rocEnrageRow(mom, "600000", "10", "6", "1"),
	)
	row, ok := skills.SkillByID(31102)
	if !ok {
		t.Fatal("the enrage row did not load")
	}
	if want := (SkillMonsterStackingEffect{Pinned: true, PeriodMs: 600000, StepValue: 10}); row.MonsterStackingEffect != want {
		t.Fatalf("stacking = %+v, want %+v", row.MonsterStackingEffect, want)
	}
	if row.MonsterSelfEffect.Pinned {
		t.Fatal("the enrage pinned as an AI self buff")
	}
	for name, program := range map[string][]string{
		"timed":       {"1685418593", "8000", mom, "600000", "10", "6", "1"},
		"zero period": {mom, "0", "10", "6", "1"},
		"zero step":   {mom, "600000", "0", "6", "1"},
	} {
		row, ok := loadDuplicateRows(t, rocEnrageRow(program...)).SkillByID(31102)
		if ok && row.MonsterStackingEffect.Pinned {
			t.Fatalf("%s: pinned %+v", name, row.MonsterStackingEffect)
		}
	}
}

/*
================
bossSelfRow

A Forgotten World boss's timed self effect as its skill row holds it: 30 s
of 30 more physical damage. changes overrides columns, program the program.
================
*/
func bossSelfRow(changes map[int]string, program ...string) string {
	fields := make([]string, 118)
	for i := range fields {
		fields[i] = "0"
	}
	for col, value := range map[int]string{0: "1", 1: "34681", 3: "MSKILL_GOD_GHOST_BEAST_A1_ATTACK03", 4: "xxx", 7: "1", 8: "2",
		13: "1000", 14: "1000", 15: "3500", 19: "1", 21: "100", 26: "1", 50: "255", 51: "255", 66: "100", 68: "3"} {
		fields[col] = value
	}
	for col, value := range changes {
		fields[col] = value
	}
	copy(fields[69:], program)
	return joinSkillRow(fields)
}

/*
================
TestBossSelfEffectRows

The two shapes parse: an effect on the boss alone and one on its comrades
too. Any other area, or comrades named without an area, pins nothing.
================
*/
func TestBossSelfEffectRows(t *testing.T) {
	const (
		dura = "1685418593"
		efr  = "6645362"
		dru  = "6582901"
	)
	comrades := map[int]string{22: "1", 23: "1", 27: "1"}
	alone := SkillMonsterSelfEffect{Pinned: true, Tag: tagTimedDamageRate, First: 30}
	group := SkillMonsterSelfEffect{Pinned: true, Group: true, Tag: tagTimedDamageRate, First: 10}
	for name, tc := range map[string]struct {
		changes map[int]string
		program []string
		want    SkillMonsterSelfEffect
	}{
		"alone":            {nil, []string{dura, "30000", dru, "30", "0"}, alone},
		"group":            {comrades, []string{dura, "15000", efr, "1", "7", "100", "4", "0", "1", dru, "10", "0"}, group},
		"comrades no area": {comrades, []string{dura, "30000", dru, "30", "0"}, SkillMonsterSelfEffect{}},
		"another shape":    {comrades, []string{dura, "15000", efr, "1", "2", "100", "4", "0", "1", dru, "10", "0"}, SkillMonsterSelfEffect{}},
		"without itself":   {comrades, []string{dura, "15000", efr, "1", "7", "100", "4", "0", "2", dru, "10", "0"}, SkillMonsterSelfEffect{}},
	} {
		row, ok := loadDuplicateRows(t, bossSelfRow(tc.changes, tc.program...)).SkillByID(34681)
		if !ok || row.MonsterSelfEffect != tc.want {
			t.Errorf("%s: loaded %v, effect %+v, want %+v", name, ok, row.MonsterSelfEffect, tc.want)
		}
	}
}

/*
================
TestShippedBossSelfEffects

The fourteen shipped rows: six strengths of the Togui General, eight of the
Ghost Beast.
================
*/
func TestShippedBossSelfEffects(t *testing.T) {
	const physicalDamageGroup = 202
	clientdata.RequireGameDataImport(t, "god")
	skills := NewTextdataSkills(gamedatatest.TextdataDir(t))
	check := func(codename string, first, lasts uint32, group bool) {
		row, ok := skills.SkillByCodename(codename)
		want := SkillMonsterSelfEffect{Pinned: true, Group: group, Drawn: true, Overlap: physicalDamageGroup, Tag: tagTimedDamageRate, First: first}
		if !ok || row.MonsterSelfEffect != want || row.EffectDurationMs != lasts || !row.TimingPinned {
			t.Errorf("%s: loaded %v, %+v for %d ms", codename, ok, row.MonsterSelfEffect, row.EffectDurationMs)
		}
	}
	for _, tier := range []string{"A1", "A2", "B1", "B2", "C1", "C2"} {
		check("MSKILL_GOD_TOGUI_TOGUIGENERAL_"+tier+"_ATTACK04", 10, 15000, true)
	}
	for _, tier := range []string{"A1", "A2", "A3", "A4", "B1", "B2", "B3", "B4"} {
		check("MSKILL_GOD_GHOST_BEAST_"+tier+"_ATTACK03", 30, 30000, false)
	}
}

/*
================
TestEffectOverlapGroups

Three groups count; the fourth byte, 29 and 35 do not. A later table writes
the word signed.
================
*/
func TestEffectOverlapGroups(t *testing.T) {
	for column, want := range map[string]uint32{
		"0": 0, "203": 203, "51915": 202<<8 | 203, "29": 0, "8960": 0, "-892614455": 203<<16 | 200<<8 | 201, "xxx": 0,
	} {
		if got := effectOverlapGroups(column); got != want {
			t.Errorf("%s = %#x, want %#x", column, got, want)
		}
	}
}
