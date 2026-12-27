/*
===========================================================================

monstertimedskill_test.go - a boss's timed attack comes once a minute

The reported Flame Cow King: his fire storm takes half the target's hit
points on top of its damage, and was drawn like any other attack.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// cowKingRef is MOB_GOD_FLAME_COWKING_B4, cowKingStorm its timed attack.
	cowKingRef   = 50588
	cowKingStorm = 35768
	stormTimerMs = 60000
	// The fight: ten minutes, one choice every three seconds.
	fightMs  = 600000
	choiceMs = 3000
)

/*
================
nextBossAttack

The mover's order: a due timer first, then the weighted choice.
================
*/
func nextBossAttack(t *testing.T, rt *Runtime, m monster.Instance, sample float64, nowMs int64) uint32 {
	t.Helper()
	if skill, due := rt.Monsters.SelectConditionalSkill(testDivision, m.Gid, nowMs); due {
		plan, ok := rt.MonsterAttackPlan(m, skill, simulation.AttackPick{})
		if !ok || plan.Reach <= 0 {
			t.Fatalf("the due attack %d has no plan", skill)
		}
		return plan.SkillID
	}
	plan, ok := rt.MonsterAttackPlan(m, 0, simulation.AttackPick{Sample: sample})
	if !ok {
		t.Fatal("no ordinary attack to choose")
	}
	return plan.SkillID
}

/*
================
fightBoss

The times of the timed attack through a ten-minute fight, and the other
attacks used.
================
*/
func fightBoss(t *testing.T, rt *Runtime, m monster.Instance, timed uint32) ([]int64, map[uint32]int) {
	t.Helper()
	var storms []int64
	others := map[uint32]int{}
	for turn := int64(1); turn*choiceMs <= fightMs; turn++ {
		skill := nextBossAttack(t, rt, m, float64(turn%97)/97, turn*choiceMs)
		if skill == timed {
			storms = append(storms, turn*choiceMs)
			continue
		}
		others[skill]++
	}
	return storms, others
}

/*
================
assertOncePerMinute
================
*/
func assertOncePerMinute(t *testing.T, storms []int64) {
	t.Helper()
	last := int64(choiceMs) // the first choice only starts the timer
	for _, at := range storms {
		if at-last < stormTimerMs {
			t.Fatalf("timed attack at %d ms, %d after the last: %v", at, at-last, storms)
		}
		last = at
	}
	if len(storms) != fightMs/stormTimerMs-1 {
		t.Fatalf("timed attacks = %d in ten minutes: %v", len(storms), storms)
	}
}

/*
================
TestBossTimedAttackComesOncePerMinute
================
*/
func TestBossTimedAttackComesOncePerMinute(t *testing.T) {
	const ordinary = 35761
	rt, _, _, m := newCombatTestRuntimeMonsterTuned(t, 100, 1, 0, func(ref *monster.MonsterRef) {
		ref.DefaultSkillIDs = [10]uint32{ordinary, cowKingStorm}
	})
	skills := rt.deps.SkillData().(staticSkillSource)
	for _, id := range []uint32{ordinary, cowKingStorm} {
		row := skills[2]
		row.ID, row.AIWeight = id, 100
		skills[id] = row
	}
	storms, others := fightBoss(t, rt, m, cowKingStorm)
	assertOncePerMinute(t, storms)
	if len(others) != 1 || others[ordinary] == 0 {
		t.Fatalf("other attacks = %v, want the ordinary one", others)
	}
}

/*
================
TestPublishedCowKingSavesHisStorm

The published boss with his own rows: the storm once a minute, his three
ordinary attacks in between, and every timed boss attack is the skill the
table names.
================
*/
func TestPublishedCowKingSavesHisStorm(t *testing.T) {
	clientdata.RequireGameDataImport(t, "god")
	dir := gamedatatest.TextdataDir(t)
	ref, ok := monster.LoadMonsterRefs(dir)[cowKingRef]
	if !ok {
		t.Fatal("the published data has no Flame Cow King")
	}
	published := enterworld.NewTextdataSkills(dir)
	storm, ok := published.SkillByID(cowKingStorm)
	if !ok || storm.Codename != "MSKILL_GOD_FLAME_COWKING_B4_ATTACK04" || !storm.RatioDamage.Present {
		t.Fatalf("skill %d = %q", cowKingStorm, storm.Codename)
	}
	rt, _, _, m := newCombatTestRuntimeMonsterTuned(t, 100, 1, 0, func(r *monster.MonsterRef) {
		r.Codename, r.DefaultSkillIDs = ref.Codename, ref.DefaultSkillIDs
	})
	skills := rt.deps.SkillData().(staticSkillSource)
	for _, id := range ref.DefaultSkillIDs {
		if row, exists := published.SkillByID(id); exists && id != 0 {
			skills[id] = row
		}
	}
	storms, others := fightBoss(t, rt, m, cowKingStorm)
	assertOncePerMinute(t, storms)
	if len(others) != 3 {
		t.Fatalf("ordinary attacks used = %v, want three", others)
	}
}
