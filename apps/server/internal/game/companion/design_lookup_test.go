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
