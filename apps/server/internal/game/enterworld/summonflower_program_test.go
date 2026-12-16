/*
===========================================================================

summonflower_program_test.go - the Magic POP summon flowers' programs

The five flowers author a field (efr kind 3) whose selection is the
later client's monster bit or the owner's party, and two tags (mc, tmc) the
v1.150 table has no row for. Every one must compile into exactly the effect
it names, and no other row may gain the field lanes by carrying tmc.

===========================================================================
*/

package enterworld

import (
	"strconv"
	"testing"

	"opensro.online/server/internal/game/abnormal"
)

// tagStatusSlow is the later client's sl block (0x736C) the slow flower
// authors. The v1.150 table has the same tag; the row's own Param carries
// its duration, chance and grade.
const tagStatusSlow = 0x736c

/*
================
flowerProgramFields

The v1.696 summon-flower envelope: the timed handler (column 68 = 3), an
active row (column 8 = 2), the flower rows' authored columns 13..15, and a
supplied instruction stream. Taken from skilldata_37200 rows 37193..37197.
================
*/
func flowerProgramFields(tail []uint32) []string {
	fields := make([]string, 118)
	for i := range fields {
		fields[i] = "0"
	}
	fields[0], fields[8], fields[68] = "1", "2", "3"
	fields[13], fields[14], fields[15] = "33", "1000", "1000"
	fields[50], fields[51] = "255", "255"
	for i, value := range tail {
		fields[skilldataColEncodedTail+i] = strconv.FormatUint(uint64(value), 10)
	}
	return fields
}

/*
================
flowerRow

One row through the two producers the loader runs: the offense projection
(BuffModifiers, Heal, the efr/dura projections) and the timed-effect
compiler.
================
*/
func flowerRow(t *testing.T, tail []uint32, duration uint32) SkillRow {
	t.Helper()
	fields := flowerProgramFields(tail)
	row := SkillRow{
		Consumption: SkillConsumption{Pinned: true}, TimingPinned: true,
		ActionCastingTimePinned: true, ActionDurationPinned: true, ReplacementPinned: true,
		EffectDurationMs: duration, EffectDurationPresent: true,
		Abnormal: encodedAbnormalParams(fields),
	}
	parseSkillOffense(fields, &row)
	parseSkillTimedEffect(fields, &row)
	return row
}

/*
================
TestSummonFlowerPrograms

All five flowers: 01 taunt (summonflowertaunt.go), 02 slow, 03 heal,
04 damage rate and 05 incoming reduction, and the near-miss taunt rows
that must stay refused.
================
*/
func TestSummonFlowerPrograms(t *testing.T) {
	const (
		duration   = 600000
		mobField   = SelectMonster
		partyField = SelectCaster | SelectParty
	)
	cases := []struct {
		name  string
		tail  []uint32
		valid bool
		check func(t *testing.T, row SkillRow)
	}{
		{
			name: "02 slow",
			tail: []uint32{tagDura, duration, tagTimedPulse, 2000,
				tagStatusSlow, 600000, 100, 10,
				tagEfr, 3, 1, 200, 8, 0, mobField,
				uint32(skillMultiImpactTag), 3, 1, tagProgramIgnoredOneWord, 1},
			valid: true,
			check: func(t *testing.T, row SkillRow) {
				t.Helper()
				if row.TimedEffect.Field.Select != mobField || row.TimedEffect.Field.Radius != 200 ||
					row.TimedEffect.Field.MaxTargets != 8 || row.TimedEffect.Field.PulseMs != 2000 {
					t.Fatalf("slow flower field %+v", row.TimedEffect.Field)
				}
				if _, present := row.Abnormal.Param(abnormal.Slow); !present {
					t.Fatal("slow flower carries no slow block")
				}
			},
		},
		{
			name: "03 heal",
			tail: []uint32{tagDura, duration, tagTimedPulse, 5000,
				recoveryTagHeal, 0, 3, 0, 3,
				tagEfr, 3, 1, 200, 8, 0, partyField,
				tagProgramIgnoredOneWord, 1},
			valid: true,
			check: func(t *testing.T, row SkillRow) {
				t.Helper()
				if row.TimedEffect.Field.Select != partyField || row.TimedEffect.Field.PulseMs != 5000 {
					t.Fatalf("life flower field %+v", row.TimedEffect.Field)
				}
				if !row.Heal.Present || row.Heal.HPPercent != 3 || row.Heal.MPPercent != 3 {
					t.Fatalf("life flower heal %+v", row.Heal)
				}
			},
		},
		{
			name:  "04 damage rate",
			tail:  []uint32{tagDura, duration, tagTimedDamageRate, 15, 15, tagEfr, 3, 1, 200, 8, 0, partyField, tagProgramIgnoredOneWord, 1},
			valid: true,
			check: func(t *testing.T, row SkillRow) {
				t.Helper()
				if !row.TimedEffect.Attributes.DamageRate || row.TimedEffect.Field.Select != partyField {
					t.Fatalf("rage flower %+v", row.TimedEffect)
				}
			},
		},
		{
			name:  "05 incoming reduction",
			tail:  []uint32{tagDura, duration, tagTimedIncomingReduction, 15, 15, tagEfr, 3, 1, 200, 8, 0, partyField, tagProgramIgnoredOneWord, 1},
			valid: true,
			check: func(t *testing.T, row SkillRow) {
				t.Helper()
				if !row.TimedEffect.IncomingReduction || row.TimedEffect.Field.Select != partyField {
					t.Fatalf("barrier flower %+v", row.TimedEffect)
				}
			},
		},
		{
			// The shipped row's words (SKILL_SUMMON_FLOWER_01, id 33554).
			name: "01 taunt",
			tail: []uint32{tagDura, duration, tagTimedPulse, 2000, tagEfr, 3, 1, 200, 8, 0, mobField,
				uint32(tagStatusThreat), 1000, 0, tagProgramIgnoredOneWord, 1},
			valid: true,
			check: func(t *testing.T, row SkillRow) {
				t.Helper()
				field := row.TimedEffect.Field
				if row.TimedEffect.FieldTaunt != 1000 || field.Select != mobField || field.Radius != 200 ||
					field.MaxTargets != 8 || field.PulseMs != 2000 {
					t.Fatalf("taunt flower %+v", row.TimedEffect)
				}
			},
		},
		{
			name: "a taunt field with a percent word",
			tail: []uint32{tagDura, duration, tagTimedPulse, 2000, tagEfr, 3, 1, 200, 8, 0, mobField,
				uint32(tagStatusThreat), 1000, 5, tagProgramIgnoredOneWord, 1},
			valid: false,
		},
		{
			name: "a taunt field with no puls",
			tail: []uint32{tagDura, duration, tagEfr, 3, 1, 200, 8, 0, mobField,
				uint32(tagStatusThreat), 1000, 0, tagProgramIgnoredOneWord, 1},
			valid: false,
		},
		{
			name: "a taunt on a party field",
			tail: []uint32{tagDura, duration, tagTimedPulse, 2000, tagEfr, 3, 1, 200, 8, 0, partyField,
				uint32(tagStatusThreat), 1000, 0, tagProgramIgnoredOneWord, 1},
			valid: false,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			row := flowerRow(t, tc.tail, duration)
			if row.TimedEffect.Pinned != tc.valid || row.TimedEffect.Field.Present != tc.valid {
				t.Fatalf("admitted %v field %v; want %v", row.TimedEffect.Pinned, row.TimedEffect.Field.Present, tc.valid)
			}
			if tc.check != nil {
				tc.check(t, row)
			}
		})
	}
}

