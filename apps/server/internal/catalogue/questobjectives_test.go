/*
===========================================================================

questobjectives_test.go - the published Hwan objective and roll settings

The native catalogue fixture predates the Hwan rows. Exercise the
catalogue projection with a quest definition for each affected step.

===========================================================================
*/
package catalogue

import (
	"os"
	"reflect"
	"testing"

	"opensro.online/server/internal/game/quest"
)

/*
================
TestQuestHwanSettingFlips
================
*/
func TestQuestHwanSettingFlips(t *testing.T) {
	ostracon := &quest.Definition{QuestSpec: quest.QuestSpec{Codename: "QNO_SD_HW_002",
		Objective: quest.ObjectiveCollect, CollectCount: 30, CollectItemCodename: "ITEM_QNO_SD_HW_002_1",
		MonsterDrop: &quest.MonsterDropRule{AnyMonster: true, ChancePercent: 100, FastDrop: true}}}
	for _, tc := range []struct {
		setting, value string
		read           func(QuestSource) any
	}{
		{quest.EnvHwan3FastDrop, "on", func(source QuestSource) any { return source.questObjectives(ostracon) }},
		{quest.EnvHwanNiyaCaptureRates, "20,30,50", func(source QuestSource) any {
			return source.questActionRolls(&quest.Definition{QuestSpec: quest.QuestSpec{Codename: "QNO_CH_HWAN_1_4_1"}})
		}},
		{quest.EnvHwanSunRelic, "70", func(source QuestSource) any {
			return source.questActionRolls(&quest.Definition{QuestSpec: quest.QuestSpec{Codename: "QNO_CH_HWAN_2_4"}})
		}},
	} {
		t.Run(tc.setting, func(t *testing.T) {
			projection := func(value string) any {
				t.Helper()
				t.Setenv(tc.setting, value)
				knobs, err := quest.HwanKnobsFromEnv(os.Getenv)
				if err != nil {
					t.Fatal(err)
				}
				source := QuestSource{Hwan: knobs, Text: func(string) string { return "" }, ItemID: func(string) uint32 { return 1 }}
				return tc.read(source)
			}
			if before, after := projection(""), projection(tc.value); reflect.DeepEqual(before, after) {
				t.Fatalf("quest catalogue did not change under %s=%s: %v", tc.setting, tc.value, after)
			}
		})
	}
}
