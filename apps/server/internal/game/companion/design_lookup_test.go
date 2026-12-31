/*
===========================================================================

design_lookup_test.go - compare pet lookups with every embedded row

===========================================================================
*/
package companion

import (
	"math"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
)

const (
	lookupWolf        = "COS_P_WOLF_100"
	lookupTreeVersion = 2
	lookupRareWeight  = 0.999
	lookupMiddleRoll  = 0.5
)

/*
================
TestAffixCodesMatchDesign

Check gaps and out-of-range options as well as every populated code.
================
*/
func TestAffixCodesMatchDesign(t *testing.T) {
	want := make(map[uint16]AffixDef)
	for _, a := range D.Affixes {
		want[a.Code] = a
	}
	for code := range math.MaxUint16 + 1 {
		id := uint16(code)
		row, exists := want[id]
		got, ok := AffixByCode(id)
		if ok != exists || ok && !reflect.DeepEqual(got, row) {
			t.Fatalf("affix %d returned %+v, %t, want %+v, %t", id, got, ok, row, exists)
		}
	}
}

/*
================
TestSkillIDsMatchDesign

Legacy and sequential skill rows reuse IDs with different effects.
================
*/
func TestSkillIDsMatchDesign(t *testing.T) {
	checkSkillTable(t, D.Skills, legacySkillByID)
	checkSkillTable(t, D.TreeSkills, treeSkillByID)
}

/*
================
checkSkillTable

Every ID must resolve to the original row or stay empty.
================
*/
func checkSkillTable(t *testing.T, rows []SkillDef, index skillIndex) {
	t.Helper()
	want := make(map[uint8]*SkillDef)
	for i := range rows {
		want[rows[i].ID] = &rows[i]
	}
	for id, got := range index {
		if got != want[uint8(id)] {
			t.Fatalf("wrong skill row for ID %d", id)
		}
	}
}

/*
================
TestSelectedPassiveRank

Compare with the public rank calculation for both trees, including gear
that unlocks a higher book without changing the saved training.
================
*/
func TestSelectedPassiveRank(t *testing.T) {
	for _, pet := range D.Pets {
		for _, version := range []uint8{0, lookupTreeVersion} {
			p := &domain.CharacterCOS{Codename: pet.CodenamePrefix + "_017"}
			p.Training.TreeVersion = version
			checkPassiveRanks(t, p, Modifiers{})
			forEachPassiveRank(t, p)
		}
	}
}

/*
================
forEachPassiveRank

Learn each row in workbook order and compare before and after each gear change.
================
*/
func forEachPassiveRank(t *testing.T, p *domain.CharacterCOS) {
	t.Helper()
	for _, s := range SkillsForPet(p) {
		if s.Row < ActiveRowCount || s.MaxLevel == 0 {
			continue
		}
		p.Training.Slotted[s.Row-ActiveRowCount] = uint8(s.Option)
		p.Training.Levels[s.Index()] = s.MaxLevel - 1
		m := Modifiers{}
		m.RowSkillBonus[s.Row] = 1
		checkPassiveRanks(t, p, m)
		checkPassiveRanks(t, p, Modifiers{SkillBonus: 1})
		checkPassiveRanks(t, p, Modifiers{})
	}
}

/*
================
checkPassiveRanks
================
*/
func checkPassiveRanks(t *testing.T, p *domain.CharacterCOS, m Modifiers) {
	t.Helper()
	for row := ActiveRowCount; row < RowCount; row++ {
		s, rank, ok := slottedPassive(p, row, m)
		want := expectedPassive(p, row, m)
		var level uint8
		if want.ID != 0 {
			level = EffectiveLevel(p, want, m)
		}
		if ok != (want.ID != 0) || s.ID != want.ID || rank != level {
			t.Fatalf("%s row %d got book %d rank %d, want %d rank %d", p.Codename, row, s.ID, rank, want.ID, level)
		}
	}
}

/*
================
expectedPassive

Find the highest usable book independently through the public rank query.
================
*/
func expectedPassive(p *domain.CharacterCOS, row int, m Modifiers) SkillDef {
	option := int(p.Training.Slotted[row-ActiveRowCount])
	var best SkillDef
	for _, s := range SkillsForPet(p) {
		slotted := p.Training.TreeVersion >= lookupTreeVersion || s.Option == option
		if slotted && s.Row == row && s.Live() && s.Option > best.Option && EffectiveLevel(p, s, m) > 0 {
			best = s
		}
	}
	return best
}

/*
================
BenchmarkTrainedPetModifiers

One complete modifier pass with all books learned and rare gear in each slot.
================
*/
func BenchmarkTrainedPetModifiers(b *testing.B) {
	degree := D.Gear[len(D.Gear)-1]
	p := &domain.CharacterCOS{Codename: lookupWolf, Level: degree.MinPetLevel}
	p.Training.TreeVersion = lookupTreeVersion
	for _, s := range SkillsForPet(p) {
		p.Training.Levels[s.Index()] = s.MaxLevel
	}
	for slot, item := range degree.Items {
		roll := fixedRoller{0, lookupRareWeight}
		for range degree.MaxBlues {
			roll = append(roll, lookupMiddleRoll, lookupMiddleRoll)
		}
		gear := &p.Training.Gear[slot]
		gear.RefObjID = item.ID
		copy(gear.Options[:], RollGear(degree, slot, 0, &roll))
	}
	for b.Loop() {
		ModifiersFor(p)
	}
}
