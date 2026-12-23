/*
===========================================================================

pharaoh_temple_quests_test.go - the Egypt temple repeatable quest specs (#5994)

The table's shape needs no game data; the loadability run builds a
synthetic catalog with the later client's rows its table import brings.

===========================================================================
*/
package quest

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/testsupport/clientdata"
)

// pharaohTempleTestItems resolves the nine staged proof items beside
// the native fakeItems rows.
type pharaohTempleTestItems struct{ fakeItems }

/*
================
ItemRefByCodename
================
*/
func (pharaohTempleTestItems) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	if strings.HasPrefix(codename, "ITEM_QNO_SD_GU_") {
		return &enterworld.ItemRef{RefObjID: 39000, Codename: codename, TypeIDs: [4]int64{3, 3, 9, 0},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 250})}, true
	}
	return (fakeItems{}).ItemRefByCodename(codename)
}

// pharaohTempleWanted is the authored set, in table order: the three field
// intro talks, 15 Anubis kill/collect/player-kill quests and 15 Haroeris
// quests.
var pharaohTempleWanted = []string{
	"QNO_SD_GU_001", "QNO_SD_GU_002", "QNO_SD_GU_003",
	"QNO_SD_GU_004", "QNO_SD_GU_005", "QNO_SD_GU_006", "QNO_SD_GU_007", "QNO_SD_GU_008",
	"QNO_SD_GU_010", "QNO_SD_GU_011", "QNO_SD_GU_012", "QNO_SD_GU_013", "QNO_SD_GU_014",
	"QNO_SD_GU_016", "QNO_SD_GU_017", "QNO_SD_GU_018", "QNO_SD_GU_019", "QNO_SD_GU_020",
	"QNO_SD_GU_022", "QNO_SD_GU_023", "QNO_SD_GU_024", "QNO_SD_GU_025", "QNO_SD_GU_026",
	"QNO_SD_GU_028", "QNO_SD_GU_029", "QNO_SD_GU_030", "QNO_SD_GU_031", "QNO_SD_GU_032",
	"QNO_SD_GU_034", "QNO_SD_GU_035", "QNO_SD_GU_036", "QNO_SD_GU_037", "QNO_SD_GU_038",
}

