/*
===========================================================================

balance_sample_test.go - exercise the Job and hunting sample boundaries

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
)

const (
	sampleHealth      = 10000
	sampleHunterKind  = 3
	sampleMonsterWord = 0xc6
	sampleLevelXP     = 100
)

/*
================
TestBalanceHunterSources
================
*/
func TestBalanceHunterSources(t *testing.T) {
	var stats killStatTracker
	hunter := &enterworld.Character{RuntimeOnly: true}
	hunter.Job.Type = domain.JobHunter
	strike := playerStrike{victim: &enterworld.Character{}, killer: deathKiller{player: hunter}}
	stats.noteHunter(strike, sampleHealth, sampleHealth, true)
	hunter.RuntimeOnly = false
	stats.noteHunter(strike, sampleHealth, sampleHealth, true)
	strike.killer = deathKiller{monster: &monster.Instance{Ref: monster.MonsterRef{TidWord: sampleMonsterWord, TypeID4: sampleHunterKind}}}
	stats.noteHunter(strike, sampleHealth, 1, true)
	strike.victim.RuntimeOnly = true
	stats.noteHunter(strike, sampleHealth, sampleHealth, true)
	strike.victim.RuntimeOnly = false
	strike.linkedShare = true
	stats.noteHunter(strike, sampleHealth, sampleHealth, true)
	got := stats.takeBalance()
	if got.escort != (hunterTotals{1, 1, 1, sampleHealth}) || got.ambush != (hunterTotals{1, 0, 1, 1}) {
		t.Fatalf("misclassified kills %+v", got)
	}
	if stats.takeBalance() != (balanceSample{}) {
		t.Fatal("samples counted twice")
	}
}

/*
================
TestBalanceHuntLevelCrossing
================
*/
func TestBalanceHuntLevelCrossing(t *testing.T) {
	var stats killStatTracker
	levels := combatRewardLevels{exp: map[int64]int64{huntFirst: sampleLevelXP, huntEnd - 1: sampleLevelXP}}
	c := killStatCharacter(1, huntFirst)
	half := int64(sampleLevelXP / 2)
	c.Experience = &half
	actor := rewardActor{character: c}
	stats.noteHunt(huntProgress{huntFirst, 0}, actor, levels)
	*c.Level = huntEnd
	actor.party = &RewardParty{Members: []uint32{1, 2}}
	stats.noteHunt(huntProgress{huntEnd - 1, half}, actor, levels)
	stats.noteHunt(huntProgress{huntEnd, 0}, actor, levels)
	for _, h := range stats.takeBalance().hunts {
		if h.awards != 1 || h.levels != 0.5 {
			t.Fatalf("incorrect half-level credit %+v", h)
		}
	}
}

/*
================
TestBalanceHuntSessionDenominator
================
*/
func TestBalanceHuntSessionDenominator(t *testing.T) {
	solo, member := killStatCharacter(1, huntFirst), killStatCharacter(2, huntFirst)
	absent, capped := killStatCharacter(3, huntFirst), killStatCharacter(4, huntEnd)
	rt := &Runtime{KillStats: true}
	rt.deps = killStatRosterDeps{roster: []*enterworld.Character{solo, member, absent, capped}}
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Members: []uint32{enterworld.ObjectIDForCharacter(member), enterworld.ObjectIDForCharacter(absent)}}}
	}
	ids := map[int64]struct{}{solo.ID: {}, member.ID: {}, capped.ID: {}}
	online := rt.appendOnlineSample(nil, testDivision, ids, killStatAccrueEveryMs)
	if len(online) != len(ids) {
		t.Fatalf("ordinary stats dropped an entered character: %d", len(online))
	}
	for _, h := range rt.killStats.takeBalance().hunts {
		if h.onlineMs != killStatAccrueEveryMs {
			t.Fatalf("wrong online time %+v", h)
		}
	}
}
