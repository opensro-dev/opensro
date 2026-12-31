/*
===========================================================================

road_test.go - End to end through the shared manager table and the quest transaction.

===========================================================================
*/
package quest

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/testsupport/clientdata"
)

const firstChapter = "QSP_PORT_ROAD_90"

/*
================
TestRoadContracts

TestRoadContracts checks the published budget against the installed level table.
================
*/
func TestRoadContracts(t *testing.T) {
	t.Setenv(EnvRoad, "off")
	if def, ok := dailySpecNamed(firstChapter); !ok || def.AcceptanceUnavailable == "" {
		t.Fatal("available without opt-in")
	}
	t.Setenv(EnvRoad, "on")
	rt := dailyQuestRuntime(t)
	levels := enterworld.NewTextdataLevels(clientdata.RetailTextdataDir(t))
	for l := int64(roadStart); l < RoadCap; l++ {
		code := fmt.Sprintf("QSP_PORT_ROAD_%d", l)
		d, ok := rt.Defs.ByCodename(code)
		if !ok || !d.Road || d.DailyReset || d.MaxCompletions != 1 || d.DivideType != roadShareType || d.AcceptanceUnavailable != "" {
			t.Fatalf("invalid contract %s", code)
		}
		need, _ := levels.ExpRequired(l)
		basis, _ := levels.MonsterExpBasis(l)
		if d.RewardExp != need*2/5 || d.RewardSkillExp != need*80/basis {
			t.Fatalf("level %d price %d/%d for %d/%d", l, d.RewardExp, d.RewardSkillExp, need, basis)
		}
	}
}

/*
================
TestRoadTurnIn

TestRoadTurnIn exercises an upgrade without resetting in-progress quests.
================
*/
func TestRoadTurnIn(t *testing.T) {
	t.Setenv(EnvRoad, "on")
	rt := dailyQuestRuntime(t)
	c := questCharacter()
	level := int64(89)
	c.Level = &level
	if _, err := rt.StartQuest(c, firstChapter); err == nil {
		t.Fatal("accepted early")
	}
	level = 90
	if _, err := rt.StartQuest(c, firstChapter); err != nil {
		t.Fatal(err)
	}
	def, _ := rt.Defs.ByCodename(firstChapter)
	for range def.KillCount {
		rt.CreditKillQuests(c, def.KillMonsterCodenames[0], 0, nil)
	}
	rt.Defs.CloseDailyQuests("rollback")
	if _, err := rt.CompleteNpcQuest(c, firstChapter); err == nil {
		t.Fatal("missing updater fell back to scaled grant")
	}
	calls := 0
	rt.ApplyRoadExperience = func(_ *enterworld.Character, x, s int64, _ uint32) ([]wire.Frame, bool) {
		calls++
		return nil, x == def.RewardExp && s == def.RewardSkillExp
	}
	if _, err := rt.CompleteNpcQuest(c, firstChapter); err != nil {
		t.Fatal(err)
	}
	def.AcceptanceUnavailable = ""
	rt.DailyNow = func() uint32 { return dailyTestDayOne + 1 }
	if _, err := rt.StartQuest(c, firstChapter); err == nil || calls != 1 {
		t.Fatal("contract repeated on next day")
	}
}

/*
================
TestRoadJobWar

TestRoadJobWar checks that a bonus, a split sale or a later kill cannot advance the next chapter.
================
*/
func TestRoadJobWar(t *testing.T) {
	t.Setenv(EnvRoad, "on")
	rt := dailyQuestRuntime(t)
	c := questCharacter()
	l := int64(91)
	c.Level = &l
	for _, code := range []string{firstChapter, "QSP_PORT_ROAD_91"} {
		if _, err := rt.StartQuest(c, code); err != nil {
			t.Fatal(err)
		}
	}
	keys := []string{"r|1|hunter-kill|1@20261203"}
	c.SetPaidJobWarKeys(keys)
	if _, ok := rt.JobWarUpdater()(c); ok {
		t.Fatal("kill paid")
	}
	keys = append(keys, "r|1|hunter-base|1@20261203")
	c.SetPaidJobWarKeys(keys)
	if _, ok := rt.JobWarUpdater()(c); !ok {
		t.Fatal("missing contract credit")
	}
	if recordProgress(c.ActiveQuests[0]) == 0 || recordProgress(c.ActiveQuests[1]) != 0 {
		t.Fatal("wrong chapter")
	}
	c.SetPaidJobWarKeys(append(keys, "s|1|hunter-base|1@20261203"))
	if _, ok := rt.JobWarUpdater()(c); ok {
		t.Fatal("second payment credited twice")
	}
}

/*
================
TestRoadCatchUp

TestRoadCatchUp checks old offers, the final level limit and thief participation.
================
*/
func TestRoadCatchUp(t *testing.T) {
	t.Setenv(EnvRoad, "on")
	rt := dailyQuestRuntime(t)
	c := questCharacter()
	level := int64(RoadCap)
	c.Level = &level
	if _, err := rt.StartQuest(c, firstChapter); err == nil {
		t.Fatal("new offer at cap")
	}
	level--
	if _, err := rt.StartQuest(c, firstChapter); err != nil {
		t.Fatal(err)
	}
	c.SetPaidJobWarKeys([]string{"r|1|hunter-base|1@20261202", "r|1|thief-sale|1@20261203"})
	if _, ok := rt.JobWarUpdater()(c); !ok {
		t.Fatal("first thief sale did not count")
	}
}
