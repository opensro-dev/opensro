/*
===========================================================================

hunt_skill_test.go - rate boundaries, real SP carry and companion escrow

===========================================================================
*/
package progression

import (
	"opensro.online/server/internal/game/enterworld"
	"testing"
)

/*
================
TestHuntSkillFloor
================
*/
func TestHuntSkillFloor(t *testing.T) {
	t.Setenv(EnvBetaGrowth, "on")
	t.Setenv(EnvBetaGrowthBands, "80-89:748,90-100:2")
	t.Setenv(EnvBetaSkillExpRate, "2")
	t.Setenv(EnvHuntSkillFloor, "20")
	rates := BetaGrowthFromEnv()
	for _, tc := range []struct{ level, base, want int64 }{
		{89, 100, 149600}, {90, 100, 2000}, {100, 100, 2000}, {91, 1, 20}, {91, 0, 0}, {91, -1, -1},
	} {
		xp, skill := rates.HuntRewards(nil, tc.level, 5, tc.base)
		want, _ := paidRewards(rates, nil, tc.level, 5, tc.base)
		if xp != want || skill != tc.want {
			t.Fatalf("level %d, base %d: %d/%d", tc.level, tc.base, xp, skill)
		}
	}
	if _, skill := paidRewards(rates, nil, 90, 0, 100); skill != 400 {
		t.Fatal("quest gained hunting floor", skill)
	}
	rates.SkillExpRate = 30
	if _, skill := rates.HuntRewards(nil, 90, 0, 100); skill != 6000 {
		t.Fatal("higher skill rate reduced", skill)
	}
	t.Setenv(EnvHuntSkillFloor, "")
	if _, skill := BetaGrowthFromEnv().HuntRewards(nil, 90, 0, 100); skill != 400 {
		t.Fatal("default changed", skill)
	}
	t.Setenv(EnvHuntSkillFloor, "20")
	t.Setenv(EnvBetaGrowth, "off")
	if _, skill := BetaGrowthFromEnv().HuntRewards(nil, 90, 0, 100); skill != 100 {
		t.Fatal("vanilla changed", skill)
	}
}

/*
================
TestHuntSkillCarryAndEscrow
================
*/
func TestHuntSkillCarryAndEscrow(t *testing.T) {
	for _, model := range []string{"CHAR_CH_MAN_ADVENTURER", "CHAR_EU_W_TRADE"} {
		c := levelupTestCharacter()
		c.ModelCodename = model
		c.Level = int64Ptr(100)
		c.SkillExp = int64Ptr(399)
		rt := newTestRuntime(c)
		rt.LevelLimit = 100
		rt.Growth = GrowthRates{Enabled: true, HuntSkillFloor: 20, SkillExpRate: 2, Bands: mustBands(t, "90-100:2")}
		grant := rt.HuntExperienceUpdater(nil)
		for range 4 {
			grant(c, 0, 25, 123)
		}
		if *c.SkillPoints != 5 || *c.SkillExp != 399 {
			t.Fatal("split award", model, *c.SkillPoints, *c.SkillExp)
		}
		grant = rt.HuntExperienceUpdater(func(owner *enterworld.Character, paid int64) int64 {
			if owner != c || paid != 2000 {
				t.Fatal("wrong escrow basis", paid)
			}
			return paid - 400
		})
		grant(c, 0, 100, 123)
		if *c.SkillPoints != 9 || *c.SkillExp != 399 {
			t.Fatal("escrow", model, *c.SkillPoints, *c.SkillExp)
		}
	}
}
