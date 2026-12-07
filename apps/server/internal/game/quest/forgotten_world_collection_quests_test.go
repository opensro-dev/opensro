/*
===========================================================================

forgotten_world_collection_quests_test.go - the four Collection Book quests

The table's shape needs no game data; the loadability run builds a synthetic
catalog with the rows the temple quest import brings and an item source that
resolves the fourteen weapons each quest offers. The objective tests drive
the Collection Book map directly: the talisman use that ticks them is the
action lane's (internal/game/action/collectionbook_test.go).

===========================================================================
*/
package quest

import (
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/collectionbook"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/testsupport/clientdata"
)

// collectionQuestIDs are the imported questdata ids, so the fixture catalog
// carries the rows the later client does.
var collectionQuestIDs = map[string]uint32{
	"QNO_FW_RB1_001": 717, "QNO_FW_BA1_001": 757, "QNO_FW_GS1_001": 784, "QNO_FW_RS1_001": 799,
}

// collectionThemeRewards resolves every weapon the four quests offer, in a
// fixed identity order, with the itemdata Country the pick check reads.
var collectionThemeRewards = func() map[string]uint32 {
	out := map[string]uint32{}
	identity := uint32(910000)
	for _, degree := range []string{collectionThemeDegree8, collectionThemeDegree9, collectionThemeDegree10, collectionThemeDegree11} {
		for _, weapon := range collectionThemeWeapons {
			out[weapon+degree] = identity
			identity++
		}
	}
	return out
}()

/*
================
collectionQuestItems

The fixture item source: every collection-theme weapon resolves with its
own country and id, and everything else falls through to the shared fake.
================
*/
type collectionQuestItems struct{ fakeItems }

/*
================
ItemRefByCodename
================
*/
func (collectionQuestItems) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	id, ok := collectionThemeRewards[codename]
	if !ok {
		return fakeItems{}.ItemRefByCodename(codename)
	}
	country := int64(1)
	if strings.HasPrefix(codename, "ITEM_CH_") {
		country = 0
	}
	return &enterworld.ItemRef{RefObjID: id, Codename: codename, Country: country, NameStrID: "SN_" + codename}, true
}

