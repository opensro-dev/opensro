/*
===========================================================================

forgotten_world_quests_test.go - the generated Forgotten World quests (#4933)

The embedded table (.generated/forgotten_world_quests.json, compiled by
scripts/build/generate_forgotten_world_quests.py) is checked for its shape
without game data; the loadability run appends the quests' questdata and
questcontentsdata rows to the Collection Book fixture catalog, the way the
temple quest import stages them, with an item source that resolves their
quest items and reward weapons. Without the rows no quest loads: a build
that does not import them stays native.

===========================================================================
*/
package quest

import (
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/testsupport/clientdata"
)

// The committed table: all 94 quests the talisman four leave, by
// objective; 15 of them (the RS quests) pay skill points directly.
const (
	forgottenWorldProjected = 94
	// Projected dailies: all 52 LuaSetRealTime quests in the snapshot
	// project (the ten RS2 dailies among them).
	forgottenWorldDailies = 52
	// The fixture questdata ids start above every shipped and imported id.
	forgottenWorldFixtureID = 900000
	// The first fixture RefObjID of the table's quest items and weapons.
	forgottenWorldItemID   = 920000
	forgottenWorldMaxStack = 50
	// The v1.150 questcontentsdata layout's column count.
	forgottenWorldContentsColumns = 13
)

var forgottenWorldObjectives = map[ObjectiveKind]int{
	ObjectiveKill: 41, ObjectiveCollect: 41, ObjectiveDelivery: 6, ObjectiveTalk: 5, ObjectiveParallel: 1,
}

// The RS quests' direct skill-point payments, each its reward row's
// amount in the snapshot; no other generated quest pays any.
var forgottenWorldSkillPoints = map[string]int64{
	"QNO_FW_RS1_002": 100, "QNO_FW_RS1_003": 500, "QNO_FW_RS1_004": 500, "QNO_FW_RS1_005": 500,
	"QNO_FW_RS1_006": 1000, "QNO_FW_RS2_001": 100, "QNO_FW_RS2_002": 100, "QNO_FW_RS2_003": 100,
	"QNO_FW_RS2_004": 100, "QNO_FW_RS2_005": 100, "QNO_FW_RS2_006": 100, "QNO_FW_RS2_007": 100,
	"QNO_FW_RS2_008": 100, "QNO_FW_RS2_009": 100, "QNO_FW_RS2_010": 100,
}

// The four reward quests' weapons: degree 6 to 9 rares.
var forgottenWorldWeapon = regexp.MustCompile(`^ITEM_(CH|EU)_[A-Z]+_0[6-9]_[AB]_RARE$`)

// An item codename quoted anywhere in the generated table.
var forgottenWorldItemName = regexp.MustCompile(`"(ITEM_[A-Z0-9_]+)"`)

/*
================
forgottenWorldItems

Every ITEM_QNO_FW_* resolves as a 3/3/9/0 quest item and every reward
weapon with its country, each with its own RefObjID from ids; the rest falls
through to the Collection Book fixture source.
================
*/
type forgottenWorldItems struct {
	collectionQuestItems
	ids map[string]uint32
}

/*
================
newForgottenWorldItems

One RefObjID per item codename the generated table names, by sorted
position: two items never share an id.
================
*/
func newForgottenWorldItems() forgottenWorldItems {
	names := map[string]bool{}
	for _, match := range forgottenWorldItemName.FindAllSubmatch(forgottenWorldCatalog, -1) {
		names[string(match[1])] = true
	}
	sorted := slices.Sorted(maps.Keys(names))
	ids := make(map[string]uint32, len(sorted))
	for i, name := range sorted {
		ids[name] = forgottenWorldItemID + uint32(i)
	}
	return forgottenWorldItems{ids: ids}
}

/*
================
ItemRefByCodename
================
*/
func (items forgottenWorldItems) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	id, named := items.ids[codename]
	if named && strings.HasPrefix(codename, "ITEM_QNO_FW_") {
		return &enterworld.ItemRef{RefObjID: id, Codename: codename, TypeIDs: [4]int64{3, 3, 9, 0},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": forgottenWorldMaxStack})}, true
	}
	if !named || !forgottenWorldWeapon.MatchString(codename) {
		return items.collectionQuestItems.ItemRefByCodename(codename)
	}
	country := int64(1)
	if strings.HasPrefix(codename, "ITEM_CH_") {
		country = 0
	}
	return &enterworld.ItemRef{RefObjID: id, Codename: codename, Country: country,
		NameStrID: "SN_" + codename}, true
}

