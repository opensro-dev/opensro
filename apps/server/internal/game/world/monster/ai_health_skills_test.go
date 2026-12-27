/*
===========================================================================

ai_health_skills_test.go - tests for ai_health_skills.go and the helpers'
tactics

===========================================================================
*/

package monster

import (
	"strings"
	"testing"
)

const (
	// The strongest Flame Cow King's summon, and the weakest Undine's.
	cowKingSummon     = 35775
	cowKingSummonCode = "MSKILL_GOD_FLAME_COWKING_B4_ATTACK05"
	ivyHealthSkill    = 10522
)

/*
================
TestThreeBossesCallHelpers

Every tier of the three bosses has its summon at its share of health; the
Undine's stay unresolved.
================
*/
func TestThreeBossesCallHelpers(t *testing.T) {
	bosses := map[string]struct {
		share uint32
		tiers int
	}{
		"MSKILL_GOD_TOGUI_TOGUICAPTAIN_": {50, 6},
		"MSKILL_GOD_TOGUI_TOGUIELDER_":   {20, 6},
		"MSKILL_GOD_FLAME_COWKING_":      {20, 8},
	}
	found := map[string]int{}
	for skill, set := range bossHealthBySkill {
		for _, binding := range set {
			if binding.SkillID != skill {
				continue
			}
			family := binding.Codename[:strings.LastIndex(binding.Codename, "_ATTACK")-len("A1")]
			want, known := bosses[family]
			if !known || binding.ConditionType != 0 || binding.Data != want.share {
				t.Errorf("unexpected health skill %+v", binding)
			}
			found[family]++
		}
	}
	for family, want := range bosses {
		if found[family] != want.tiers {
			t.Errorf("%s: %d tiers, want %d", family, found[family], want.tiers)
		}
	}
}

/*
================
TestHealthSkillsPreferTheNest

A nest's own rows win; a boss without any finds its summon by the skill it
carries; any other monster has none, Ivy's copy without a nest included.
================
*/
func TestHealthSkillsPreferTheNest(t *testing.T) {
	boss := Instance{Ref: MonsterRef{DefaultSkillIDs: [10]uint32{cowKingOrdinary, cowKingSummon}}}
	set := HealthSkills(&boss)
	if set == nil || set[0].SkillID != cowKingSummon || !CallsHelpers(boss.Ref) {
		t.Fatalf("boss health skills = %+v", set)
	}
	boss.Nest.ConditionalSkills[0] = ConditionalSkill{TacticsID: 1, SkillID: 66}
	if got := HealthSkills(&boss); got == nil || got[0].SkillID != 66 {
		t.Fatalf("nest rows lost: %+v", got)
	}
	for _, skill := range []uint32{cowKingOrdinary, cowKingTimed, ivyHealthSkill} {
		other := Instance{Ref: MonsterRef{DefaultSkillIDs: [10]uint32{skill}}}
		if HealthSkills(&other) != nil || CallsHelpers(other.Ref) {
			t.Fatalf("skill %d calls helpers", skill)
		}
	}
}

/*
================
TestSummonAdmittedNeedsTheSpentRow

The boss may begin the summon its health row chose, alive and not already
summoning; no other skill, and nothing before the row was chosen.
================
*/
func TestSummonAdmittedNeedsTheSpentRow(t *testing.T) {
	chosen := Instance{CurrentHP: 1, ConditionalUsed: 1,
		Ref: MonsterRef{Codename: "MOB_GOD_FLAME_COWKING_B4", MaxHP: 100, DefaultSkillIDs: [10]uint32{cowKingSummon}}}
	if !SummonAdmitted(&chosen, cowKingSummonCode) {
		t.Fatal("the chosen summon was refused")
	}
	if SummonAdmitted(&chosen, "MSKILL_GOD_FLAME_COWKING_B4_ATTACK04") || SummonAdmitted(&chosen, "") {
		t.Fatal("another skill was admitted")
	}
	for name, change := range map[string]func(*Instance){
		"unspent":   func(i *Instance) { i.ConditionalUsed = 0 },
		"dead":      func(i *Instance) { i.CurrentHP = 0 },
		"summoning": func(i *Instance) { i.SummonActionUntilMs = 1 },
	} {
		boss := chosen
		change(&boss)
		if SummonAdmitted(&boss, cowKingSummonCode) {
			t.Errorf("%s boss admitted", name)
		}
	}
}

/*
================
TestBossHelpersFightOnSight

Every helper of every tier resolves rows of its own at the grades it is
called with, always aggressive.
================
*/
func TestBossHelpersFightOnSight(t *testing.T) {
	checked := 0
	for code := range summonTacticsByCode {
		if !strings.HasPrefix(code, "MOB_GOD_TOGUI_TOGUI") && !strings.HasPrefix(code, "MOB_GOD_FLAME_") {
			continue
		}
		checked++
		for _, grade := range []uint8{0, 1, 6, 8} {
			got, found := ResolveSummonTactics(MonsterRef{Codename: code}, grade, func() float64 { return 0 })
			if !found || !got.HasControls || got.SightRange < 300 || got.NativeFlags != 0 || !SightAggressive(got.Controls, nil) {
				t.Errorf("%s grade %d: found %v, %+v", code, grade, found, got.Controls)
			}
		}
	}
	if checked != bossHelperTacticsRows {
		t.Fatalf("%d helpers checked, want %d", checked, bossHelperTacticsRows)
	}
}