/*
================
collectionQuestCatalog

The shared fixture catalog, with the four imported questdata and
questcontentsdata rows appended when withRows is set. A catalog without
them is a build whose temple quest import left the quests out.
================
*/
func collectionQuestCatalog(t *testing.T, withRows bool) *Catalog {
	t.Helper()
	catalog := writeTestCatalog(t, true)
	if !withRows {
		return catalog
	}
	var questRows, contentsRows []string
	for _, spec := range forgottenWorldCollectionQuestSpecs() {
		id, ok := collectionQuestIDs[spec.Codename]
		if !ok {
			t.Fatalf("%s has no fixture quest id", spec.Codename)
		}
		questRows = append(questRows, fmt.Sprintf("1\t%d\t%s\t%d\tname\tSN_%s\tSN_PAY_%s\txxx\tSN_PAYCON_%s\tSN_NN_%s\tSN_NC_%s",
			id, spec.Codename, spec.MinLevel, spec.Codename, spec.Codename, spec.Codename, spec.Codename, spec.Codename))
		row := []string{spec.Codename, "name", "3", "xxx", "1", "SN_CON_" + spec.Codename + "_1"}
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
	return catalog
}

/*
================
collectionQuestRuntime

The fixture definitions with the catalogue rows present, the action owner
planning the inventory, and a granter that cannot pay (these quests pay no
experience).
================
*/
func collectionQuestRuntime(t *testing.T) *Runtime {
	t.Helper()
	clientdata.RequireGameData(t)
	items := collectionQuestItems{}
	defs, err := LoadDefinitions(collectionQuestCatalog(t, true), items)
	if err != nil {
		t.Fatalf("LoadDefinitions: %v", err)
	}
	rt, err := NewRuntime(&enterworld.Deps{Items: items}, defs,
		func(*enterworld.Character, int64, int64, uint32) ([]wire.Frame, bool) { return nil, true }, nil)
	if err != nil {
		t.Fatalf("NewRuntime: %v", err)
	}
	rt.PlanInventory = action.NewRuntime(&enterworld.Deps{Items: items}, nil).PlanQuestInventory
	return rt
}

/*
================
collectionQuestCharacter

A Chinese character of the given level, the race the reward-country check
reads from the model.
================
*/
func collectionQuestCharacter(level int64) *enterworld.Character {
	return &enterworld.Character{ID: 12, Name: "book", ModelCodename: "CHAR_CH_MAN_ADVENTURER", Level: &level}
}

/*
================
registerTheme

The whole theme up to the given slots, as talisman uses leave it.
================
*/
func registerTheme(book map[uint32]uint32, themeID uint32, slots ...uint8) map[uint32]uint32 {
	for _, slot := range slots {
		book, _ = collectionbook.Register(book, uint8(themeID), slot)
	}
	return book
}

/*
================
TestCollectionBookQuestTableIsTheEvidenceSet

Four quests, one NPC each, one theme each, the degrees and minimum levels
the scripts carry, and a one-quest completion limit.
================
*/
func TestCollectionBookQuestTableIsTheEvidenceSet(t *testing.T) {
	t.Parallel()

	want := []struct {
		code, npc, theme, degree string
		level                    uint8
	}{
		{"QNO_FW_RB1_001", "NPC_KT_DESIGNER", "THEME_GOD_TOGUI_RED_BLOOD", collectionThemeDegree8, 35},
		{"QNO_FW_BA1_001", "NPC_KT_MINISTER", "THEME_GOD_FLAME_BURNING_ABYSS", collectionThemeDegree9, 71},
		{"QNO_FW_GS1_001", "NPC_KT_GUILD", "THEME_GOD_WRECK_GREEN_DEEP_SEE", collectionThemeDegree10, 91},
		{"QNO_FW_RS1_001", "NPC_SD_M_AREA_SENMUTE", "THEME_GOD_WRECK_BLAME_SEE", collectionThemeDegree11, 101},
	}
	specs := forgottenWorldCollectionQuestSpecs()
	if len(specs) != len(want) {
		t.Fatalf("authored %d quests, want %d", len(specs), len(want))
	}
	for i, spec := range specs {
		row := want[i]
		talk := "SN_TALK_" + row.code + "_"
		if spec.Codename != row.code || spec.StartNpcCodename != row.npc || spec.EndNpcCodename != row.npc ||
			spec.CollectionThemeCodename != row.theme || spec.MinLevel != row.level {
			t.Fatalf("quest %d = %+v, want %+v", i, spec, row)
		}
		if spec.Objective != ObjectiveCollectionTheme || spec.KindByte != 1 || spec.MaxCompletions != 1 || spec.DivideType != 5 {
			t.Errorf("%s objective %d kind %d limit %d divide %d", spec.Codename, spec.Objective, spec.KindByte, spec.MaxCompletions, spec.DivideType)
		}
		if spec.OfferPromptSymbol != talk+"01" || spec.AcceptResponseSymbol != talk+"02" || spec.DenyResponseSymbol != talk+"03" ||
			spec.NotAchievedSymbol != talk+"04" || spec.InventoryFullSymbol != talk+"05" ||
			spec.CompletePromptSymbol != talk+"06" || spec.AchievedNowSymbol != talk+"07" {
			t.Errorf("%s talk set %+v", spec.Codename, spec)
		}
		if spec.RewardSelectionCount != 1 || !spec.RewardChoiceCheckCountry || len(spec.RewardItems) != 0 || spec.RewardExp != 0 || spec.RewardGold != 0 {
			t.Errorf("%s reward contract %+v", spec.Codename, spec)
		}
		if len(spec.RewardChoices) != len(collectionThemeWeapons) {
			t.Fatalf("%s offers %d choices, want %d", spec.Codename, len(spec.RewardChoices), len(collectionThemeWeapons))
		}
		for j, choice := range spec.RewardChoices {
			lead := choice.Items[0]
			if len(choice.Items) != 1 || lead.ItemCodename != collectionThemeWeapons[j]+row.degree || lead.Count != 1 {
				t.Fatalf("%s choice %d = %+v", spec.Codename, j, choice)
			}
		}
	}
}

/*
================
TestCollectionBookQuestsLoadOnlyWithTheirRows

The specs stand in a build whose import wrote the rows and nowhere else: a
catalog without them admits no Collection Book quest, so a switch-off build
stays native.
================
*/
func TestCollectionBookQuestsLoadOnlyWithTheirRows(t *testing.T) {
	clientdata.RequireGameData(t)

	defs, err := LoadDefinitions(collectionQuestCatalog(t, true), collectionQuestItems{})
	if err != nil {
		t.Fatalf("LoadDefinitions: %v", err)
	}
	for _, spec := range forgottenWorldCollectionQuestSpecs() {
		def, ok := defs.ByCodename(spec.Codename)
		if !ok {
			t.Fatalf("%s did not resolve with its rows present", spec.Codename)
		}
		if def.ContentsSymbol != "SN_CON_"+spec.Codename+"_1" || def.RefID != collectionQuestIDs[spec.Codename] {
			t.Errorf("%s loaded as id %d contents %s", spec.Codename, def.RefID, def.ContentsSymbol)
		}
	}

	bare, err := LoadDefinitions(collectionQuestCatalog(t, false), collectionQuestItems{})
	if err != nil {
		t.Fatalf("LoadDefinitions over the bare fixture: %v", err)
	}
	for _, spec := range forgottenWorldCollectionQuestSpecs() {
		if _, ok := bare.ByCodename(spec.Codename); ok {
			t.Fatalf("%s loaded without its questdata row", spec.Codename)
		}
	}
}

/*
================
TestCollectionBookQuestOfferFollowsTheMinimumLevelAndOneCompletion

The offer needs the script's minimum level, with no upper bound, and a
completed quest is never offered again (achievement limit 1).
================
*/
func TestCollectionBookQuestOfferFollowsTheMinimumLevelAndOneCompletion(t *testing.T) {
	rt := collectionQuestRuntime(t)
	def := mustQuest(t, rt, "QNO_FW_RB1_001")

	below := collectionQuestCharacter(int64(def.MinLevel) - 1)
	if offer := collectionQuestOffer(t, rt, below, def); offer != "" {
		t.Fatalf("offered below the minimum level: %s", offer)
	}
	c := collectionQuestCharacter(int64(def.MinLevel))
	if offer := collectionQuestOffer(t, rt, c, def); offer != def.OfferPromptSymbol {
		t.Fatalf("offer = %q, want %q", offer, def.OfferPromptSymbol)
	}
	// No upper bound: the same quest is offered at the level cap.
	if offer := collectionQuestOffer(t, rt, collectionQuestCharacter(110), def); offer != def.OfferPromptSymbol {
		t.Fatalf("offer at 110 = %q", offer)
	}

	c = collectionQuestCharacter(int64(def.MinLevel))
	if _, err := rt.StartQuest(c, def.Codename); err != nil {
		t.Fatalf("accept: %v", err)
	}
	c.CollectionBook = registerTheme(c.CollectionBook, collectionbook.ThemeToguiRedBlood, 1, 2, 3, 4, 5, 6, 7, 8)
	if _, err := rt.AdvanceNpcQuest(c, def.Codename, def.EndNpcCodename); err == nil {
		t.Fatal("a selection quest paid at the NPC")
	}
	pick := collectionThemeRewards[collectionThemeWeapons[0]+collectionThemeDegree8]
	if _, err := rt.HandleRewardSelect(c, collectionQuestPick(def.RefID, pick)); err != nil {
		t.Fatalf("turn-in: %v", err)
	}
	if offer := collectionQuestOffer(t, rt, c, def); offer != "" {
		t.Fatalf("offered again after one completion: %s", offer)
	}
}

/*
================
collectionQuestOffer

The prompt of the quest's offer row at its giver, or "" when it is not
offered.
================
*/
func collectionQuestOffer(t *testing.T, rt *Runtime, c *enterworld.Character, def *Definition) string {
	t.Helper()
	for _, option := range rt.OptionsForNpc(c, def.StartNpcCodename) {
		if option.Codename == def.Codename && !option.Complete && !option.Informational {
			return option.PromptSymbol
		}
	}
	return ""
}

/*
================
collectionQuestPick

The 0x729A body the reward window composes: the quest id, a pick count of
one and the picked item's RefObjID.
================
*/
func collectionQuestPick(refID, itemRef uint32) []byte {
	body := append(u32le(refID), 1)
	return append(body, u32le(itemRef)...)
}

/*
================
TestCollectionBookQuestProgressCountsRegisteredTalismans

Progress is the theme's registered count and the objective stands only at
eight, which the eighth registration announces with the quest's _07 line.
================
*/
func TestCollectionBookQuestProgressCountsRegisteredTalismans(t *testing.T) {
	rt := collectionQuestRuntime(t)
	def := mustQuest(t, rt, "QNO_FW_RB1_001")
	c := collectionQuestCharacter(int64(def.MinLevel))
	if _, err := rt.StartQuest(c, def.Codename); err != nil {
		t.Fatalf("accept: %v", err)
	}
	updater := rt.InventoryUpdater()

	c.CollectionBook = registerTheme(c.CollectionBook, collectionbook.ThemeToguiRedBlood, 1, 2, 3, 4, 5, 6, 7)
	if frames, _ := updater(c); len(frames) != 1 || hasNotice(frames, def.AchievedNowSymbol) {
		t.Fatalf("seven talismans: %+v, want one journal update and no banner", frames)
	}
	record := c.ActiveQuests[0]
	if got := record.Contents[0].ObjectiveValues; len(got) != 1 || got[0] != 7 {
		t.Fatalf("progress = %v, want 7", got)
	}
	if record.Contents[0].Kind != 1 || objectiveMet(c, def, record) {
		t.Fatalf("seven of eight: node %+v, objective met %v", record.Contents[0], objectiveMet(c, def, record))
	}

	c.CollectionBook = registerTheme(c.CollectionBook, collectionbook.ThemeToguiRedBlood, 8)
	frames, _ := updater(c)
	if !hasNotice(frames, def.AchievedNowSymbol) {
		t.Fatalf("the eighth registration did not send %s: %+v", def.AchievedNowSymbol, frames)
	}
	record = c.ActiveQuests[0]
	if got := record.Contents[0].ObjectiveValues; len(got) != 1 || got[0] != collectionbook.SlotsPerTheme {
		t.Fatalf("progress = %v, want 8", got)
	}
	if record.Contents[0].Kind != 0 || !objectiveMet(c, def, record) {
		t.Fatalf("eight of eight: node %+v, objective met %v", record.Contents[0], objectiveMet(c, def, record))
	}
	// The book is untouched: no registration is ever removed.
	if !collectionbook.ThemeAccomplished(c.CollectionBook, collectionbook.ThemeToguiRedBlood) {
		t.Fatal("the update dropped a registration")
	}
}

/*
================
TestCollectionBookThemeFinishedBeforeAcceptanceStandsComplete

The native setup and enter-world paths re-check every mission, so a theme
finished before the acceptance stands complete in the record at once.
================
*/
func TestCollectionBookThemeFinishedBeforeAcceptanceStandsComplete(t *testing.T) {
	rt := collectionQuestRuntime(t)
	def := mustQuest(t, rt, "QNO_FW_BA1_001")
	c := collectionQuestCharacter(int64(def.MinLevel))
	c.CollectionBook = registerTheme(c.CollectionBook, collectionbook.ThemeFlameBurningAbyss, 1, 2, 3, 4, 5, 6, 7, 8)

	if _, err := rt.StartQuest(c, def.Codename); err != nil {
		t.Fatalf("accept: %v", err)
	}
	record := c.ActiveQuests[0]
	if got := record.Contents[0].ObjectiveValues; len(got) != 1 || got[0] != collectionbook.SlotsPerTheme {
		t.Fatalf("progress at accept = %v, want the finished theme's 8", got)
	}
	if !record.Contents[0].CompletionReached || record.Contents[0].Kind != 0 || !objectiveMet(c, def, record) {
		t.Fatalf("node %+v, objective met %v", record.Contents[0], objectiveMet(c, def, record))
	}
}

/*
================
TestCollectionBookQuestTurnInTakesOnePickOfTheCharactersCountry

One pick settles it; the other race's weapon is refused and settles
nothing; a full bag answers the quest's _05 line and leaves it achieved and
unpaid; a paid turn-in leaves the book exactly as the registrations made it.
================
*/
func TestCollectionBookQuestTurnInTakesOnePickOfTheCharactersCountry(t *testing.T) {
	rt := collectionQuestRuntime(t)
	def := mustQuest(t, rt, "QNO_FW_RS1_001")
	c := collectionQuestCharacter(int64(def.MinLevel))
	c.CollectionBook = registerTheme(c.CollectionBook, collectionbook.ThemeWreckBlameSea, 1, 2, 3, 4, 5, 6, 7, 8)
	if _, err := rt.StartQuest(c, def.Codename); err != nil {
		t.Fatalf("accept: %v", err)
	}
	book := maps.Clone(c.CollectionBook)

	if result, err := rt.HandleRewardSelect(c, u32le(def.RefID)); err != nil || len(result.Frames) != 1 || !reflect.DeepEqual(result.Frames[0].Payload, []byte{2, rewardRefusalCount}) {
		t.Fatalf("no pick: %+v %v", result.Frames, err)
	}
	european := collectionThemeRewards[collectionThemeWeapons[len(collectionThemeWeapons)-1]+collectionThemeDegree11]
	if result, err := rt.HandleRewardSelect(c, collectionQuestPick(def.RefID, european)); err != nil || len(result.Frames) != 1 || !reflect.DeepEqual(result.Frames[0].Payload, []byte{2, rewardRefusalUnknown}) {
		t.Fatalf("a Chinese picked a European weapon: %+v %v", result.Frames, err)
	}
	if len(c.ActiveQuests) != 1 || questCompleted(c, def.RefID) {
		t.Fatal("a refused pick settled the quest")
	}

	plan := rt.PlanInventory
	rt.PlanInventory = func(*enterworld.Character, []inventory.ItemAmount, []inventory.ItemAmount) ([]enterworld.InventoryRow, []wire.Frame, error) {
		return nil, nil, &inventory.Fault{Code: wire.ErrCodeStorageFull, Reason: "no room"}
	}
	pick := collectionThemeRewards[collectionThemeWeapons[0]+collectionThemeDegree11]
	result, err := rt.HandleRewardSelect(c, collectionQuestPick(def.RefID, pick))
	var refusal *dialogueRefusal
	if !errors.As(err, &refusal) || refusal.DialogueSymbol() != def.InventoryFullSymbol || len(result.Frames) != 0 {
		t.Fatalf("full bag: %+v %v, want the %s line", result.Frames, err, def.InventoryFullSymbol)
	}
	if len(c.ActiveQuests) != 1 || questCompleted(c, def.RefID) || !objectiveMet(c, def, c.ActiveQuests[0]) {
		t.Fatal("a full bag left the quest other than achieved and unpaid")
	}

	rt.PlanInventory = plan
	if _, err := rt.HandleRewardSelect(c, collectionQuestPick(def.RefID, pick)); err != nil {
		t.Fatalf("turn-in: %v", err)
	}
	if len(c.ActiveQuests) != 0 || !questCompleted(c, def.RefID) {
		t.Fatal("the paid turn-in did not complete the quest")
	}
	if !reflect.DeepEqual(c.CollectionBook, book) {
		t.Fatalf("the turn-in changed the book: %#x, want %#x", c.CollectionBook, book)
	}
}