/*
================
forgottenWorldContentsRow

One questcontentsdata row: the codename, then one SN_CON line per
mission (a single-mission quest's is _1), padded to the v1.150 layout.
================
*/
func forgottenWorldContentsRow(spec QuestSpec) string {
	lines := []string{"SN_CON_" + spec.Codename + "_1"}
	for _, mission := range spec.Objectives[min(1, len(spec.Objectives)):] {
		lines = append(lines, mission.ContentsSymbol)
	}
	row := append([]string{spec.Codename, "name", "3", "xxx", fmt.Sprint(len(lines))}, lines...)
	for len(row) < forgottenWorldContentsColumns {
		row = append(row, "xxx")
	}
	return strings.Join(row, "\t")
}

/*
================
forgottenWorldFixture

The Collection Book fixture catalog with its four rows, plus one
questdata and questcontentsdata row per generated quest when withRows is
set (a contents row lists one SN_CON line per mission).
================
*/
func forgottenWorldFixture(t *testing.T, withRows bool) (*Catalog, []QuestSpec) {
	t.Helper()
	specs, err := decodeSpecs("Forgotten World quest catalog", forgottenWorldCatalog)
	if err != nil {
		t.Fatal(err)
	}
	catalog := collectionQuestCatalog(t, true)
	if !withRows {
		return catalog, specs
	}
	var questRows, contentsRows, textRows []string
	for i, spec := range specs {
		questRows = append(questRows, fmt.Sprintf("1\t%d\t%s\t%d\tname\tSN_%s\tSN_PAY_%s\txxx\tSN_PAYCON_%s\tSN_NN_%s\tSN_NC_%s",
			forgottenWorldFixtureID+i, spec.Codename, spec.MinLevel, spec.Codename, spec.Codename, spec.Codename,
			spec.Codename, spec.Codename))
		contentsRows = append(contentsRows, forgottenWorldContentsRow(spec))
		textRows = append(textRows, "1\tSN_CON_"+spec.Codename+"_1")
	}
	for name, rows := range map[string][]string{"questdata.txt": questRows, "questcontentsdata.txt": contentsRows, "textquest.txt": textRows} {
		path := filepath.Join(catalog.dir, name)
		prior, err := os.ReadFile(path)
		if err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, append(prior, []byte("\n"+strings.Join(rows, "\n"))...), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return catalog, specs
}

/*
================
TestForgottenWorldQuestTableIsTheCensus

The generated table is the 94 projected quests: every one a native
Forgotten World quest the talisman table does not author, once each, with
the script's achievement limit and kill-share byte.
================
*/
func TestForgottenWorldQuestTableIsTheCensus(t *testing.T) {
	specs, err := decodeSpecs("Forgotten World quest catalog", forgottenWorldCatalog)
	if err != nil {
		t.Fatal(err)
	}
	if len(specs) != forgottenWorldProjected {
		t.Fatalf("%d generated quests, want %d", len(specs), forgottenWorldProjected)
	}
	talisman := map[string]bool{}
	for _, spec := range forgottenWorldCollectionQuestSpecs() {
		talisman[spec.Codename] = true
	}
	seen := map[string]bool{}
	objectives := map[ObjectiveKind]int{}
	dailies := 0
	for _, spec := range specs {
		if !strings.HasPrefix(spec.Codename, "QNO_FW_") || talisman[spec.Codename] || seen[spec.Codename] {
			t.Errorf("%s is not a new Forgotten World quest once", spec.Codename)
		}
		seen[spec.Codename] = true
		objectives[spec.Objective]++
		if spec.MaxCompletions != 1 || spec.DivideType != 5 || spec.KindByte != 1 {
			t.Errorf("%s: limit %d divide %d kind %d", spec.Codename, spec.MaxCompletions, spec.DivideType, spec.KindByte)
		}
		// The LuaSetRealTime quests are dailies (#4933 slice 3): all 52
		// in the snapshot project here, each with its limit line.
		if spec.DailyReset {
			dailies++
			if spec.CountLimitSymbol == "" {
				t.Errorf("%s is a daily without its count-limit line", spec.Codename)
			}
		}
	}
	if dailies != forgottenWorldDailies {
		t.Errorf("%d projected dailies, want %d", dailies, forgottenWorldDailies)
	}
	for kind, want := range forgottenWorldObjectives {
		if objectives[kind] != want {
			t.Errorf("objective %d: %d quests, want %d", kind, objectives[kind], want)
		}
	}
	skillPoints := map[string]int64{}
	for _, spec := range specs {
		if spec.RewardSkillPoints > 0 {
			skillPoints[spec.Codename] = spec.RewardSkillPoints
		}
	}
	if !maps.Equal(skillPoints, forgottenWorldSkillPoints) {
		t.Errorf("skill-point payments %v, want %v", skillPoints, forgottenWorldSkillPoints)
	}
}

/*
================
TestForgottenWorldQuestsLoadOnlyWithTheirRows

With the imported rows every generated quest resolves against the
catalog and its items; without them none loads.
================
*/
func TestForgottenWorldQuestsLoadOnlyWithTheirRows(t *testing.T) {
	clientdata.RequireGameData(t)

	catalog, specs := forgottenWorldFixture(t, true)
	defs, err := LoadDefinitions(catalog, newForgottenWorldItems())
	if err != nil {
		t.Fatalf("LoadDefinitions: %v", err)
	}
	for _, spec := range specs {
		if _, ok := defs.ByCodename(spec.Codename); !ok {
			t.Errorf("%s did not resolve with its rows present", spec.Codename)
		}
	}

	bare, _ := forgottenWorldFixture(t, false)
	bareDefs, err := LoadDefinitions(bare, newForgottenWorldItems())
	if err != nil {
		t.Fatalf("LoadDefinitions over the bare fixture: %v", err)
	}
	for _, spec := range specs {
		if _, ok := bareDefs.ByCodename(spec.Codename); ok {
			t.Fatalf("%s loaded without its questdata row", spec.Codename)
		}
	}
}

/*
================
TestSwappedToguisCarryTheirScriptsCaption

The scripts of Down with the Toguis (2) and (3) name each other's line: (2)
hunts the 160 Sorcerers of _019_1 and (3) the 120 Warriors of _018_1. A hunt
saved under the contents row's caption keeps its kills, and the journal of
the next login shows the right line.
================
*/
func TestSwappedToguisCarryTheirScriptsCaption(t *testing.T) {
	clientdata.RequireGameData(t)
	catalog, _ := forgottenWorldFixture(t, true)
	defs, err := LoadDefinitions(catalog, newForgottenWorldItems())
	if err != nil {
		t.Fatal(err)
	}
	const savedKills = 40
	for code, caption := range map[string]string{
		"QNO_FW_RB1_018": "SN_CON_QNO_FW_RB1_019_1",
		"QNO_FW_RB1_019": "SN_CON_QNO_FW_RB1_018_1",
	} {
		def, _ := defs.ByCodename(code)
		saved := BuildActiveQuestRecord(def, savedKills)
		if got := saved.Contents[0].Description; got != caption {
			t.Errorf("%s shows %s, want %s", code, got, caption)
		}
		saved.Contents[0].Description = "SN_CON_" + code + "_1"
		c := &enterworld.Character{ActiveQuests: []enterworld.ActiveQuestRecord{saved}}
		next, changed := refreshMissions(c, def, saved, def.KillMonsterCodenames[0], 0)
		if !changed || recordProgress(next) != savedKills+1 || next.Contents[0].Description != caption {
			t.Errorf("%s after one more kill: %+v", code, next.Contents)
		}
		if err := (&Runtime{Defs: defs}).NormalizeEntryRecords(c); err != nil {
			t.Fatal(err)
		}
		if node := c.ActiveQuests[0].Contents[0]; node.Description != caption || node.ObjectiveValues[0] != savedKills {
			t.Errorf("%s at login: %+v", code, node)
		}
	}
}
