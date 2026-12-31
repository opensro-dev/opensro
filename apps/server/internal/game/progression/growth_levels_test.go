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

// What that kill is worth past level 89: the part 748 left over, at 2.01.
const leftMin, leftMax = 4_579_000, 4_580_000

/*
================
wallLevels

The shipped level table's rows around level 90: columns 1 and 5.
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
	basis, ok := map[int64]int64{88: 6_550, 89: 6_746, 90: 6_949, 91: 7_157, 92: 7_372, 93: 7_593, 94: 7_821, 95: 8_055, 96: 8_297}[level]
	return basis, ok
}

/*
================
TestOneKillStopsAtTheSlowBand

One unique killed at level 89 fills that level at 748 and what is left of it
counts at level 90's rate, about 2, on every path a gain takes. Priced at 748
throughout, the same kill ran on to level 95.
================
*/
func TestOneKillStopsAtTheSlowBand(t *testing.T) {
	const level, reached = 89, 90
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
			t.Errorf("%s: level %d with %d EXP, want level %d with about 4.58 million", name, *character.Level, *character.Experience, reached)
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
	shown, skill := paidRewards(rates, wallLevels{}, level, uniqueKillExp, 1)
	if left := shown - need; left < leftMin || left > leftMax {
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

One kill spread over level 89 at 748 and level 90 at about 2 earns its skill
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
	_, got := rates.Price(wallLevels{}, Award{Level: 89, Limit: 100, Exp: uniqueKillExp, SkillExp: native})
	if got < want-1 || got > want+1 {
		t.Errorf("a kill over two levels paid %d skill EXP, want %d", got, want)
	}
	const limit = 96
	top, _ := wallLevels{}.ExpRequired(limit)
	atCap := Award{Level: limit, Held: top - 1, Limit: limit, Exp: 5_000, SkillExp: native}
	_, got = rates.Price(wallLevels{}, atCap)
	if want := int64(native * (rates.Bands.multiplier(wallLevels{}, limit) * flat)); got != want {
		t.Errorf("a kill at the last level paid %d skill EXP, want %d", got, want)
	}
}

/*
================
TestSkillPointsKeepASharedRateExactly

Levels 90 and 91 both pay the hunting floor of 20: a kill that ends in the
second is worth 5 skill points and nothing less, whatever share fell to each.
================
*/
func TestSkillPointsKeepASharedRateExactly(t *testing.T) {
	need, _ := wallLevels{}.ExpRequired(90)
	c, rt := standingAt(90, need-21)
	rt.Growth = GrowthRates{Enabled: true, SkillExpRate: 2, HuntSkillFloor: 20, Bands: mustBands(t, wallBands)}
	rt.HuntExperienceUpdater(nil)(c, 100_000, 100, 0)
	if *c.Level != 91 || *c.SkillPoints != 5 || *c.SkillExp != 0 {
		t.Errorf("level %d with %d SP and %d skill EXP, want level 91 with 5 and 0", *c.Level, *c.SkillPoints, *c.SkillExp)
	}
}
