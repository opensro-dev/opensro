/*
===========================================================================

generalorder_field_test.go - the General's Order field steps

Exercise steps 2 (Collecting Tentacles) and 3 (Subjugating the
Sarin Tribe) of the General's Order chain (#5982) on the staged
catalog of generalorder_test.go: the collection takes its 100
Sharp Tentacles at Sonhyeon and pays the advertised EXP, five runs
in all; the tribe hunt counts its three parallel kills - 100 Sarin
Ho, 200 Sarin Yeom, 300 Sarin Cheon, the shipped name table's
mapping - in any order and pays its advertised EXP; and step 4's
prerequisite is a real spec at last.

Definitions, kills and completion are the production ones.

===========================================================================
*/
package quest

import (
	"testing"

	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/testsupport/clientdata"
)

/*
================
TestGeneralOrder2CollectPaysAdvertised

Accept at Sonhyeon behind step 1, hold 100 Sharp Tentacles,
report: the stack leaves, the popup's 2,200,000 EXP pays, and the
quest offers again until its five runs are spent.
================
*/
func TestGeneralOrder2CollectPaysAdvertised(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newGeneralOrderWorld(t)
	c := w.character("Collector", 291)
	for run := 1; run <= generalOrderFieldMaxRuns; run++ {
		if _, err := w.rt.StartQuest(c, generalOrder2QuestCodename); err != nil {
			t.Fatalf("run %d accept: %v", run, err)
		}
		rows, _, err := w.rt.PlanInventory(c, nil, []inventory.ItemAmount{
			{Codename: generalOrder2ItemCodename, Count: generalOrder2CollectCount}})
		if err != nil {
			t.Fatal(err)
		}
		c.MissionInventory = rows
		w.rt.InventoryUpdater()(c)
		if _, err := w.rt.AdvanceNpcQuest(c, generalOrder2QuestCodename, generalOrderNpcCodename); err != nil {
			t.Fatalf("run %d report: %v", run, err)
		}
		if got := int64(run) * generalOrder2RewardExp; *c.Experience != got {
			t.Fatalf("run %d paid exp %d, want %d", run, *c.Experience, got)
		}
	}
	if _, err := w.rt.StartQuest(c, generalOrder2QuestCodename); err == nil {
		t.Fatal("a sixth run was offered")
	}
}

/*
================
TestGeneralOrder3ParallelHuntPaysAdvertised

Accept at Sonhyeon behind step 2: the three hunts stand apart
(Sarin Ho short, the report refuses), the last Cheon kill arms
the report, and the popup's 2,530,000 EXP pays.
================
*/
func TestGeneralOrder3ParallelHuntPaysAdvertised(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newGeneralOrderWorld(t)
	c := w.character("Subjugator", 291, 292)
	if _, err := w.rt.StartQuest(c, generalOrder3QuestCodename); err != nil {
		t.Fatal(err)
	}
	kill := w.rt.KillUpdater()
	for i := 0; i < generalOrder3HoCount-1; i++ {
		kill(c, generalOrderMonsterHo, 0)
	}
	for i := 0; i < generalOrder3YeomCount; i++ {
		kill(c, generalOrderMonsterYeom, 0)
	}
	for i := 0; i < generalOrder3CheonCount; i++ {
		kill(c, generalOrderMonsterCheon, 0)
	}
	if _, err := w.rt.AdvanceNpcQuest(c, generalOrder3QuestCodename, generalOrderNpcCodename); err == nil {
		t.Fatal("the report paid with one Sarin Ho short")
	}
	kill(c, generalOrderMonsterHo, 0)
	if _, err := w.rt.AdvanceNpcQuest(c, generalOrder3QuestCodename, generalOrderNpcCodename); err != nil {
		t.Fatal(err)
	}
	if *c.Experience != generalOrder3RewardExp {
		t.Fatalf("paid exp %d, want %d", *c.Experience, generalOrder3RewardExp)
	}
}

/*
================
TestGeneralOrderFieldSpecsLoad

The field steps on the staged catalog: their rows, levels, chain
prerequisites, five runs, and step 4 unlocked behind a specced
step 3.
================
*/
func TestGeneralOrderFieldSpecsLoad(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newGeneralOrderWorld(t)
	two, loaded := w.rt.Defs.ByCodename(generalOrder2QuestCodename)
	if !loaded {
		t.Fatal("step 2 is not loaded")
	}
	if two.RefID != 292 || two.Level != 98 || two.Objective != ObjectiveCollect ||
		two.CollectItemCodename != generalOrder2ItemCodename || two.CollectCount != generalOrder2CollectCount ||
		two.MaxCompletions != generalOrderFieldMaxRuns || len(two.RequiredQuestIDs) != 1 || two.RequiredQuestIDs[0] != 291 ||
		two.MonsterDrop == nil || len(two.MonsterDrop.MonsterCodenames) != 2 || two.RewardExp != generalOrder2RewardExp {
		t.Fatalf("step 2 spec %+v", two)
	}
	three, loaded := w.rt.Defs.ByCodename(generalOrder3QuestCodename)
	if !loaded {
		t.Fatal("step 3 is not loaded")
	}
	if three.RefID != 293 || three.Level != 99 || three.Objective != ObjectiveParallel ||
		len(three.Objectives) != 3 || three.MaxCompletions != generalOrderFieldMaxRuns ||
		len(three.RequiredQuestIDs) != 1 || three.RequiredQuestIDs[0] != 292 || three.RewardExp != generalOrder3RewardExp {
		t.Fatalf("step 3 spec %+v", three)
	}
	wantKills := []struct {
		codename string
		count    uint32
	}{
		{generalOrderMonsterHo, generalOrder3HoCount},
		{generalOrderMonsterYeom, generalOrder3YeomCount},
		{generalOrderMonsterCheon, generalOrder3CheonCount},
	}
	for i, want := range wantKills {
		mission := three.Objectives[i]
		if mission.Objective != ObjectiveKill || len(mission.KillMonsterCodenames) != 1 ||
			mission.KillMonsterCodenames[0] != want.codename || mission.KillCount != want.count {
			t.Fatalf("step 3 mission %d %+v", i, mission)
		}
	}
}
