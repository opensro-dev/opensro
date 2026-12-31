/*
===========================================================================

growth_levels_test.go - a gain that fills several levels takes each level's rate

===========================================================================
*/
package progression

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// wallBands is the beta shard's own setting around level 90.
const wallBands = "80-89:748,90-100:kills=20160..20160"

// uniqueKillExp is what one large unique gives, before the shard's rate.
const uniqueKillExp = 2_632_394

/*
================
wallLevels

The shipped level table's rows around level 90.
================
*/
type wallLevels struct{ growthLevels }

func (wallLevels) ExpRequired(level int64) (int64, bool) {
	need, ok := map[int64]int64{
		88: 249_746_989, 89: 265_353_867, 90: 281_672_373, 91: 305_888_332, 92: 331_303_748, 93: 357_968_787,
		94: 385_935_560, 95: 415_258_156, 96: 445_992_756,
	}[level]
	return need, ok
}

func (wallLevels) MonsterExpBasis(level int64) (int64, bool) {
	basis, ok := map[int64]int64{88: 3_336, 89: 3_442, 90: 3_547, 91: 3_740, 92: 3_932, 93: 4_125, 94: 4_318, 95: 4_511, 96: 4_703}[level]
	return basis, ok
}

/*
================
TestOneKillStopsAtTheSlowBand

One unique killed at level 89 fills that level at 748 and what is left of it
counts at level 90's rate, about 4, on every path a gain takes. Priced at 748
throughout, the same kill ran on to level 95.
================
*/
func TestOneKillStopsAtTheSlowBand(t *testing.T) {
	const level, reached = 89, 90
	const leftMin, leftMax = 8_900_000, 9_000_000
	type updater func(*enterworld.Character, int64, int64, uint32) ([]wire.Frame, bool)
	for name, path := range map[string]func(*Runtime) updater{
		"kill":  func(rt *Runtime) updater { return rt.HuntExperienceUpdater(nil) },
		"other": func(rt *Runtime) updater { return rt.ExperienceUpdater() },
		"quest": func(rt *Runtime) updater { return rt.QuestExperienceUpdater(rt.Growth) },
	} {
		character := levelupTestCharacter()
		character.Level, character.MaxLevel, character.Experience = int64Ptr(level), int64Ptr(level), int64Ptr(0)
		rt := NewRuntime(&enterworld.Deps{
			Characters: enterworld.StaticCharacterSource{testDivision: {character}},
			Items:      emptyItemRefs{},
			Levels:     wallLevels{},
		})
		rt.LevelLimit = 100
		rt.Growth = GrowthRates{Enabled: true, Bands: mustBands(t, wallBands)}
		if _, ok := path(rt)(character, uniqueKillExp, 0, 0); !ok {
			t.Fatalf("%s: refused", name)
		}
		if *character.Level != reached || *character.Experience < leftMin || *character.Experience > leftMax {
			t.Errorf("%s: level %d with %d EXP, want level %d with about 9 million", name, *character.Level, *character.Experience, reached)
		}
	}
}

/*
================
TestPaidRewardsMatchTheGrantAcrossLevels

The amount the website shows is what a player who has just reached the
quest's level is paid, also when it runs into a slower band.
================
*/
func TestPaidRewardsMatchTheGrantAcrossLevels(t *testing.T) {
	const level = 89
	rates := GrowthRates{Enabled: true, SkillExpRate: 2, Bands: mustBands(t, wallBands)}
	need, _ := wallLevels{}.ExpRequired(level)
	shown, skill := rates.PaidRewards(wallLevels{}, level, uniqueKillExp, 1)
	if left := shown - need; left < 8_900_000 || left > 9_000_000 {
		t.Fatalf("shown %d, %d past level 89", shown, left)
	}
	character, rt := standingAt(level, 0)
	rt.Growth = rates
	rt.ExperienceUpdater()(character, uniqueKillExp, 1, 0)
	if granted := *character.SkillPoints*SkillExpPerSP + *character.SkillExp; skill != granted {
		t.Fatalf("shown %d skill EXP, granted %d", skill, granted)
	}
}

/*
================
standingAt

A character with this much EXP toward the next level, no skill points, on a
shard that stops at level 100.
================
*/
func standingAt(level, held int64) (*enterworld.Character, *Runtime) {
	c := levelupTestCharacter()
	c.Level, c.MaxLevel, c.Experience = int64Ptr(level), int64Ptr(level), int64Ptr(held)
	c.SkillPoints, c.SkillExp = int64Ptr(0), int64Ptr(0)
	rt := NewRuntime(&enterworld.Deps{
		Characters: enterworld.StaticCharacterSource{testDivision: {c}},
		Items:      emptyItemRefs{},
		Levels:     wallLevels{},
	})
	rt.LevelLimit = 100
	return c, rt
}

/*
================
TestSkillPointsFollowTheLevelsAGainFills

One kill spread over level 89 at 748 and level 90 at about 4 earns its skill
EXP at both rates by the share spent there. A kill at the level the shard
stops at has one EXP of room left: it keeps that level's rate, not that of
the level above, which no band covers.
================
*/
func TestSkillPointsFollowTheLevelsAGainFills(t *testing.T) {
	const native, flat = 100_000, 2
	rates := GrowthRates{Enabled: true, SkillExpRate: flat, Bands: mustBands(t, wallBands)}
	need, _ := wallLevels{}.ExpRequired(89)
	fast := float64(need) / 748 / uniqueKillExp
	slow := rates.Bands.multiplier(wallLevels{}, 90)
	want := int64(native * flat * (fast*748 + (1-fast)*slow))
	_, got := rates.price(wallLevels{}, award{level: 89, limit: 100, exp: uniqueKillExp, skillExp: native})
	if got < want-1 || got > want+1 {
		t.Errorf("a kill over two levels paid %d skill EXP, want %d", got, want)
	}
	const limit = 96
	top, _ := wallLevels{}.ExpRequired(limit)
	atCap := award{level: limit, held: top - 1, limit: limit, exp: 5_000, skillExp: native}
	_, got = rates.price(wallLevels{}, atCap)
	if want := int64(native * (rates.Bands.multiplier(wallLevels{}, limit) * flat)); got != want {
		t.Errorf("a kill at the last level paid %d skill EXP, want %d", got, want)
	}
}
