/*
===========================================================================

baekryoung_fillers_test.go - the Baekryoung chain's plain steps

Exercise steps 1, 2, 3, 5, 7, 8, 9 and 11 (#5983) against a catalog
the test stages itself: the shipped questdata/questcontentsdata
with the later client's tomb rows appended, exactly what the build's
tomb import (scripts/content/tomb_quest_tables.py) lays into the
variant. The specs load with their chain prerequisites, the gourd
delivery pays the advertised EXP, and Mamoje's hand-over exchanges
Baekryong's letter for her letter and the 100 Ash Gems step 12
burns. Step 4's capture has its own file (baekryoung4_capture_test.go).

Definitions and completion are the production ones.

===========================================================================
*/
package quest

import (
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// The later client's rows for the chain's steps, in
// the shipped layout (questdata's 11 columns; contents rows in the
// v1.150 layout's 13 the import writes).
var baekryoungChainQuestRows = []string{
	"1\t295\tQNO_TQ_BAEKRYOUNG_1\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_1\tSN_PAY_QNO_TQ_BAEKRYOUNG_1\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_1\tSN_NN_QNO_TQ_BAEKRYOUNG_1\tSN_NC_QNO_TQ_BAEKRYOUNG_1",
	"1\t296\tQNO_TQ_BAEKRYOUNG_2\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_2\tSN_PAY_QNO_TQ_BAEKRYOUNG_2\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_2\tSN_NN_QNO_TQ_BAEKRYOUNG_2\tSN_NC_QNO_TQ_BAEKRYOUNG_2",
	"1\t297\tQNO_TQ_BAEKRYOUNG_3\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_3\tSN_PAY_QNO_TQ_BAEKRYOUNG_3\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_3\tSN_NN_QNO_TQ_BAEKRYOUNG_3\tSN_NC_QNO_TQ_BAEKRYOUNG_3",
	"1\t298\tQNO_TQ_BAEKRYOUNG_4\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_4\tSN_PAY_QNO_TQ_BAEKRYOUNG_4\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_4\tSN_NN_QNO_TQ_BAEKRYOUNG_4\tSN_NC_QNO_TQ_BAEKRYOUNG_4",
	"1\t299\tQNO_TQ_BAEKRYOUNG_5\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_5\tSN_PAY_QNO_TQ_BAEKRYOUNG_5\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_5\tSN_NN_QNO_TQ_BAEKRYOUNG_5\tSN_NC_QNO_TQ_BAEKRYOUNG_5",
	"1\t300\tQNO_TQ_BAEKRYOUNG_6\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_6\tSN_PAY_QNO_TQ_BAEKRYOUNG_6\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_6\tSN_NN_QNO_TQ_BAEKRYOUNG_6\tSN_NC_QNO_TQ_BAEKRYOUNG_6",
	"1\t301\tQNO_TQ_BAEKRYOUNG_7\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_7\tSN_PAY_QNO_TQ_BAEKRYOUNG_7\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_7\tSN_NN_QNO_TQ_BAEKRYOUNG_7\tSN_NC_QNO_TQ_BAEKRYOUNG_7",
	"1\t302\tQNO_TQ_BAEKRYOUNG_8\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_8\tSN_PAY_QNO_TQ_BAEKRYOUNG_8\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_8\tSN_NN_QNO_TQ_BAEKRYOUNG_8\tSN_NC_QNO_TQ_BAEKRYOUNG_8",
	"1\t303\tQNO_TQ_BAEKRYOUNG_9\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_9\tSN_PAY_QNO_TQ_BAEKRYOUNG_9\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_9\tSN_NN_QNO_TQ_BAEKRYOUNG_9\tSN_NC_QNO_TQ_BAEKRYOUNG_9",
	"1\t304\tQNO_TQ_BAEKRYOUNG_10\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_10\tSN_PAY_QNO_TQ_BAEKRYOUNG_10\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_10\tSN_NN_QNO_TQ_BAEKRYOUNG_10\tSN_NC_QNO_TQ_BAEKRYOUNG_10",
	"1\t305\tQNO_TQ_BAEKRYOUNG_11\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_11\tSN_PAY_QNO_TQ_BAEKRYOUNG_11\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_11\tSN_NN_QNO_TQ_BAEKRYOUNG_11\tSN_NC_QNO_TQ_BAEKRYOUNG_11",
	"1\t306\tQNO_TQ_BAEKRYOUNG_12\t99\tdesc\tSN_QNO_TQ_BAEKRYOUNG_12\tSN_PAY_QNO_TQ_BAEKRYOUNG_12\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_12\tSN_NN_QNO_TQ_BAEKRYOUNG_12\tSN_NC_QNO_TQ_BAEKRYOUNG_12",
	"1\t307\tQNO_TQ_BAEKRYOUNG_13\t99\tdesc\tSN_QNO_TQ_BAEKRYOUNG_13\tSN_PAY_QNO_TQ_BAEKRYOUNG_13\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_13\tSN_NN_QNO_TQ_BAEKRYOUNG_13\tSN_NC_QNO_TQ_BAEKRYOUNG_13",
	"1\t308\tQNO_TQ_BAEKRYOUNG_14\t99\tdesc\tSN_QNO_TQ_BAEKRYOUNG_14\tSN_PAY_QNO_TQ_BAEKRYOUNG_14\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_14\tSN_NN_QNO_TQ_BAEKRYOUNG_14\tSN_NC_QNO_TQ_BAEKRYOUNG_14",
	"1\t309\tQNO_TQ_BAEKRYOUNG_15\t99\tdesc\tSN_QNO_TQ_BAEKRYOUNG_15\tSN_PAY_QNO_TQ_BAEKRYOUNG_15\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_15\tSN_NN_QNO_TQ_BAEKRYOUNG_15\tSN_NC_QNO_TQ_BAEKRYOUNG_15",
	"1\t310\tQNO_TQ_BAEKRYOUNG_16\t100\tdesc\tSN_QNO_TQ_BAEKRYOUNG_16\tSN_PAY_QNO_TQ_BAEKRYOUNG_16\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_16\tSN_NN_QNO_TQ_BAEKRYOUNG_16\tSN_NC_QNO_TQ_BAEKRYOUNG_16",
	"1\t311\tQNO_TQ_BAEKRYOUNG_17\t100\tdesc\tSN_QNO_TQ_BAEKRYOUNG_17\tSN_PAY_QNO_TQ_BAEKRYOUNG_17\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_17\tSN_NN_QNO_TQ_BAEKRYOUNG_17\tSN_NC_QNO_TQ_BAEKRYOUNG_17",
	"1\t312\tQNO_TQ_BAEKRYOUNG_18\t100\tdesc\tSN_QNO_TQ_BAEKRYOUNG_18\tSN_PAY_QNO_TQ_BAEKRYOUNG_18\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_18\tSN_NN_QNO_TQ_BAEKRYOUNG_18\tSN_NC_QNO_TQ_BAEKRYOUNG_18",
}

var baekryoungChainContentsRows = []string{
	"QNO_TQ_BAEKRYOUNG_1\tname\t3\tQNO_TQ_BAEKRYOUNG_2\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_1_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_2\tname\t3\tQNO_TQ_BAEKRYOUNG_3\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_2_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_3\tname\t3\tQNO_TQ_BAEKRYOUNG_4\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_3_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_4\tname\t3\tQNO_TQ_BAEKRYOUNG_5\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_4_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_5\tname\t3\tQNO_TQ_BAEKRYOUNG_6\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_5_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_6\tname\t3\tQNO_TQ_BAEKRYOUNG_7\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_6_01\tSN_CON_QNO_TQ_BAEKRYOUNG_6_02\tSN_CON_QNO_TQ_BAEKRYOUNG_6_03\tSN_CON_QNO_TQ_BAEKRYOUNG_6_04\tSN_CON_QNO_TQ_BAEKRYOUNG_6_05\tSN_CON_QNO_TQ_BAEKRYOUNG_6_06\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_7\tname\t3\tQNO_TQ_BAEKRYOUNG_8\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_7_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_8\tname\t3\tQNO_TQ_BAEKRYOUNG_9\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_8_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_9\tname\t3\tQNO_TQ_BAEKRYOUNG_10\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_9_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_10\tname\t3\tQNO_TQ_BAEKRYOUNG_11\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_10_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_11\tname\t3\tQNO_TQ_BAEKRYOUNG_12\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_11_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_12\tname\t3\txxx\t0\tSN_CON_QNO_TQ_BAEKRYOUNG_12_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_13\tname\t3\tQNO_TQ_BAEKRYOUNG_14\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_13_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_14\tname\t3\tQNO_TQ_BAEKRYOUNG_15\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_14_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_15\tname\t3\tQNO_TQ_BAEKRYOUNG_16\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_15_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_16\tname\t3\tQNO_TQ_BAEKRYOUNG_17\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_16_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_17\tname\t3\tQNO_TQ_BAEKRYOUNG_18\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_17_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_BAEKRYOUNG_18\tname\t3\txxx\t0\tSN_CON_QNO_TQ_BAEKRYOUNG_18_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
}

/*
================
baekryoungChainStagedDir

The shipped textdata with the chain's rows appended, in a scratch
dir: what the build's tomb import lays into the variant, staged by
hand so the test runs before any variant build carries the rows.
================
*/
func baekryoungChainStagedDir(t *testing.T) string {
	t.Helper()
	source := gamedatatest.TextdataDir(t)
	dir := t.TempDir()
	appendRows := func(name string, rows []string) {
		raw, err := os.ReadFile(filepath.Join(source, name))
		if err != nil {
			t.Fatal(err)
		}
		out, err := os.Create(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		defer out.Close()
		if _, err := out.Write(raw); err != nil {
			t.Fatal(err)
		}
		for _, row := range rows {
			encoded, _ := utf16Encode(row + "\r\n")
			if _, err := out.Write(encoded); err != nil {
				t.Fatal(err)
			}
		}
	}
	appendRows("questdata.txt", baekryoungChainQuestRows)
	appendRows("questcontentsdata.txt", baekryoungChainContentsRows)
	// Parallel quests also resolve mission captions from the shipped text.
	appendRows("textquest.txt", nil)
	return dir
}

// Step 17's reward rings in the fixture, with the countries the
// v1.696 rows carry (China 0, Europe 1) and fixture identities of
// their own: the build stages the real rows (tomb reward items,
// #6011), the test stages these by hand like the chain rows above.
const (
	baekryoungChineseRingRefID  = 990001
	baekryoungEuropeanRingRefID = 990002
)

/*
================
baekryoungTestItems

The shipped item source with step 17's two reward rings resolved
(baekryoungItemChineseRing / baekryoungItemEuropeanRing): the
variant build lays the real degree-10 rows beside the chain's, and
the specs resolve their choices against them.
================
*/
type baekryoungTestItems struct {
	enterworld.ItemRefSource
}

func (items baekryoungTestItems) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	switch codename {
	case baekryoungItemChineseRing:
		return &enterworld.ItemRef{RefObjID: baekryoungChineseRingRefID, Codename: codename,
			TypeIDs: [4]int64{3, 1, 5, 3}, Country: 0, NameStrID: "SN_" + codename}, true
	case baekryoungItemEuropeanRing:
		return &enterworld.ItemRef{RefObjID: baekryoungEuropeanRingRefID, Codename: codename,
			TypeIDs: [4]int64{3, 1, 12, 3}, Country: 1, NameStrID: "SN_" + codename}, true
	}
	return items.ItemRefSource.ItemRefByCodename(codename)
}

/*
================
newBaekryoungChainRuntime

A runtime on the staged chain catalog, with the definitions it
resolved, for the steps that carry specs.
================
*/
func newBaekryoungChainRuntime(t *testing.T) (*Runtime, *Definitions) {
	t.Helper()
	staged := baekryoungChainStagedDir(t)
	items := baekryoungTestItems{enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))}
	defs, err := LoadDefinitions(NewCatalog(staged), items)
	if err != nil {
		t.Fatal(err)
	}
	division := enterworld.StaticCharacterSource{}
	deps := &enterworld.Deps{Items: items, Levels: enterworld.NewTextdataLevels(gamedatatest.TextdataDir(t)), Characters: division}
	rt, err := NewRuntime(deps, defs, progression.NewRuntime(deps).ExperienceUpdater(), progression.NewRuntime(deps).SkillPointsUpdater())
	if err != nil {
		t.Fatal(err)
	}
	rt.PlanInventory = action.NewRuntime(deps, nil).PlanQuestInventory
	return rt, defs
}

