/*
===========================================================================

ai_timed_skills_test.go - tests for ai_timed_skills.go

===========================================================================
*/

package monster

import "testing"

const (
	// The strongest Flame Cow King. His numbers are this test's own.
	cowKingCode       = "MOB_GOD_FLAME_COWKING_B4"
	cowKingTimedCode  = "MSKILL_GOD_FLAME_COWKING_B4_ATTACK04"
	cowKingSummonCode = "MSKILL_GOD_FLAME_COWKING_B4_ATTACK05"
	cowKingTimed      = 902
	cowKingSummon     = 903
	cowKingOrdinary   = 901
	bossTimerMs       = 60000
)

/*
================
cowKing

The boss as the monsters' load makes him, without any nest.
================
*/
func cowKing() Instance {
	ref := MonsterRef{Codename: cowKingCode, DefaultSkillIDs: [10]uint32{cowKingOrdinary, cowKingTimed, cowKingSummon}}
	BindBossSkills(&ref, map[uint32]string{cowKingTimed: cowKingTimedCode, cowKingSummon: cowKingSummonCode})
	return Instance{Ref: ref}
}

/*
================
TestNamedBossSkillsKeepTheirConditions

The Forgotten World bosses' fourteen timed attacks and fourteen timed self
effects wait for a one-minute timer; the other twenty call helpers at a share
of health (ai_health_skills_test.go).
================
*/
func TestNamedBossSkillsKeepTheirConditions(t *testing.T) {
	timed := 0
	for _, rows := range aiSkillBindings {
		for _, binding := range rows {
			if aiNamedSkills[binding.Codename] == 0 || binding.ConditionType == 0 {
				continue
			}
			timed++
			if binding.ConditionType != 1 || binding.Data != bossTimerMs || binding.SkillID != 0 {
				t.Fatalf("boss attack %+v is not on its one-minute timer", binding)
			}
		}
	}
	if timed != 28 {
		t.Fatalf("timed boss skills = %d, want 28", timed)
	}
}

/*
================
TestBossesCarryTheirTimers

A boss without any tactics, as the arena and a GM spawn it, still has its
timer, and only the timed attack waits for it. A nest that has timers of its
own keeps them; a copy left without skills, and any other monster, has none.
================
*/
func TestBossesCarryTheirTimers(t *testing.T) {
	boss := cowKing()
	set := SkillTimers(&boss)
	if set == nil || set[0].SkillID != cowKingTimed || set[0].Codename != cowKingTimedCode {
		t.Fatalf("boss timers = %+v, want the timed attack", set)
	}
	for skill, timed := range map[uint32]bool{cowKingTimed: true, cowKingOrdinary: false, cowKingSummon: false, 0: false} {
		if SkillOnTimer(&boss.Ref, skill) != timed {
			t.Errorf("skill %d on a timer = %v", skill, !timed)
		}
	}
	boss.Nest = NestRow{Controls: TacticsControls{ID: 38690}, HasControls: true, RetailEvidence: true}
	if got := SkillTimers(&boss); got == nil || *got != nestConditionalTimers(38690) {
		t.Fatalf("nest timers = %+v, want the nest's own", got)
	}
	bare := cowKing()
	bare.Ref.DefaultSkillIDs = [10]uint32{}
	plain := Instance{Ref: MonsterRef{DefaultSkillIDs: [10]uint32{cowKingTimed}}}
	if SkillTimers(&bare) != nil || SkillTimers(&plain) != nil || SkillOnTimer(&plain.Ref, cowKingTimed) {
		t.Fatal("a monster without the boss's skills has his timers")
	}
}
