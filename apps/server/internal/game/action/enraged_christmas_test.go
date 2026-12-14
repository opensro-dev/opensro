/*
===========================================================================

enraged_christmas_test.go - an Enraged kill inside the native winter event

Port-only, custom (SRO_SERVER_MISSIONS, Phase 3.1). The native Christmas
event (SRO_CHRISTMAS_EVENT, mode winter) and an Enraged unique share the
kill path: the Enraged kill takes the winter EXP bonus like any kill
(F36), never counts for a winter mission, and leaves the winter state
as it found it, while a Snow Slave kill still progresses its mission.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// enragedChristmasBase is Tiger Girl, the variant's base reference.
	enragedChristmasBase = 1954
	// enragedChristmasHP is the fixture's health bar.
	enragedChristmasHP = 1000
)

/*
================
enragedWinterKill

One fatal Enraged kill by c alone, settled at nowMs with the winter event
on; flake pays the Snow Flake Event first. Returns the EXP c was paid and
the winter rows after the kill.
================
*/
func enragedWinterKill(t *testing.T, flake bool) (int64, []progression.WinterMissionState, *Runtime, *enterworld.Character) {
	t.Helper()
	rt, clock, c, mob := newCombatTestRuntimeMonsterTuned(t, enragedChristmasHP, 1, 0, func(ref *monster.MonsterRef) {
		ref.MonsterType = 3
		ref.UniqueBuild = monster.UniqueBuildSTR
		ref.EnragedOf = enragedChristmasBase
		ref.ExpToGive = 4000
	})
	t.Setenv(progression.EnvChristmasEvent, "on")
	t.Setenv(progression.EnvChristmasEventWindow, halloweenTestWindow)
	rt.Christmas = progression.ChristmasEventFromEnv()
	rt.WinterMissionStore = &memoryWinterStore{}
	rt.prepareWinterDivision(testDivision, rt.Now())
	at := rt.Now()
	if flake {
		rt.recordWinterMission(testDivision, progression.WinterTriggerExchange, 100, c.Name, rt.Now())
		at = rt.Now().Add(progression.WinterMissionRewardDelay)
		due := rt.dueWinterRewards(at)
		if len(due) != 1 {
			t.Fatalf("due rewards %+v", due)
		}
		rt.payWinterReward(due[0], at)
	}
	before := rt.WinterMissionProgress(testDivision)
	var paid int64
	rt.UpdateExperience = func(character *enterworld.Character, exp, _ int64, _ uint32) ([]wire.Frame, bool) {
		if character == c {
			paid += exp
		}
		return nil, true
	}
	gid := enterworld.ObjectIDForCharacter(c)
	impact := simulation.MonsterDamageResult{Fatal: true, Instance: mob,
		Contributions: []simulation.MonsterContribution{{CreditGID: gid, Damage: mob.EffectiveMaxHP()}}}
	roster := rt.monsterRewardRoster(testDivision, c, clock.NowMs())
	rt.settleMonsterInsideDoor(testDivision, c, roster, impact, monster.Pose{}, at.UnixMilli())
	after := rt.WinterMissionProgress(testDivision)
	if !winterRowsEqual(before, after) {
		t.Fatalf("the Enraged kill moved the winter missions: %+v -> %+v", before, after)
	}
	return paid, after, rt, c
}

/*
================
winterRowsEqual
================
*/
func winterRowsEqual(a, b []progression.WinterMissionState) bool {
	if len(a) != len(b) || len(a) == 0 {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

/*
================
TestEnragedKillCoexistsWithTheWinterEvent

With the Snow Flake Event paid, the Enraged kill's EXP is the plain
kill's plus the native 20%, once (F36); neither kill counts for the
Snow Slave hunt, and a Snow Slave kill after it still does.
================
*/
func TestEnragedKillCoexistsWithTheWinterEvent(t *testing.T) {
	plain, _, _, _ := enragedWinterKill(t, false)
	raised, rows, rt, c := enragedWinterKill(t, true)
	if plain <= 0 || raised != plain+plain/5 {
		t.Fatalf("Enraged kill EXP %d with the snow flake, %d without: want the native +20%% once", raised, plain)
	}
	hunt := winterRow(rows, progression.WinterMissionSnowSlave)
	if hunt.Count != 0 {
		t.Fatalf("the Snow Slave hunt counts %d after an Enraged kill", hunt.Count)
	}
	slave := monster.Instance{Ref: monster.MonsterRef{Codename: progression.ChristmasSnowSlaveCodename}}
	rt.reportWinterKill(testDivision, c, slave, rt.Now().Add(time.Second).UnixMilli())
	if got := winterRow(rt.WinterMissionProgress(testDivision), progression.WinterMissionSnowSlave); got.Count != 1 {
		t.Fatalf("a Snow Slave kill beside the Enraged hunt counts %d, want 1", got.Count)
	}
}

/*
================
winterRow
================
*/
func winterRow(rows []progression.WinterMissionState, id uint32) progression.WinterMissionState {
	for _, row := range rows {
		if row.ID == id {
			return row
		}
	}
	return progression.WinterMissionState{}
}
