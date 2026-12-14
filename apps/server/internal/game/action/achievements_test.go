/*
===========================================================================

achievements_test.go - the achievement tracker: kills advance, every
condition completes, the reward title lands (#3502 slice C)

===========================================================================
*/
package action

import (
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/achievement"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// fixtureAchievementRows are two generated-table achievements the
// tracker tests read through: a one-kill unique (monster 1950) and
// a two-monster boss set (42388 twice, 42389 once).
const fixtureAchievementRows = "# opensro-achievements-v1 fixture\n" +
	"A\t13\tACHIEVE_UNIQUE_MOB_SNAKE_SLAYER\n" +
	"A\t22\tACHIEVE_REQ_BOSS_DUNGEON_02\n" +
	"C\t13\t26\t10\t1\t1950\n" +
	"C\t22\t31\t10\t2\t42388\n" +
	"C\t22\t32\t10\t1\t42389\n" +
	"R\t13\t5\n" +
	"R\t22\t1\n"

/*
==================
initFixtureAchievements
==================
*/
func initFixtureAchievements(t *testing.T) {
	t.Helper()
	loadAchievementFixture(t, fixtureAchievementRows)
}

/*
==================
loadAchievementFixture

Point game/achievement's one package-wide load at the given rows, beside
the fixture title table the reward grants resolve through, and unload it
when the test ends. Without the unload the table outlives the test: a
later test in the same package run whose character levels up completes
a fixture achievement and finds its completion notice among the frames
it checks (the return scroll tests saw "[Jupiter's Warrior]").
==================
*/
func loadAchievementFixture(t *testing.T, rows string) {
	t.Helper()
	initFixtureTitles(t)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "achievements.txt"), []byte(rows), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := achievement.InitAchievements(dir); err != nil {
		t.Fatal(err)
	}
	// A folder without the file loads the empty set (InitAchievements).
	unloaded := filepath.Join(dir, "unloaded")
	t.Cleanup(func() {
		if err := achievement.InitAchievements(unloaded); err != nil {
			t.Error(err)
		}
	})
}

/*
==================
TestAchievementKillGrantsTheRewardTitle

One credited kill of the named unique completes its achievement in
the same drain and the reward title stands owned at the kill's
instant.
==================
*/
func TestAchievementKillGrantsTheRewardTitle(t *testing.T) {
	initFixtureAchievements(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())

	rt.trackAchievementKills(testDivision, &monsterSettlement{achievementKills: []achievementKill{
		{killer: c, monsterRefObjID: 1950, nowMs: 1_700_000_000_000},
	}})
	if !c.AchievementCompleted(13) {
		t.Fatal("the snake kill did not complete its achievement")
	}
	if got := c.AchievementProgressFor(26); got != 1 {
		t.Fatalf("condition progress = %d, want 1", got)
	}
	owned := c.OwnedRows()
	if len(owned) != 1 || owned[0].ID != 5 || owned[0].GrantedAtMs != 1_700_000_000_000 {
		t.Fatalf("owned titles %+v, want title 5 at the kill instant", owned)
	}
}

/*
==================
TestAchievementNeedsEveryCondition

A multi-condition achievement completes only when every condition
stands at its required value; a partial set grants nothing.
==================
*/
func TestAchievementNeedsEveryCondition(t *testing.T) {
	initFixtureAchievements(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())

	rt.trackAchievementKills(testDivision, &monsterSettlement{achievementKills: []achievementKill{{killer: c, monsterRefObjID: 42388, nowMs: 10}}})
	rt.trackAchievementKills(testDivision, &monsterSettlement{achievementKills: []achievementKill{{killer: c, monsterRefObjID: 42389, nowMs: 20}}})
	if c.AchievementCompleted(22) || c.OwnsTitle(1) {
		t.Fatal("a half-met achievement completed or granted")
	}
	if got := c.AchievementProgressFor(31); got != 1 {
		t.Fatalf("first boss condition = %d, want 1 of 2", got)
	}
	rt.trackAchievementKills(testDivision, &monsterSettlement{achievementKills: []achievementKill{{killer: c, monsterRefObjID: 42388, nowMs: 30}}})
	if !c.AchievementCompleted(22) || !c.OwnsTitle(1) {
		t.Fatal("the completing kill did not finish the achievement")
	}
	if owned := c.OwnedRows(); len(owned) != 1 || owned[0].GrantedAtMs != 30 {
		t.Fatalf("owned titles %+v, want the grant at the completing kill", owned)
	}
}