/*
================
baekryoungChainCharacter

One fixture character: level 100, the given chain steps completed.
================
*/
func baekryoungChainCharacter(completed ...uint32) *enterworld.Character {
	c := questCharacter()
	*c.Level = 100
	experience := int64(0)
	c.Experience = &experience
	c.CompletedQuestIds = completed
	return c
}

/*
================
baekryoungHeldCount

The mission-inventory count of one codename.
================
*/
func baekryoungHeldCount(c *enterworld.Character, codename string) int64 {
	var total int64
	for _, row := range c.MissionInventory {
		if row.Codename == codename {
			total += row.StackCount
		}
	}
	return total
}

/*
================
TestBaekryoungFillersLoad

The staged steps: their rows, levels and chain prerequisites, the
hand-overs' item contracts, and the advertised rewards. Steps 4
and 6 carry rows but no specs, so 5 and 7 wait external.
================
*/
func TestBaekryoungFillersLoad(t *testing.T) {
	clientdata.RequireGameData(t)
	_, defs := newBaekryoungChainRuntime(t)
	want := []struct {
		codename string
		refID    uint32
		prereq   uint32
	}{
		{baekryoung1QuestCodename, 295, 0},
		{baekryoung2QuestCodename, 296, 295},
		{baekryoung3QuestCodename, 297, 296},
		{baekryoung5QuestCodename, 299, 298},
		{baekryoung6QuestCodename, 300, 299},
		{baekryoung7QuestCodename, 301, 300},
		{baekryoung8QuestCodename, 302, 301},
		{baekryoung9QuestCodename, 303, 302},
		{baekryoung11QuestCodename, 305, 304},
	}
	for _, tc := range want {
		def, exists := defs.ByCodename(tc.codename)
		if !exists {
			t.Fatalf("%s is not loaded", tc.codename)
		}
		if def.RefID != tc.refID || def.Level != 98 || def.MaxCompletions != 1 {
			t.Fatalf("%s row: ref %d level %d completions %d", tc.codename, def.RefID, def.Level, def.MaxCompletions)
		}
		if tc.prereq == 0 && len(def.RequiredQuestIDs) != 0 {
			t.Fatalf("%s prerequisite: %v", tc.codename, def.RequiredQuestIDs)
		}
		if tc.prereq != 0 && (len(def.RequiredQuestIDs) != 1 || def.RequiredQuestIDs[0] != tc.prereq) {
			t.Fatalf("%s prerequisite: %v", tc.codename, def.RequiredQuestIDs)
		}
		if def.RewardExp != baekryoungStepRewardExp && tc.codename != baekryoung8QuestCodename {
			t.Fatalf("%s pays %d EXP", tc.codename, def.RewardExp)
		}
	}
	eight, _ := defs.ByCodename(baekryoung8QuestCodename)
	if eight.Objective != ObjectiveCollect || eight.CollectItemCodename != baekryoungItemTears ||
		eight.CollectCount != baekryoung8CollectCount || eight.RewardExp != baekryoung8RewardExp ||
		eight.MonsterDrop == nil || len(eight.MonsterDrop.MonsterCodenames) != 1 ||
		eight.MonsterDrop.MonsterCodenames[0] != baekryoung8MonsterCodename {
		t.Fatal("step 8 is not the tear collection")
	}
	nine, _ := defs.ByCodename(baekryoung9QuestCodename)
	if nine.HandOverNpcCodename != baekryoungNpcMoonshadow || len(nine.DeliveryItems) != 2 ||
		len(nine.ExchangeItems) != 1 || nine.ExchangeItems[0].ItemCodename != baekryoungItemReplyLetter {
		t.Fatal("step 9 is not Moonshadow's hand-over")
	}
	eleven, _ := defs.ByCodename(baekryoung11QuestCodename)
	if eleven.HandOverNpcCodename != baekryoungNpcMamoje || len(eleven.ExchangeItems) != 2 ||
		eleven.ExchangeItems[1].ItemCodename != baekryoungItemAshGems ||
		eleven.ExchangeItems[1].Count != baekryoung11AshGemCount {
		t.Fatal("step 11 is not Mamoje's hand-over")
	}
	six, _ := defs.ByCodename(baekryoung6QuestCodename)
	if six.Objective != ObjectiveParallel || len(six.Objectives) != 6 {
		t.Fatal("step 6 is not the six courtesan rounds")
	}
	for i, mission := range six.Objectives {
		if mission.Objective != ObjectiveTalk || mission.HandOverNpcCodename == "" ||
			mission.HandOverSymbol == "" || mission.RepeatSymbol == "" {
			t.Fatalf("step 6 visit %d %+v", i, mission)
		}
	}
}

