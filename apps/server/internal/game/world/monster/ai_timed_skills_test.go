/*
===========================================================================

ai_timed_skills_test.go - tests for ai_timed_skills.go

===========================================================================
*/

package monster

import (
	"strings"
	"testing"
)

const (
	// The strongest Flame Cow King's attacks: three ordinary, one timed.
	cowKingTimed    = 35768
	cowKingOrdinary = 35761
	bossTimerMs     = 60000
)

/*
================
TestTimedBossAttacksResolve

The Forgotten World bosses' fourteen timed attacks and fourteen timed self
effects have their skill, each on a one-minute timer. Their summons are ai_health_skills_test.go's.
================
*/
func TestTimedBossAttacksResolve(t *testing.T) {
	found := 0
	for _, rows := range aiSkillBindings {
		for _, binding := range rows {
			if !strings.HasPrefix(binding.Codename, "MSKILL_GOD_") || binding.SkillID == 0 || binding.ConditionType == 0 {
				continue
			}
			found++
			if binding.ConditionType != 1 || binding.Data != bossTimerMs || !SkillOnTimer(binding.SkillID) {
				t.Fatalf("boss attack %+v is not on its one-minute timer", binding)
			}
		}
	}
	if found != 28 {
		t.Fatalf("resolved boss skills = %d, want 28", found)
	}
	if SkillOnTimer(cowKingOrdinary) || SkillOnTimer(0) {
		t.Fatal("an ordinary attack is on a timer")
	}
	// A health-band skill (Ivy's) is not a timed one.
	if SkillOnTimer(10522) {
		t.Fatal("a health-band skill is on a timer")
	}
}

/*
================
TestSkillTimersFollowTheCarriedSkill

A boss without any tactics, as the arena and a GM spawn it, still finds its
timer. A nest that has its own keeps it, and a monster with no timed skill
has none.
================
*/
func TestSkillTimersFollowTheCarriedSkill(t *testing.T) {
	boss := Instance{Ref: MonsterRef{DefaultSkillIDs: [10]uint32{cowKingOrdinary, cowKingTimed}}}
	set := SkillTimers(&boss)
	if set == nil || set[0].SkillID != cowKingTimed {
		t.Fatalf("boss timers = %+v, want the timed attack", set)
	}
	boss.Nest = NestRow{Controls: TacticsControls{ID: 38690}, HasControls: true, RetailEvidence: true}
	if got := SkillTimers(&boss); got == nil || *got != nestConditionalTimers(38690) {
		t.Fatalf("nest timers = %+v, want the nest's own", got)
	}
	plain := Instance{Ref: MonsterRef{DefaultSkillIDs: [10]uint32{cowKingOrdinary}}}
	if got := SkillTimers(&plain); got != nil {
		t.Fatalf("ordinary monster has timers: %+v", *got)
	}
}
