/*
===========================================================================

skill_progress_test.go - SP comparison and privacy at the level boundary

===========================================================================
*/
package main

import (
	"slices"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
)

/*
================
TestSkillProgress
================
*/
func TestSkillProgress(t *testing.T) {
	const division = "shard"
	g := gameplayPlane{divisionID: division, deps: &enterworld.Deps{}}
	bands, err := progression.ParseGrowthBands("80-89:748,90-100:2")
	if err != nil {
		t.Fatal(err)
	}
	quote := g.skillProgress(progression.GrowthRates{Enabled: true, Bands: bands, SkillExpRate: 2, HuntSkillFloor: 20})
	level, available, progress := int64(89), int64(411), int64(399)
	c := &enterworld.Character{Level: &level, SkillPoints: &available, SkillExp: &progress, Masteries: []enterworld.CharacterMastery{{Level: 88}, {Level: 32}}}
	if quote("other", c) != nil || quote(division, nil) != nil {
		t.Fatal("unbound query answered")
	}
	want := []string{"Lv 89 | 411 SP available | Next SP: 399/400 Skill EXP", "Mastery gap: 1 | 100 base hunt Skill EXP = 374.00 SP before bonuses"}
	if got := quote(division, c); !slices.Equal(got, want) {
		t.Fatal(got)
	}
	level = 90
	if got := quote(division, c); got[1] != "Mastery gap: 2 | 100 base hunt Skill EXP = 5.00 SP before bonuses" {
		t.Fatal(got)
	}
	if available != 411 || progress != 399 {
		t.Fatal("quote changed the balance")
	}
}