/*
================
TestBaekryoung6CourtesanRounds

Accept at Sochil behind step 5: the report refuses while visits
stand; the six courtesans latch in any order on their talks, a
heard sister answers her repeat line, and the last visit arms
Sochil's report, which pays the advertised EXP.
================
*/
func TestBaekryoung6CourtesanRounds(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, _ := newBaekryoungChainRuntime(t)
	c := baekryoungChainCharacter(295, 296, 297, 298, 299)
	if _, err := rt.StartQuest(c, baekryoung6QuestCodename); err != nil {
		t.Fatal(err)
	}
	if _, err := rt.AdvanceNpcQuest(c, baekryoung6QuestCodename, baekryoungNpcSochil); err == nil {
		t.Fatal("the report paid before any visit")
	}
	visit := func(npc string) {
		t.Helper()
		if _, err := rt.AdvanceNpcQuest(c, handOverToken(baekryoung6QuestCodename), npc); err != nil {
			t.Fatalf("visit %s: %v", npc, err)
		}
	}
	visit("NPC_CH_KISAENG3")
	visit("NPC_CH_KISAENG1")
	for i := range rt.OptionsForNpc(c, "NPC_CH_KISAENG3") {
		option := rt.OptionsForNpc(c, "NPC_CH_KISAENG3")[i]
		if option.PromptSymbol == baekryoung6SymAskAgain && option.Informational {
			goto heard
		}
	}
	t.Fatal("a heard courtesan does not answer her repeat line")
heard:
	if _, err := rt.AdvanceNpcQuest(c, baekryoung6QuestCodename, baekryoungNpcSochil); err == nil {
		t.Fatal("the report paid with four visits standing")
	}
	visit("NPC_CH_KISAENG2")
	visit("NPC_CH_KISAENG4")
	visit("NPC_CH_KISAENG5")
	visit("NPC_CH_KISAENG6")
	if _, err := rt.AdvanceNpcQuest(c, baekryoung6QuestCodename, baekryoungNpcSochil); err != nil {
		t.Fatal(err)
	}
	if len(c.CompletedQuestIds) != 6 || c.CompletedQuestIds[5] != 300 || *c.Experience != baekryoungStepRewardExp {
		t.Fatalf("completion: quests %v exp %d", c.CompletedQuestIds, *c.Experience)
	}
}