/*
================
TestPharaohTempleTableIsTheEvidenceSet
================
*/
func TestPharaohTempleTableIsTheEvidenceSet(t *testing.T) {
	specs := pharaohTempleQuestSpecs
	if len(specs) != len(pharaohTempleWanted) {
		t.Fatalf("%d specs, want %d", len(specs), len(pharaohTempleWanted))
	}
	known := map[string]QuestSpec{}
	for i, spec := range specs {
		if spec.Codename != pharaohTempleWanted[i] {
			t.Fatalf("spec %d is %s, want %s (table order is source order)", i, spec.Codename, pharaohTempleWanted[i])
		}
		if _, dup := known[spec.Codename]; dup {
			t.Fatalf("%s is authored twice", spec.Codename)
		}
		known[spec.Codename] = spec
		talk := "SN_TALK_" + spec.Codename + "_"
		if spec.Objective == ObjectiveTalk {
			if spec.KindByte != 1 || spec.Repeatable || spec.MaxCompletions != 1 || spec.MinLevel != pharaohTempleMinLevel {
				t.Errorf("%s intro lifecycle %+v", spec.Codename, spec)
			}
			if spec.OfferPromptSymbol != talk+"01" || spec.AcceptResponseSymbol != talk+"02" ||
				spec.DenyResponseSymbol != talk+"03" || spec.NotAchievedSymbol != talk+"04" ||
				spec.CompletePromptSymbol != talk+"05" || spec.AchievedNowSymbol != "" {
				t.Errorf("%s intro dialog contract %+v", spec.Codename, spec)
			}
		} else {
			if spec.KindByte != 1 || !spec.Repeatable || spec.MaxCompletions != 0 || spec.MinLevel != pharaohTempleMinLevel {
				t.Errorf("%s lifecycle %+v", spec.Codename, spec)
			}
			if spec.StartNpcCodename == "" || spec.StartNpcCodename != spec.EndNpcCodename ||
				spec.OfferPromptSymbol != talk+"01" || spec.AcceptResponseSymbol != talk+"02" ||
				spec.DenyResponseSymbol != talk+"03" || spec.NotAchievedSymbol != talk+"04" ||
				spec.CompletePromptSymbol != talk+"05" || spec.AchievedNowSymbol != talk+"06" {
				t.Errorf("%s dialog contract %+v", spec.Codename, spec)
			}
			if spec.RewardAP <= 0 {
				t.Errorf("%s missing AP", spec.Codename)
			}
			if _, ok := pharaohtemple.AreaForAssociation(spec.RewardAPType); !ok {
				t.Errorf("%s unknown AP association %q", spec.Codename, spec.RewardAPType)
			}
		}
		if spec.JobCondition == nil || !spec.JobCondition.Required {
			t.Errorf("%s has no required job suit", spec.Codename)
		}
		if spec.RewardExp <= 0 || spec.RewardGold <= 0 || spec.RewardSkillPoints <= 0 || spec.RewardSkillExp != 0 ||
			len(spec.RewardItems) != 0 {
			t.Errorf("%s rewards %+v", spec.Codename, spec)
		}
		if err := validateTempleAPReward(spec); err != nil {
			t.Errorf("%s temple AP reward: %v", spec.Codename, err)
		}
		if err := validatePlayerKillRule(spec); err != nil {
			t.Errorf("%s player-kill rule: %v", spec.Codename, err)
		}
		switch spec.Objective {
		case ObjectiveTalk:
			if spec.StartNpcCodename == spec.EndNpcCodename || spec.PlayerKill != nil {
				t.Errorf("%s intro endpoints %+v", spec.Codename, spec)
			}
		case ObjectivePlayerKill:
			if spec.KillCount != pharaohTemplePlayerKillCount || spec.PlayerKill == nil ||
				spec.PlayerKill.MinLevel != pharaohTempleMinLevel || len(spec.PlayerKill.Regions) != 7 ||
				len(spec.KillMonsterCodenames) != 0 {
				t.Errorf("%s player-kill %+v", spec.Codename, spec)
			}
			for _, region := range spec.PlayerKill.Regions {
				if !pharaohtemple.IsRegion(region) {
					t.Errorf("%s player-kill region %#x is not a temple region", spec.Codename, region)
				}
			}
		case ObjectiveKill:
			if spec.KillCount != pharaohTempleSingleKillCount || len(spec.KillMonsterCodenames) != 1 || spec.MonsterDrop != nil {
				t.Errorf("%s scalar kill %+v", spec.Codename, spec)
			}
		case ObjectiveCollect:
			if spec.CollectCount == 0 || !strings.HasPrefix(spec.CollectItemCodename, "ITEM_QNO_SD_GU_") ||
				spec.MonsterDrop == nil || spec.MonsterDrop.ItemCodename != spec.CollectItemCodename ||
				spec.MonsterDrop.ChancePercent != 100 || len(spec.MonsterDrop.MonsterCodenames) != len(pharaohTempleGatherMonsters) {
				t.Errorf("%s collect %+v", spec.Codename, spec)
			}
		case ObjectiveParallel:
			if len(spec.Objectives) != 2 {
				t.Errorf("%s parallel hunts %+v", spec.Codename, spec)
			}
			for missionIndex, mission := range spec.Objectives {
				wantSymbol := fmt.Sprintf("SN_CON_%s_%d", spec.Codename, missionIndex+1)
				if mission.Objective != ObjectiveKill || mission.KillCount != pharaohTempleSingleKillCount ||
					len(mission.KillMonsterCodenames) != 1 || mission.ContentsSymbol != wantSymbol {
					t.Errorf("%s mission %d %+v", spec.Codename, missionIndex, mission)
				}
			}
		default:
			t.Errorf("%s objective %d", spec.Codename, spec.Objective)
		}
	}
	// The evidence pins: the first Anubis kill and collect lines, their
	// Hunter and Thief parallels, and Haroeris's 1000-AP hunt.
	first := known["QNO_SD_GU_004"]
	if first.Objective != ObjectiveKill || first.StartNpcCodename != pharaohTempleTraderHunterAgent ||
		first.JobCondition.Job != domain.JobTrader || first.KillMonsterCodenames[0] != "MOB_SD_KEISAS_BERSERK" ||
		first.RewardExp != 1082584 || first.RewardGold != 4900 || first.RewardSkillPoints != 700 ||
		first.RewardAP != 100 || first.RewardAPType != pharaohtemple.AssociationAnubis {
		t.Errorf("QNO_SD_GU_004 %+v", first)
	}
	proof := known["QNO_SD_GU_007"]
	if proof.Objective != ObjectiveCollect || proof.CollectItemCodename != "ITEM_QNO_SD_GU_007_1" ||
		proof.CollectCount != 100 || proof.RewardAP != 200 ||
		proof.StartNpcCodename != pharaohTempleTraderHunterAgent || proof.JobCondition.Job != domain.JobTrader {
		t.Errorf("QNO_SD_GU_007 %+v", proof)
	}
	thief := known["QNO_SD_GU_019"]
	if thief.StartNpcCodename != pharaohTempleThiefAgent || thief.JobCondition.Job != domain.JobThief ||
		thief.CollectItemCodename != "ITEM_QNO_SD_GU_019_1" {
		t.Errorf("QNO_SD_GU_019 %+v", thief)
	}
	hunter := known["QNO_SD_GU_012"]
	if hunter.StartNpcCodename != pharaohTempleTraderHunterAgent || hunter.JobCondition.Job != domain.JobHunter ||
		hunter.CollectItemCodename != "ITEM_QNO_SD_GU_012_1" {
		t.Errorf("QNO_SD_GU_012 %+v", hunter)
	}
	haroeris := known["QNO_SD_GU_024"]
	if haroeris.Objective != ObjectiveParallel || haroeris.StartNpcCodename != pharaohTempleUnionAgent ||
		haroeris.JobCondition.Job != domain.JobTrader || haroeris.RewardAP != 1000 ||
		haroeris.RewardAPType != pharaohtemple.AssociationHaroeris || haroeris.RewardGold != 9800 ||
		haroeris.RewardExp != 3247753 || haroeris.RewardSkillPoints != 750 ||
		len(haroeris.Objectives) != 2 ||
		haroeris.Objectives[0].KillMonsterCodenames[0] != "MOB_SD_DEVIL_SANDMAN" ||
		haroeris.Objectives[1].KillMonsterCodenames[0] != "MOB_SD_SELKION" {
		t.Errorf("QNO_SD_GU_024 %+v", haroeris)
	}
	hero := known["QNO_SD_GU_038"]
	if hero.Objective != ObjectiveCollect || hero.CollectItemCodename != "ITEM_QNO_SD_GU_038_1" ||
		hero.CollectCount != 250 || hero.RewardAP != 300 || hero.JobCondition.Job != domain.JobThief ||
		hero.StartNpcCodename != pharaohTempleUnionAgent {
		t.Errorf("QNO_SD_GU_038 %+v", hero)
	}
	// The collect drop list keeps only the 19 placed temple kinds.
	if len(pharaohTempleGatherMonsters) != 19 {
		t.Fatalf("gather monsters = %d, want 19 placed kinds", len(pharaohTempleGatherMonsters))
	}
	for _, unplaced := range []string{"MOB_SD_PETBE", "MOB_SD_SOPEDU"} {
		for _, code := range pharaohTempleGatherMonsters {
			if code == unplaced {
				t.Errorf("gather drop list names unplaced kind %s", unplaced)
			}
		}
	}
	// The intro talks start at the field union presidents and end at their
	// Temple agent; the player-kill lines name the line's enemy jobs.
	for _, want := range []struct {
		code, start, end string
		job              uint8
	}{
		{"QNO_SD_GU_001", pharaohTempleTraderPresident, pharaohTempleTraderHunterAgent, domain.JobTrader},
		{"QNO_SD_GU_002", pharaohTempleHunterPresident, pharaohTempleTraderHunterAgent, domain.JobHunter},
		{"QNO_SD_GU_003", pharaohTempleThiefPresident, pharaohTempleThiefAgent, domain.JobThief},
	} {
		intro := known[want.code]
		if intro.Objective != ObjectiveTalk || intro.StartNpcCodename != want.start || intro.EndNpcCodename != want.end ||
			intro.JobCondition.Job != want.job || intro.RewardAP != 0 || intro.RewardExp != 5412921 ||
			intro.RewardGold != 2340 || intro.RewardSkillPoints != 1100 {
			t.Errorf("%s intro %+v", want.code, intro)
		}
	}
	pvp := known["QNO_SD_GU_008"]
	if pvp.PlayerKill == nil || len(pvp.PlayerKill.Jobs) != 1 || pvp.PlayerKill.Jobs[0] != domain.JobThief ||
		pvp.StartNpcCodename != pharaohTempleTraderHunterAgent || pvp.JobCondition.Job != domain.JobTrader ||
		pvp.RewardAP != 500 {
		t.Errorf("QNO_SD_GU_008 %+v", pvp)
	}
	pvp = known["QNO_SD_GU_014"]
	if pvp.PlayerKill == nil || len(pvp.PlayerKill.Jobs) != 1 || pvp.PlayerKill.Jobs[0] != domain.JobThief ||
		pvp.JobCondition.Job != domain.JobHunter {
		t.Errorf("QNO_SD_GU_014 %+v", pvp)
	}
	pvp = known["QNO_SD_GU_020"]
	if pvp.PlayerKill == nil || len(pvp.PlayerKill.Jobs) != 2 ||
		pvp.PlayerKill.Jobs[0] != domain.JobTrader || pvp.PlayerKill.Jobs[1] != domain.JobHunter ||
		pvp.StartNpcCodename != pharaohTempleThiefAgent || pvp.JobCondition.Job != domain.JobThief {
		t.Errorf("QNO_SD_GU_020 %+v", pvp)
	}
}

