/*
===========================================================================

bosstimedeffects_test.go - two Forgotten World bosses strengthen on a timer

The published bosses and their skills, driven through the monster leg and
the action tick as production does: nothing in the first minute, then the
authored effect for its authored time, once a minute. The Ghost Beast
strengthens itself, the Togui General every monster in the fight.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	effectTicksPerSecond = 10
	// The boss first chooses soon after the fight starts, and its choices are
	// a few seconds apart: the timer's minute is met within this many more.
	effectSlackSeconds = 12
	comradeCodename    = "MOB_GOD_TOGUI_TOGUICRAZY_A1"
	// Where the third monster stands, out of everybody's sight.
	bystanderAway = 900
)

/*
================
damageEffect

The live damage effect of this skill on a monster, its own or a comrade's.
================
*/
func damageEffect(f helperFight, gid, skill uint32) monster.SelfEffect {
	live, _ := f.rt.Monsters.Get(testDivision, gid)
	for i := range live.SelfEffects {
		for _, effect := range []monster.SelfEffect{live.SelfEffects[i], live.TargetEffects[i]} {
			if effect.Token != 0 && effect.SkillID == skill {
				return effect
			}
		}
	}
	return monster.SelfEffect{}
}

/*
================
runUntilEffect

Steps the fight until the boss carries the effect; the seconds it took. The
player is healed, so the fight lasts as long as the test.
================
*/
func runUntilEffect(t *testing.T, f helperFight, skill uint32, seconds int) int {
	t.Helper()
	for tick := range seconds * effectTicksPerSecond {
		f.c.CurrentHP = testInt64(helperFighterHP)
		f.run(1)
		if damageEffect(f, f.boss.Gid, skill).Token != 0 {
			return tick / effectTicksPerSecond
		}
	}
	t.Fatalf("no effect within %d seconds", seconds)
	return 0
}

/*
================
TestPublishedBossesStrengthenOnceAMinute
================
*/
func TestPublishedBossesStrengthenOnceAMinute(t *testing.T) {
	clientdata.RequireGameDataImport(t, "god")
	dir := gamedatatest.TextdataDir(t)
	refs := monster.LoadMonsterRefs(dir)
	published := enterworld.NewTextdataSkills(dir)
	for _, tc := range []struct {
		boss            string
		skill           string
		physical, lasts uint32
		group           bool
		workers         int
	}{
		{"MOB_GOD_TOGUI_TOGUIGENERAL_A1", "MSKILL_GOD_TOGUI_TOGUIGENERAL_A1_ATTACK04", 10, 15, true, 0},
		{"MOB_GOD_TOGUI_TOGUIGENERAL_C2", "MSKILL_GOD_TOGUI_TOGUIGENERAL_C2_ATTACK04", 10, 15, true, 2},
		{"MOB_GOD_GHOST_BEAST_A1", "MSKILL_GOD_GHOST_BEAST_A1_ATTACK03", 30, 30, false, 0},
		{"MOB_GOD_GHOST_BEAST_B4", "MSKILL_GOD_GHOST_BEAST_B4_ATTACK03", 30, 30, false, 2},
	} {
		t.Run(tc.boss, func(t *testing.T) {
			t.Parallel()
			skill := skillByCodename(t, published, tc.skill)
			f := newHelperFight(t, refs, published, refByCodename(t, refs, tc.boss), tc.workers)
			at := monster.Pose{RegionID: helperRegion, X: 960, Y: 20, Z: 960}
			comradeRef := refByCodename(t, refs, comradeCodename)
			comrade, err := f.rt.Monsters.DevelopmentCreateLeader(testDivision, comradeRef, at, f.clock.NowMs())
			if err != nil {
				t.Fatal(err)
			}
			at.X -= bystanderAway
			bystander, err := f.rt.Monsters.DevelopmentCreateLeader(testDivision, comradeRef, at, f.clock.NowMs())
			if err != nil {
				t.Fatal(err)
			}
			for round := range 2 {
				if took := runUntilEffect(t, f, skill, 60+effectSlackSeconds); round == 0 && took < 59 {
					t.Fatalf("the first effect came after %d seconds, want a minute", took)
				}
				own := damageEffect(f, f.boss.Gid, skill)
				if own.First != tc.physical || own.Second != 0 || own.UntilMs-own.StartedAtMs != int64(tc.lasts)*1000 {
					t.Fatalf("the boss carries %+v", own)
				}
				shared := damageEffect(f, comrade.Gid, skill)
				if (shared.Token != 0) != tc.group || tc.group && (shared.First != tc.physical || shared.UntilMs != own.UntilMs || shared.Token == own.Token) {
					t.Fatalf("round %d: the comrade carries %+v beside the boss's %+v", round, shared, own)
				}
				if away := damageEffect(f, bystander.Gid, skill); away.Token != 0 {
					t.Fatalf("a monster outside the fight carries %+v", away)
				}
				f.run((int(tc.lasts) + 1) * effectTicksPerSecond)
				if left := damageEffect(f, f.boss.Gid, skill); left.Token != 0 {
					t.Fatalf("the effect stayed past its time: %+v", left)
				}
				if left := damageEffect(f, comrade.Gid, skill); left.Token != 0 {
					t.Fatalf("the comrade's effect stayed past its time: %+v", left)
				}
			}
		})
	}
}

/*
================
skillByCodename

The number the published data gives a skill. A later boss's moves between
builds.
================
*/
func skillByCodename(t *testing.T, published *enterworld.TextdataSkills, codename string) uint32 {
	t.Helper()
	row, ok := published.SkillByCodename(codename)
	if !ok {
		t.Fatalf("no skill %s", codename)
	}
	return row.ID
}

/*
================
refByCodename
================
*/
func refByCodename(t *testing.T, refs map[uint32]monster.MonsterRef, codename string) uint32 {
	t.Helper()
	for id, ref := range refs {
		if ref.Codename == codename {
			return id
		}
	}
	t.Fatalf("no monster %s", codename)
	return 0
}