/*
================
TestBaekryoung1DeliveryPaysAdvertised

Accept at Sochil (the gourd lands), deliver at Yangyun: the gourd
leaves and the popup's 16,000 EXP pays.
================
*/
func TestBaekryoung1DeliveryPaysAdvertised(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, _ := newBaekryoungChainRuntime(t)
	c := baekryoungChainCharacter()
	if _, err := rt.StartQuest(c, baekryoung1QuestCodename); err != nil {
		t.Fatal(err)
	}
	if baekryoungHeldCount(c, baekryoungItemGourd) != 1 {
		t.Fatal("acceptance did not grant the gourd")
	}
	if _, err := rt.AdvanceNpcQuest(c, baekryoung1QuestCodename, baekryoungNpcYangyun); err != nil {
		t.Fatal(err)
	}
	if baekryoungHeldCount(c, baekryoungItemGourd) != 0 {
		t.Fatal("the delivery did not surrender the gourd")
	}
	if len(c.CompletedQuestIds) != 1 || c.CompletedQuestIds[0] != 295 || *c.Experience != baekryoungStepRewardExp {
		t.Fatalf("completion: quests %v exp %d", c.CompletedQuestIds, *c.Experience)
	}
}

/*
================
TestBaekryoung11HandOverExchanges

Accept at Baekryong (his letter lands), hand over at Mamoje (her
letter and the 100 Ash Gems land, his letter leaves), report at
Baekryong: the advertised EXP pays and the gems stay for step 12.
================
*/
func TestBaekryoung11HandOverExchanges(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, _ := newBaekryoungChainRuntime(t)
	c := baekryoungChainCharacter(304)
	if _, err := rt.StartQuest(c, baekryoung11QuestCodename); err != nil {
		t.Fatal(err)
	}
	if baekryoungHeldCount(c, baekryoungItemRequest) != 1 {
		t.Fatal("acceptance did not grant Baekryong's letter")
	}
	if _, err := rt.AdvanceNpcQuest(c, handOverToken(baekryoung11QuestCodename), baekryoungNpcMamoje); err != nil {
		t.Fatal(err)
	}
	if baekryoungHeldCount(c, baekryoungItemRequest) != 0 ||
		baekryoungHeldCount(c, baekryoungItemMamojeNote) != 1 ||
		baekryoungHeldCount(c, baekryoungItemAshGems) != baekryoung11AshGemCount {
		t.Fatal("the hand-over did not exchange the letters and gems")
	}
	if len(c.CompletedQuestIds) != 1 {
		t.Fatal("the hand-over completed the quest away from Baekryong")
	}
	if _, err := rt.AdvanceNpcQuest(c, baekryoung11QuestCodename, baekryoung10NpcCodename); err != nil {
		t.Fatal(err)
	}
	if len(c.CompletedQuestIds) != 2 || c.CompletedQuestIds[1] != 305 || *c.Experience != baekryoungStepRewardExp {
		t.Fatalf("completion: quests %v exp %d", c.CompletedQuestIds, *c.Experience)
	}
	// The completion sweeps the quest's items, exchange included
	// (the hand-over framework's shared rule); step 12's
	// acceptance re-stocks the gems its conversion burns.
	if baekryoungHeldCount(c, baekryoungItemAshGems) != 0 {
		t.Fatal("the report left the quest's gems behind")
	}
}

