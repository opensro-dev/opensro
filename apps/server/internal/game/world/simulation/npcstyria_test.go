/*
===========================================================================

npcstyria_test.go - the arena manager stands only while its switch is on

===========================================================================
*/
package simulation

import (
	"testing"

	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestArenaManagerStandsOnlyWhenEnabled

Port-only (#3648): with SRO_STYRIA_CLASH on, the roster gains the
arena manager at its six authored stands, carrying the manager
service and a talk row; off, no stand exists and the roster is the
shipped one.
================
*/
func TestArenaManagerStandsOnlyWhenEnabled(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)

	t.Setenv(styria.Env, "off")
	for _, npc := range LoadNpcWorldRoster(dir) {
		if npc.Codename == styria.ManagerCodename {
			t.Fatal("the arena manager stands while the switch is off")
		}
	}

	t.Setenv(styria.Env, "on")
	stands := 0
	for _, npc := range LoadNpcWorldRoster(dir) {
		if npc.Codename != styria.ManagerCodename {
			continue
		}
		stands++
		if npc.RefObjID != styria.ManagerRefObjID {
			t.Fatalf("manager ref = %d, want %d", npc.RefObjID, styria.ManagerRefObjID)
		}
		if !npc.Services.Has(NpcServiceArenaManager) {
			t.Fatalf("manager services = %v, want the arena manager service", npc.Services)
		}
		if npc.TalkFlags&NpcTalkFlagTalk == 0 {
			t.Fatal("the manager offers no talk row")
		}
		if npc.BaseSpeechSymbol != styria.ManagerSpeech {
			t.Fatalf("manager speech = %q, want %q", npc.BaseSpeechSymbol, styria.ManagerSpeech)
		}
	}
	if stands != len(styria.ManagerPlacements) {
		t.Fatalf("manager stands = %d, want %d", stands, len(styria.ManagerPlacements))
	}
}

/*
================
TestArenaManagerTakesTheTreeRow

#4866: a tree that already carries the officer (the Alexandria layer
imports it as 24642) keeps one identity: every Styria stand takes that
row. A tree without it gets the later client's row (26790). Either
way the stands speak the manager's base line.
================
*/
func TestArenaManagerTakesTheTreeRow(t *testing.T) {
	t.Setenv(styria.Env, "on")
	const alexandriaRef = 24642
	tree := map[uint32]npcWorldRef{
		alexandriaRef: {refObjID: alexandriaRef, tidWord: 0x146, codename: styria.ManagerCodename, scale: 100},
	}
	for name, test := range map[string]struct {
		refs map[uint32]npcWorldRef
		want uint32
	}{
		"tree row":    {tree, alexandriaRef},
		"no tree row": {map[uint32]npcWorldRef{}, styria.ManagerRefObjID},
	} {
		roster := appendArenaManager(nil, test.refs, worldNpcLookups{})
		if len(roster) != len(styria.ManagerPlacements) {
			t.Fatalf("%s: stands = %d, want %d", name, len(roster), len(styria.ManagerPlacements))
		}
		for _, npc := range roster {
			if npc.RefObjID != test.want {
				t.Fatalf("%s: manager ref = %d, want %d", name, npc.RefObjID, test.want)
			}
			if npc.BaseSpeechSymbol != styria.ManagerSpeech {
				t.Fatalf("%s: manager speech = %q, want %q", name, npc.BaseSpeechSymbol, styria.ManagerSpeech)
			}
		}
	}
}
