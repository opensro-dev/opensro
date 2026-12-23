/*
===========================================================================

quests_test.go - the siege quests' table and counts (#4979)

===========================================================================
*/
package fortress

import "testing"

const questDivision = "quests"

/*
================
TestStructureDeedsPayEveryTime
================
*/
func TestStructureDeedsPayEveryTime(t *testing.T) {
	points := map[SiegeDeed]int64{DeedGuardTower: 15, DeedGate: 15, DeedFortStone: 25, DeedFlag: 10, DeedHeadquarters: 10}
	var book QuestBook
	for deed, want := range points {
		for range 3 {
			quest, done := book.Record(questDivision, 1, deed)
			if !done || quest.Points != want || quest.Item != "" {
				t.Fatalf("deed %d paid %+v, %v", deed, quest, done)
			}
		}
	}
}

/*
================
TestKillsPayAtTheirStepsOnceAWar
================
*/
func TestKillsPayAtTheirStepsOnceAWar(t *testing.T) {
	steps := map[SiegeDeed]map[int]SiegeQuest{
		DeedGuard: {
			10: {Points: 3, Item: "ITEM_ETC_SIEGE_EVATION_SCROLL"},
			20: {Points: 7, Item: "ITEM_ETC_SIEGE_HIT_SCROLL"},
			30: {Points: 10, Item: "ITEM_ETC_SIEGE_SPEED_UP"},
		},
		DeedPlayer: {
			10:  {Points: 10, Item: "ITEM_ETC_SIEGE_EVATION_SCROLL"},
			30:  {Points: 20, Item: "ITEM_ETC_SIEGE_HIT_SCROLL"},
			60:  {Points: 30, Item: "ITEM_ETC_SIEGE_DAMAGE_UP"},
			100: {Points: 40, Item: "ITEM_ETC_SIEGE_DEFENSE_UP"},
		},
	}
	var book QuestBook
	for deed, want := range steps {
		// Past 256 kills, where the native byte would start over.
		for kill := 1; kill <= 300; kill++ {
			quest, done := book.Record(questDivision, 1, deed)
			step, due := want[kill]
			if done != due || quest.Points != step.Points || quest.Item != step.Item {
				t.Fatalf("deed %d kill %d paid %+v, %v", deed, kill, quest, done)
			}
		}
	}
}

/*
================
TestCountsAreEachPlayersOwnAndEndWithTheWar
================
*/
func TestCountsAreEachPlayersOwnAndEndWithTheWar(t *testing.T) {
	var book QuestBook
	record := func(division string, character int64, times int) (done bool) {
		for range times {
			_, done = book.Record(division, character, DeedPlayer)
		}
		return done
	}
	record(questDivision, 1, 9)
	record("other", 1, 9)
	if record(questDivision, 2, 1) {
		t.Fatal("a second player finished the first one's count")
	}
	book.Reset(questDivision)
	if record(questDivision, 1, 1) {
		t.Fatal("a count outlived its war")
	}
	if !record("other", 1, 1) {
		t.Fatal("one division's war end cleared another's count")
	}
}

/*
================
TestUnknownDeedsCountNothing
================
*/
func TestUnknownDeedsCountNothing(t *testing.T) {
	var book QuestBook
	for _, deed := range []SiegeDeed{DeedNone, siegeDeedCount} {
		if _, done := book.Record(questDivision, 1, deed); done {
			t.Fatalf("deed %d paid", deed)
		}
	}
	if len(book.counts) != 0 {
		t.Fatal("an unknown deed was kept")
	}
}

/*
================
TestQuestsSwitchDefaultsOff
================
*/
func TestQuestsSwitchDefaultsOff(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "yes": false, "on": true, "1": true, " True ": true} {
		t.Setenv(EnvFortressQuests, value)
		if QuestsEnabled() != want {
			t.Fatalf("%q enabled %v", value, !want)
		}
	}
}
