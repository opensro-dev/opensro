/*
===========================================================================

npcbattlearena_test.go - the arena exchanger stands only with its switch

Port-only (#3910): with SRO_BATTLE_ARENA on, the roster gains the arena
exchanger at its one authored stand, offering the coin store's two tabs
at the ids the shop catalogue derives; off, the roster is the shipped
one.

===========================================================================
*/
package simulation

import (
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestArenaExchangerStandsOnlyWithItsSwitch
================
*/
func TestArenaExchangerStandsOnlyWithItsSwitch(t *testing.T) {
	const maxTab, maxGroup int32 = 500, 90

	const stagedExchanger = 51799
	index := testArenaIndex(testArenaRef(stagedExchanger, battlearena.ExchangerCodename))

	t.Setenv(battlearena.Env, "off")
	if roster := appendArenaExchanger(nil, index, worldNpcLookups{}, maxTab, maxGroup); len(roster) != 0 {
		t.Fatalf("switch off: roster gained %d rows, want none", len(roster))
	}

	t.Setenv(battlearena.Env, "on")
	roster := appendArenaExchanger(nil, index, worldNpcLookups{}, maxTab, maxGroup)
	if len(roster) != 1 {
		t.Fatalf("switch on: roster gained %d rows, want the one exchanger", len(roster))
	}
	npc := roster[0]
	if npc.Codename != battlearena.ExchangerCodename || npc.RefObjID != stagedExchanger {
		t.Fatalf("exchanger = %q/%d, want %q/%d", npc.Codename, npc.RefObjID,
			battlearena.ExchangerCodename, stagedExchanger)
	}
	if npc.Spawn.RegionID != arenaExchangerStand.RegionID {
		t.Fatalf("exchanger region = %d, want the authored %d", npc.Spawn.RegionID, arenaExchangerStand.RegionID)
	}
	if !npc.Services.Has(NpcServiceArenaExchanger) {
		t.Fatalf("exchanger services = %v, want the arena exchanger service", npc.Services)
	}
	if npc.TalkFlags&NpcTalkFlagShop == 0 {
		t.Fatal("the exchanger offers no shop row")
	}
	if npc.ObjectID >= arenaManagerGIDBase && npc.ObjectID < arenaManagerGIDBase+6 {
		t.Fatalf("exchanger identity %d collides with a manager stand", npc.ObjectID)
	}
	if len(npc.NpcTalkStoreGroups) != len(battlearena.StoreTabs) {
		t.Fatalf("store groups = %d, want %d", len(npc.NpcTalkStoreGroups), len(battlearena.StoreTabs))
	}
	for index, tab := range battlearena.StoreTabs {
		got := npc.NpcTalkStoreGroups[index].Tabs
		if len(got) != 1 || got[0].TabID != maxTab+tab.Offset || got[0].GroupLabelSymbol != tab.GroupLabelSymbol {
			t.Fatalf("group %d tabs = %+v, want tab %d of %q", index, got, maxTab+tab.Offset, tab.GroupLabelSymbol)
		}
		if group := npc.NpcTalkStoreGroups[index].StoreGroupID; group != stagedExchanger {
			t.Fatalf("group %d names store %d, want the exchanger's own %d", index, group, stagedExchanger)
		}
	}

	if got := appendArenaExchanger(nil, map[string]npcWorldRef{}, worldNpcLookups{}, maxTab, maxGroup); len(got) != 0 {
		t.Fatalf("no exchanger row: %d stood, want none", len(got))
	}
}

/*
================
TestArenaExchangerTabsAreTheCataloguesTabs

On the shipped tables, the exchanger's tab ids are the ones the shop
catalogue gives the coin store: the largest refshoptab id (the
catalogue's base, commerce/arenastore.go) plus each tab's offset. The
roster derives its base from the NPC-reachable tabs; this pins that the
two bases agree, so the talk row opens the tabs the catalogue stocks.
================
*/
func TestArenaExchangerTabsAreTheCataloguesTabs(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)

	var catalogueMax int32
	for _, row := range readNpcTabbed(filepath.Join(dir, "refshoptab.txt")) {
		if len(row) < 6 || strings.TrimSpace(row[0]) != "1" {
			continue
		}
		id, err := strconv.ParseInt(strings.TrimSpace(row[2]), 10, 32)
		if err != nil {
			t.Fatalf("refshoptab id %q: %v", row[2], err)
		}
		catalogueMax = max(catalogueMax, int32(id))
	}

	t.Setenv(battlearena.Env, "on")
	if _, ok := arenaRefsByCodename(loadNpcWorldRefs(dir))[battlearena.ExchangerCodename]; !ok {
		t.Skip("the game data carries no NPC_BATTLE_ARENA_EXCHANGER row; rebuild the variant with SRO_BATTLE_ARENA on")
	}
	for _, npc := range LoadNpcWorldRoster(dir) {
		if npc.Codename != battlearena.ExchangerCodename {
			continue
		}
		for index, tab := range battlearena.StoreTabs {
			if got := npc.NpcTalkStoreGroups[index].Tabs[0].TabID; got != catalogueMax+tab.Offset {
				t.Fatalf("%s: roster tab %d, catalogue tab %d", tab.Name, got, catalogueMax+tab.Offset)
			}
		}
		return
	}
	t.Fatal("switch on: no exchanger in the roster")
}