/*
==================
TestAchievementProgressCapsAtRequired

Progress stops at a condition's required value, so extra kills of a
met monster cannot run a count past its requirement.
==================
*/
func TestAchievementProgressCapsAtRequired(t *testing.T) {
	initFixtureAchievements(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())

	rt.trackAchievementKills(testDivision, &monsterSettlement{achievementKills: []achievementKill{
		{killer: c, monsterRefObjID: 42388, nowMs: 10},
		{killer: c, monsterRefObjID: 42388, nowMs: 11},
		{killer: c, monsterRefObjID: 42388, nowMs: 12},
	}})
	if got := c.AchievementProgressFor(31); got != 2 {
		t.Fatalf("condition progress = %d, want the cap 2", got)
	}
	if c.AchievementCompleted(22) {
		t.Fatal("the capped condition completed the achievement alone")
	}
}

/*
==================
TestAchievementCompletionGrantsOnce

After completion the achievement's conditions stop advancing and a
later kill rewrites nothing: the first grant's instant stands.
==================
*/
func TestAchievementCompletionGrantsOnce(t *testing.T) {
	initFixtureAchievements(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())

	rt.trackAchievementKills(testDivision, &monsterSettlement{achievementKills: []achievementKill{{killer: c, monsterRefObjID: 1950, nowMs: 111}}})
	rt.trackAchievementKills(testDivision, &monsterSettlement{achievementKills: []achievementKill{{killer: c, monsterRefObjID: 1950, nowMs: 222}}})
	owned := c.OwnedRows()
	if len(owned) != 1 || owned[0].GrantedAtMs != 111 {
		t.Fatalf("owned titles %+v, want the first grant to stand", owned)
	}
	if got := c.AchievementProgressFor(26); got != 1 {
		t.Fatalf("completed condition advanced to %d, want 1", got)
	}
	if got := len(c.Achievements.Completed); got != 1 {
		t.Fatalf("completed rows = %d, want 1", got)
	}
}

/*
==================
TestAchievementUntrackedKillCreatesNoState

A kill no tracked condition names leaves the record untouched: the
achievement state stays nil, so an untracked character persists
exactly as it did before the slice.
==================
*/
func TestAchievementUntrackedKillCreatesNoState(t *testing.T) {
	initFixtureAchievements(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())

	rt.trackAchievementKills(testDivision, &monsterSettlement{achievementKills: []achievementKill{{killer: c, monsterRefObjID: 999999, nowMs: 10}}})
	if c.Achievements != nil {
		t.Fatalf("an untracked kill created state: %+v", c.Achievements)
	}
}

/*
==================
TestAchievementKillRecordedOnlyForCountedHuntedKills

The settlement records a kill for the tracker only when its counting
switch stands on (the GM kill lane settles with it off) and the
monster was hunted, not conjured; the drain then grants as usual.
==================
*/
func TestAchievementKillRecordedOnlyForCountedHuntedKills(t *testing.T) {
	rt, clock, killer, mob := newCombatTestRuntimeAtLevel(t, 100, 85)
	*killer.Level = 85
	*killer.MaxLevel = 85
	rt.deps.(*enterworld.Deps).Items = shippedItems(t)
	roster := rt.monsterRewardRoster(testDivision, killer, clock.NowMs())
	gid := enterworld.ObjectIDForCharacter(killer)
	impact := simulation.MonsterDamageResult{
		Fatal:    true,
		Instance: mob,
		Contributions: []simulation.MonsterContribution{
			{CreditGID: gid, Damage: mob.EffectiveMaxHP()},
		},
	}
	settled := rt.settleMonsterInsideDoorCounted(testDivision, killer, roster, impact, monster.Pose{}, clock.NowMs(), true)
	if len(settled.achievementKills) != 1 || settled.achievementKills[0].killer != killer {
		t.Fatalf("a counted hunted kill recorded %+v", settled.achievementKills)
	}
	if got := settled.achievementKills[0].monsterRefObjID; got != mob.Ref.RefObjID {
		t.Fatalf("recorded monster = %d, want %d", got, mob.Ref.RefObjID)
	}
	gm := rt.settleMonsterInsideDoorCounted(testDivision, killer, roster, impact, monster.Pose{}, clock.NowMs(), false)
	if len(gm.achievementKills) != 0 {
		t.Fatalf("a GM-lane kill recorded %+v", gm.achievementKills)
	}
	impact.Instance.GMSpawned = true
	conjured := rt.settleMonsterInsideDoorCounted(testDivision, killer, roster, impact, monster.Pose{}, clock.NowMs(), true)
	if len(conjured.achievementKills) != 0 {
		t.Fatalf("a conjured monster's kill recorded %+v", conjured.achievementKills)
	}
}
