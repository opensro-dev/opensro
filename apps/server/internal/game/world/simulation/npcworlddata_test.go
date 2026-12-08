/*
===========================================================================

npcworlddata_test.go - the shipped NPC world roster

Conversation and shop authority, merchant tabs and quest greetings of the
shipped NPC roster.

===========================================================================
*/
package simulation

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"

	"opensro.online/server/internal/game/world/alexandria"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

var (
	sharedRosterMu sync.Mutex
	sharedRosters  = map[string][]NpcDef{}
)

/*
================
sharedNpcWorldRoster

LoadNpcWorldRoster over dir, parsed once per (dir, feature switches)
for the whole test process: the loader re-reads and re-projects the
ten shipped text tables, and a dozen tests each paid that per call
until the package pressed its test budget (#2562). Callers get a copy
of the slice header over shared rows - the rows are read-only, and
the copy keeps an AppendTeleportGates append from writing into the
shared backing array.
================
*/
func sharedNpcWorldRoster(dir string) []NpcDef {
	key := dir + "|" + strconv.FormatBool(janganAlchemyShopActive()) + "|" +
		strconv.FormatBool(janganAboveDegree9GoodsOff()) + "|" + os.Getenv(alexandria.EnvAlexandria)
	sharedRosterMu.Lock()
	roster, ok := sharedRosters[key]
	if !ok {
		roster = LoadNpcWorldRoster(dir)
		sharedRosters[key] = roster
	}
	sharedRosterMu.Unlock()
	return append([]NpcDef(nil), roster...)
}

/*
================
TestShippedNpcWorldRosterCarriesConversationAndShopAuthority
================
*/
func TestShippedNpcWorldRosterCarriesConversationAndShopAuthority(t *testing.T) {
	dir := clientdata.RetailTextdataDir(t)
	roster := sharedNpcWorldRoster(dir)
	if len(roster) < 150 {
		t.Skipf("shipped NPC world data unavailable (loaded %d rows)", len(roster))
	}
	byCode := make(map[string]NpcDef)
	for _, npc := range roster {
		if npc.ObjectID == 0 || !npc.AuthoredSpawn {
			t.Fatalf("%s is not a stable authored world row: %+v", npc.Codename, npc)
		}
		byCode[npc.Codename] = npc
	}
	lipria := byCode["NPC_EU_ADVICE"]
	if lipria.BaseSpeechSymbol != "SN_NPC_EU_ADVICE_BS" || lipria.TalkFlags&NpcTalkFlagTalk == 0 {
		t.Fatalf("Lipria conversation contract = %+v", lipria)
	}
	for _, code := range []string{"NPC_EU_SMITH", "NPC_CH_SMITH", "NPC_EU_ARMOR"} {
		npc := byCode[code]
		if len(npc.NpcTalkStoreGroups) == 0 || npc.TalkFlags&NpcTalkFlagShop == 0 {
			t.Fatalf("%s has no authored shop projection: %+v", code, npc)
		}
		if got := npc.NpcTalkStoreGroups[0].StoreGroupID; got != npc.RefObjID {
			t.Fatalf("%s menu storeGroupId0c = %d, want character RefObjID %d", code, got, npc.RefObjID)
		}
	}
}

/*
================
TestPublishedMerchantBranchesCoverAllTabs
================
*/
func TestPublishedMerchantBranchesCoverAllTabs(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)
	roster := sharedNpcWorldRoster(dir)
	if len(roster) < 150 {
		t.Fatal("published merchant roster missing")
	}
	observed := map[string]int{}
	for _, npc := range roster {
		branches := map[int32]int{}
		for _, group := range npc.NpcTalkStoreGroups {
			for _, tab := range group.Tabs {
				if tab.GroupID <= 0 || tab.GroupLabelSymbol == "" {
					t.Fatalf("%s has ungrouped tab %+v", npc.Codename, tab)
				}
				branches[tab.GroupID]++
				if branches[tab.GroupID] > 4 {
					t.Fatalf("%s branch %d exceeds authored tab strip", npc.Codename, tab.GroupID)
				}
			}
		}
		observed[npc.Codename] = len(branches)
	}
	for code, count := range map[string]int{"NPC_CH_ARMOR": 2, "NPC_EU_ARMOR": 2, "NPC_KT_ARMOR": 4} {
		if observed[code] != count {
			t.Fatalf("%s branches=%d want %d", code, observed[code], count)
		}
	}
}