/*
================
TestPharaohTempleSpecsLoadOnlyWithTheirRows
================
*/
func TestPharaohTempleSpecsLoadOnlyWithTheirRows(t *testing.T) {
	clientdata.RequireGameData(t)
	catalog := writeTestCatalog(t, true)
	var questRows, contentsRows []string
	for i, spec := range pharaohTempleQuestSpecs {
		id := 604 + i
		questRows = append(questRows, fmt.Sprintf("1\t%d\t%s\t105\tname\tSN_%s\txxx\txxx\txxx\txxx\txxx", id, spec.Codename, spec.Codename))
		symbols := []string{"SN_CON_" + spec.Codename + "_1"}
		if spec.Objective == ObjectiveParallel {
			symbols = symbols[:0]
			for _, mission := range spec.Objectives {
				symbols = append(symbols, mission.ContentsSymbol)
			}
		}
		row := []string{spec.Codename, "name", "3", "xxx", "1"}
		row = append(row, symbols...)
		for len(row) < 13 {
			row = append(row, "xxx")
		}
		contentsRows = append(contentsRows, strings.Join(row, "\t"))
	}
	for name, rows := range map[string][]string{"questdata.txt": questRows, "questcontentsdata.txt": contentsRows} {
		path := filepath.Join(catalog.dir, name)
		prior, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, append(prior, []byte("\n"+strings.Join(rows, "\n"))...), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	defs, err := LoadDefinitions(catalog, pharaohTempleTestItems{})
	if err != nil {
		t.Fatalf("LoadDefinitions: %v", err)
	}
	for _, code := range pharaohTempleWanted {
		def, ok := defs.ByCodename(code)
		if !ok {
			t.Fatalf("%s did not resolve with its rows present", code)
		}
		if def.ContentsSymbol != "SN_CON_"+code+"_1" {
			t.Errorf("%s contents symbol %s", code, def.ContentsSymbol)
		}
	}
	bare := writeTestCatalog(t, true)
	defs, err = LoadDefinitions(bare, pharaohTempleTestItems{})
	if err != nil {
		t.Fatalf("LoadDefinitions over the native fixture: %v", err)
	}
	if _, ok := defs.ByCodename("QNO_SD_GU_004"); ok {
		t.Fatal("a temple quest spec loaded without its questdata row")
	}
	authored := strings.Join(authoredCodenamesMust(t), "\n")
	for _, code := range []string{"QNO_SD_GU_001", "QNO_SD_GU_008", "QNO_SD_GU_038"} {
		if !strings.Contains(authored, code) {
			t.Fatalf("the metadata snapshot lost %s", code)
		}
	}
}