/*
================
TestSummonFlowerIgnoredTagsStayFieldOnly

mc and tmc are accepted only beside a field: a self buff that carries them
keeps its own refusal, so the later client's unknown tag cannot widen a
v1.150 row.
================
*/
func TestSummonFlowerIgnoredTagsStayFieldOnly(t *testing.T) {
	const duration = 600000
	tail := []uint32{tagDura, duration, tagTimedDamageRate, 15, 15,
		tagProgramIgnoredOneWord, 1, uint32(skillMultiImpactTag), 3, 1}
	if row := flowerRow(t, tail, duration); row.TimedEffect.Pinned {
		t.Fatalf("tmc/mc admitted a row with no field: %+v", row.TimedEffect)
	}
}

/*
================
TestMonsterFieldNeedsAStatus

Selector 16's field is a standing status field; a monster field that names
no status block would do nothing to its recipients and is refused.
================
*/
func TestMonsterFieldNeedsAStatus(t *testing.T) {
	const duration = 600000
	tail := []uint32{tagDura, duration, tagEfr, 3, 1, 200, 8, 0, SelectMonster, tagProgramIgnoredOneWord, 1}
	if row := flowerRow(t, tail, duration); row.TimedEffect.Pinned {
		t.Fatalf("a monster field with no status admitted: %+v", row.TimedEffect)
	}
}

/*
================
TestMonsterFieldToleratesTargetRequired

The slow flower authors the target-required column (22) its monster
targeting carries. A monster field accepts it; a party field keeps the
v1.150 refusal, so no old row gains the lane.
================
*/
func TestMonsterFieldToleratesTargetRequired(t *testing.T) {
	const duration = 600000
	for _, tc := range []struct {
		name  string
		sel   uint32
		valid bool
	}{
		{"monster field", SelectMonster, true},
		{"party field", SelectCaster | SelectParty, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fields := flowerProgramFields([]uint32{tagDura, duration, tagStatusSlow, 600000, 100, 10,
				tagEfr, 3, 1, 200, 8, 0, tc.sel, tagProgramIgnoredOneWord, 1})
			fields[22] = "1"
			row := SkillRow{
				Consumption: SkillConsumption{Pinned: true}, TimingPinned: true, ActionCastingTimePinned: true,
				ActionDurationPinned: true, ReplacementPinned: true, EffectDurationMs: duration,
				EffectDurationPresent: true, Abnormal: encodedAbnormalParams(fields),
			}
			parseSkillOffense(fields, &row)
			parseSkillTimedEffect(fields, &row)
			if row.TimedEffect.Pinned != tc.valid {
				t.Fatalf("admitted %v; want %v", row.TimedEffect.Pinned, tc.valid)
			}
		})
	}
}
