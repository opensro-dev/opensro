/*
===========================================================================

quests_test.go - the quest rewards the catalogue publishes

===========================================================================
*/
package catalogue

import (
	"fmt"
	"math"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/tier"
)

/*
================
TestQuestRewardsPublishWhatTheBetaPays

Issue #2539: the website showed the native EXP/SP while the server pays
them times the beta growth band. The export now prices each quest at
its own level with the grant's own GrowthRates (priceQuest): a quest
in a fixed band publishes the banded amounts beside the native ones (a
reward that fills its level and leaves the band counts natively there), a
quest outside every band publishes no paidExp (its EXP is native,
though its skill EXP still takes the flat rate), and with the beta off
nothing publishes a paid amount at all.
================
*/
func TestQuestRewardsPublishWhatTheBetaPays(t *testing.T) {
	tier.Long(t, "quest rewards publish the beta-paid amounts")
	dir := gamedatatest.TextdataDir(t)
	catalog := quest.NewCatalog(dir)
	defs, err := quest.LoadDefinitions(catalog, enterworld.NewTextdataItems(dir))
	if err != nil {
		t.Fatal(err)
	}
	listed := []string{}
	targetLevel := 0
	for _, def := range defs.All() {
		listed = append(listed, def.Codename)
		if targetLevel == 0 && def.RewardExp > 0 && def.Level >= 1 {
			targetLevel = int(def.Level)
		}
	}
	// A road quest pays its table's own amounts: no band and no rate.
	road := map[string]bool{}
	for _, def := range defs.All() {
		road[def.Codename] = def.Road
	}
	if targetLevel == 0 {
		t.Fatal("no quest with an EXP reward in the shipped definitions")
	}
	source := QuestSource{Catalog: catalog, Definitions: defs, Text: func(string) string { return "" },
		ItemID: func(string) uint32 { return 1 }, Listed: listed, Levels: enterworld.NewTextdataLevels(dir)}

	t.Setenv(progression.EnvBetaGrowth, "on")
	t.Setenv(progression.EnvBetaGrowthBands, fmt.Sprintf("%d-%d:1639", targetLevel, targetLevel))
	t.Setenv(progression.EnvBetaSkillExpRate, "100")
	need, known := source.Levels.ExpRequired(int64(targetLevel))
	if !known {
		t.Fatalf("level %d has no table row", targetLevel)
	}
	found := 0
	for _, q := range BuildQuests(source) {
		if q.Level == targetLevel && q.Rewards.Exp > 0 {
			found++
			checkBandedQuest(t, q, need)
			continue
		}
		if q.Rewards.PaidExp != 0 {
			t.Errorf("%s (level %d) published paidExp %d outside the level-%d band", q.Codename, q.Level, q.Rewards.PaidExp, targetLevel)
		}
		if road[q.Codename] {
			if q.Rewards.PaidSkillExp != 0 {
				t.Errorf("%s published paidSkillExp %d for a road quest", q.Codename, q.Rewards.PaidSkillExp)
			}
			continue
		}
		if q.Rewards.SkillExp > 0 {
			if want := q.Rewards.SkillExp * 100; q.Rewards.PaidSkillExp != want {
				t.Errorf("%s (level %d) paidSkillExp %d, want %d (the flat rate alone outside a band)", q.Codename, q.Level, q.Rewards.PaidSkillExp, want)
			}
		}
	}
	if found == 0 {
		t.Fatalf("no level-%d quest with an EXP reward was exported", targetLevel)
	}

	t.Setenv(progression.EnvBetaGrowth, "off")
	for _, q := range BuildQuests(source) {
		if q.Rewards.PaidExp != 0 || q.Rewards.PaidSkillExp != 0 {
			t.Fatalf("beta off published paid rewards on %s: %+v", q.Codename, q.Rewards)
		}
	}
}

/*
================
checkBandedQuest

A quest in the 1639 band, published at a skill rate of 100. Past the level's
own need the band ends and the rest of both rewards is native.
================
*/
func checkBandedQuest(t *testing.T, q Quest, need int64) {
	t.Helper()
	const band, flat = 1639, 100
	exp, inBand := q.Rewards.Exp*band, 1.0
	if exp >= need {
		inBand = float64(need) / band / float64(q.Rewards.Exp)
		exp = need + int64(float64(q.Rewards.Exp)-float64(need)/band)
	}
	if q.Rewards.PaidExp != exp {
		t.Errorf("%s paidExp %d, want %d (native %d, x %d up to %d)", q.Codename, q.Rewards.PaidExp, exp, q.Rewards.Exp, band, need)
	}
	skillExp := float64(q.Rewards.SkillExp) * flat * (inBand*band + 1 - inBand)
	if math.Abs(float64(q.Rewards.PaidSkillExp)-skillExp) > 1 {
		t.Errorf("%s paidSkillExp %d, want %.0f (native %d, %.2f of it in the band)", q.Codename, q.Rewards.PaidSkillExp, skillExp, q.Rewards.SkillExp, inBand)
	}
}

/*
================
capLevels

Level 90 needs 281,672,373 EXP; level 91 is priced but out of reach.
================
*/
type capLevels struct{}

func (capLevels) SkillPointCost(int64) (int64, bool)  { return 0, false }
func (capLevels) MonsterExpBasis(int64) (int64, bool) { return 0, false }
func (capLevels) ExpRequired(level int64) (int64, bool) {
	return 281_672_373, level == 90 || level == 91
}

/*
================
TestQuestPriceStopsAtTheShardsLastLevel

A quest worth more than the last level is paid at that level's rate to the
end, as the grant is: 100 skill EXP x 748 x 2.
================
*/
func TestQuestPriceStopsAtTheShardsLastLevel(t *testing.T) {
	const lastLevel = 90
	bands, err := progression.ParseGrowthBands("1-90:748")
	if err != nil {
		t.Fatal(err)
	}
	q := Quest{Level: lastLevel, Rewards: QuestRewards{Exp: 500_000, SkillExp: 100}}
	priceQuest(&q, progression.GrowthRates{Enabled: true, SkillExpRate: 2, Bands: bands}, capLevels{}, lastLevel)
	if q.Rewards.PaidSkillExp != 100*748*2 {
		t.Errorf("published %d skill EXP, want %d", q.Rewards.PaidSkillExp, 100*748*2)
	}
}