/*
================
TestNpcQuestGreetingsNeverBorrowMissingNpcChatPS
================
*/
func TestNpcQuestGreetingsNeverBorrowMissingNpcChatPS(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)
	roster := sharedNpcWorldRoster(dir)
	text := map[string]bool{}
	for _, row := range readNpcTabbed(filepath.Join(dir, "textquest.txt")) {
		if len(row) > 2 {
			text[row[1]] = true
		}
	}
	found := 0
	for _, npc := range roster {
		if npc.QuestSpeechSymbol != "" && !text[npc.QuestSpeechSymbol] {
			t.Fatalf("%s unresolved greeting %s", npc.Codename, npc.QuestSpeechSymbol)
		}
		if npc.Codename == "NPC_EU_ADVICE" || npc.Codename == "NPC_EU_ADVICE2" || npc.Codename == "NPC_EU_ADVICE3" {
			found++
			if npc.QuestSpeechSymbol != "SN_"+npc.Codename+"_QS" {
				t.Fatalf("guide greeting %+v", npc)
			}
		}
	}
	if found != 3 {
		t.Fatalf("guide coverage %d", found)
	}
}

/*
================
TestShippedFortressBindingsComeFromColumn55

Column 55 of characterdata and teleportbuilding names the fortress whose
treasury a merchant or gate pays (the retail server's fortress binding).
v1.150 enables only FORTRESS_JANGAN; its smith and its town gate bind to it,
and rows naming no fortress stay untaxed.
================
*/
func TestShippedFortressBindingsComeFromColumn55(t *testing.T) {
	dir := clientdata.RetailTextdataDir(t)
	roster := sharedNpcWorldRoster(dir)
	if len(roster) < 150 {
		t.Skipf("shipped NPC world data unavailable (loaded %d rows)", len(roster))
	}
	gates, err := AppendTeleportGates(dir, roster)
	if err != nil {
		t.Fatal(err)
	}
	bound := make(map[string]uint32)
	for _, npc := range gates {
		bound[npc.Codename] = npc.FortressID
	}
	want := map[string]uint32{"NPC_CH_SMITH": 1, "STORE_CH_GATE": 1, "NPC_CH_HORSE": 0, "NPC_WC_SMITH": 0}
	for code, id := range want {
		if got, ok := bound[code]; !ok || got != id {
			t.Fatalf("%s fortress = %d (present %v), want %d", code, got, ok, id)
		}
	}
}

/*
================
TestRuntimeGateKindsCarryTheQuestGate

The shipped teleportbuilding places every gate but one: INS_QUEST_TELEPORT
(region zero) is raised at run time, by a quest instance's exit and by a
Forgotten World Hole. It is a runtime kind with its bounds, never a placed
roster gate.
================
*/
func TestRuntimeGateKindsCarryTheQuestGate(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := clientdata.RetailTextdataDir(t)
	kinds, err := LoadRuntimeGateKinds(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(kinds) != 1 {
		t.Fatalf("runtime gate kinds = %+v, want INS_QUEST_TELEPORT alone", kinds)
	}
	gate := kinds[0]
	if gate.Codename != "INS_QUEST_TELEPORT" || gate.Teleport == nil || gate.Teleport.Radius <= 0 || gate.Teleport.Height <= 0 ||
		gate.TidWord&0x1e != 0x10 || gate.AuthoredSpawn || gate.ObjectID != 0 {
		t.Fatalf("runtime gate kind = %+v", gate)
	}
	placed, err := AppendTeleportGates(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, npc := range placed {
		if npc.RefObjID == gate.RefObjID {
			t.Fatalf("runtime gate %d placed in the roster", gate.RefObjID)
		}
	}
}

/*
================
TestCharacterRefsByCodename

The journal's kind catalogue: an NPC-class row resolves by codename
whether or not anything places it (the Flame Master stands only in
his quest instance); a codename two rows share is ambiguous and
resolves to neither; a monster-class row is not an NPC kind.
================
*/
func TestCharacterRefsByCodename(t *testing.T) {
	dir := t.TempDir()
	rows := strings.Join([]string{
		muhanCharacterRow(23260, "NPC_CH_QT_FLAMEMASTER", 2),
		muhanCharacterRow(21901, "NPC_TEST_GIVER", 2),
		muhanCharacterRow(21902, "NPC_TEST_GIVER", 2),
		muhanCharacterRow(51300, "MOB_TEST_KIND", 1),
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(dir, "characterdata_25000.txt"), []byte(rows), 0o644); err != nil {
		t.Fatal(err)
	}
	refs := CharacterRefsByCodename(dir)
	if refs["NPC_CH_QT_FLAMEMASTER"] != 23260 {
		t.Fatalf("scene NPC ref = %d, want 23260", refs["NPC_CH_QT_FLAMEMASTER"])
	}
	if _, ok := refs["NPC_TEST_GIVER"]; ok {
		t.Fatal("a codename two rows share resolved")
	}
	if _, ok := refs["MOB_TEST_KIND"]; ok {
		t.Fatal("a monster-class row resolved as an NPC kind")
	}
}