/*
================
TestBaekryoung12ConversionBurns

Accept at Baekryong behind step 11 (his own 100 Ash Gems land);
each Sarin Cheon kill burns one gem into one Tear of the Sarin
Tribe, other kills burn nothing, the hundredth tear arms the
report, and the report pays the advertised 2,300,000 EXP and
takes the tears.
================
*/
func TestBaekryoung12ConversionBurns(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, defs := newBaekryoungChainRuntime(t)
	def, loaded := defs.ByCodename(baekryoung12QuestCodename)
	if !loaded {
		t.Fatal("step 12 is not loaded")
	}
	if def.RefID != 306 || def.Level != 99 || def.Objective != ObjectiveCollect ||
		def.CollectItemCodename != baekryoungItemSarinTears || def.CollectCount != baekryoung12CollectCount ||
		def.RewardExp != baekryoung12RewardExp || len(def.RequiredQuestIDs) != 1 || def.RequiredQuestIDs[0] != 305 {
		t.Fatalf("step 12 spec %+v", def)
	}
	c := baekryoungChainCharacter(295, 296, 297, 298, 299, 300, 301, 302, 303, 304, 305)
	if _, err := rt.StartQuest(c, baekryoung12QuestCodename); err != nil {
		t.Fatal(err)
	}
	if baekryoungHeldCount(c, baekryoungItemAshGems) != baekryoung12GemStock {
		t.Fatal("acceptance did not grant the Ash Gem stock")
	}
	kill := rt.KillUpdater()
	kill(c, "MOB_TQ_SNAKEWOMAN", 0)
	if baekryoungHeldCount(c, baekryoungItemAshGems) != baekryoung12GemStock ||
		baekryoungHeldCount(c, baekryoungItemSarinTears) != 0 {
		t.Fatal("a stranger's kill burned a gem")
	}
	kill(c, baekryoung12MonsterCodename, 0)
	if baekryoungHeldCount(c, baekryoungItemAshGems) != baekryoung12GemStock-1 ||
		baekryoungHeldCount(c, baekryoungItemSarinTears) != 1 {
		t.Fatal("the first Sarin Cheon kill did not convert one gem")
	}
	for i := int64(1); i < baekryoung12CollectCount; i++ {
		kill(c, baekryoung12MonsterCodename, 0)
	}
	if baekryoungHeldCount(c, baekryoungItemAshGems) != 0 ||
		baekryoungHeldCount(c, baekryoungItemSarinTears) != baekryoung12CollectCount {
		t.Fatal("the hundredth kill did not finish the tears")
	}
	kill(c, baekryoung12MonsterCodename, 0)
	if baekryoungHeldCount(c, baekryoungItemSarinTears) != baekryoung12CollectCount {
		t.Fatal("a kill past the goal converted again")
	}
	if _, err := rt.AdvanceNpcQuest(c, baekryoung12QuestCodename, baekryoung10NpcCodename); err != nil {
		t.Fatal(err)
	}
	if len(c.CompletedQuestIds) != 12 || c.CompletedQuestIds[11] != 306 || *c.Experience != baekryoung12RewardExp {
		t.Fatalf("completion: quests %v exp %d", c.CompletedQuestIds, *c.Experience)
	}
	if baekryoungHeldCount(c, baekryoungItemSarinTears) != 0 {
		t.Fatal("the report left the tears behind")
	}
}

/*
================
TestBaekryoung18BloodDelivery

The chain's close behind step 17 (external until its slice):
Moonshadow's acceptance hands over the blood bottle, Sochil's
talk surrenders it, and the scenario text's advertised Exp
865000 / Skill Exp 10000 pays.
================
*/
func TestBaekryoung18BloodDelivery(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, _ := newBaekryoungChainRuntime(t)
	c := baekryoungChainCharacter(311)
	skillExp := int64(0)
	c.SkillExp = &skillExp
	if _, err := rt.StartQuest(c, baekryoung18QuestCodename); err != nil {
		t.Fatal(err)
	}
	if baekryoungHeldCount(c, baekryoungItemWhiteSnakeBlood) != 1 {
		t.Fatal("acceptance did not grant the blood bottle")
	}
	if _, err := rt.AdvanceNpcQuest(c, baekryoung18QuestCodename, baekryoungNpcSochil); err != nil {
		t.Fatal(err)
	}
	if baekryoungHeldCount(c, baekryoungItemWhiteSnakeBlood) != 0 {
		t.Fatal("the delivery did not surrender the blood bottle")
	}
	if len(c.CompletedQuestIds) != 2 || c.CompletedQuestIds[1] != 312 ||
		*c.Experience != baekryoung18RewardExp {
		t.Fatalf("completion: quests %v exp %d", c.CompletedQuestIds, *c.Experience)
	}
	// The advertised skill EXP lands through the progression
	// conversion (progression.SkillExpPerSP per skill point).
	if got := *c.SkillExp + *c.SkillPoints*progression.SkillExpPerSP; got != baekryoung18RewardSkillExp {
		t.Fatalf("skill reward: exp %d points %d, want %d total", *c.SkillExp, *c.SkillPoints, baekryoung18RewardSkillExp)
	}
}
