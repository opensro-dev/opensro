/*
===========================================================================

npcstyria_test.go - the arena manager stands only while its switch is on

===========================================================================
*/
package simulation

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestArenaManagerStandsOnlyWhenEnabled

Port-only (#3648): with SRO_STYRIA_CLASH on, every one of the six
authored stands holds exactly one arena manager - a stood one, or the
tables' own authored placement of the same codename - all at the one
identity the tables give the codename, carrying the manager service
and a talk row; off, no manager is stood and the roster is the
shipped one.
================
*/
func TestArenaManagerStandsOnlyWhenEnabled(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)

	t.Setenv(battlearena.Env, "off")
	t.Setenv(styria.Env, "off")
	authored := 0
	for _, npc := range LoadNpcWorldRoster(dir) {
		if npc.Codename == styria.ManagerCodename {
			authored++
		}
	}

	t.Setenv(styria.Env, "on")
	manager, ok := arenaRefsByCodename(loadNpcWorldRefs(dir))[styria.ManagerCodename]
	if !ok {
		t.Skip("the game data carries no NPC_BATTLE_ARENA_MANAGER row; rebuild the variant with the arena layers")
	}
	managers := []NpcDef{}
	for _, npc := range LoadNpcWorldRoster(dir) {
		if npc.Codename != styria.ManagerCodename {
			continue
		}
		managers = append(managers, npc)
		if npc.RefObjID != manager.refObjID {
			t.Fatalf("manager ref = %d, want the tables' %d", npc.RefObjID, manager.refObjID)
		}
		if !npc.Services.Has(NpcServiceArenaManager) {
			t.Fatalf("manager services = %v, want the arena manager service", npc.Services)
		}
		if npc.TalkFlags&NpcTalkFlagTalk == 0 {
			t.Fatal("the manager offers no talk row")
		}
	}
	for _, placement := range styria.ManagerPlacements {
		stand := Spawn{RegionID: placement.RegionID, X: placement.X, Z: placement.Z}
		held := 0
		for _, npc := range managers {
			if npc.Spawn.RegionID == stand.RegionID &&
				math.Hypot(npc.Spawn.X-stand.X, npc.Spawn.Z-stand.Z) <= arenaStandSharedRadius {
				held++
			}
		}
		if held != 1 {
			t.Fatalf("stand %+v holds %d managers, want exactly one", placement, held)
		}
	}
	if len(managers) < len(styria.ManagerPlacements) || len(managers) > len(styria.ManagerPlacements)+authored {
		t.Fatalf("managers = %d with %d authored, want the %d stands covered once", len(managers), authored, len(styria.ManagerPlacements))
	}
}

/*
================
TestArenaManagerStandsOncePerStandForEitherSwitch

Port-only (#3910): the Battle Arena switch alone stands the manager at
its six stands, as the Styria switch does; with both on it still
stands once per stand (one officer for both programmes); with both
off the roster is untouched.
================
*/
func TestArenaManagerStandsOncePerStandForEitherSwitch(t *testing.T) {
	cases := []struct {
		name         string
		styriaValue  string
		arenaValue   string
		wantManagers int
	}{
		{"both off", "off", "off", 0},
		{"battle arena only", "off", "on", len(styria.ManagerPlacements)},
		{"styria only", "on", "off", len(styria.ManagerPlacements)},
		{"both on", "on", "on", len(styria.ManagerPlacements)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(styria.Env, tc.styriaValue)
			t.Setenv(battlearena.Env, tc.arenaValue)
			roster := appendArenaManager(nil, testArenaIndex(testArenaRef(24642, styria.ManagerCodename)), worldNpcLookups{})
			stands := map[uint32]bool{}
			for _, npc := range roster {
				if npc.Codename != styria.ManagerCodename {
					t.Fatalf("unexpected roster row %q", npc.Codename)
				}
				if stands[npc.ObjectID] {
					t.Fatalf("two managers share identity %d", npc.ObjectID)
				}
				stands[npc.ObjectID] = true
			}
			if len(roster) != tc.wantManagers {
				t.Fatalf("managers = %d, want %d", len(roster), tc.wantManagers)
			}
		})
	}
}

/*
================
TestArenaManagerLeavesAnAuthoredStand

An authored npcpos row of the manager (the VSRO import places one at a
later-client stand) serves that stand: the roster stands the other
five beside it, each at the authored row's identity. With no manager
row in the tables nothing is stood.
================
*/
func TestArenaManagerLeavesAnAuthoredStand(t *testing.T) {
	t.Setenv(styria.Env, "on")
	t.Setenv(battlearena.Env, "off")
	const vsroManager = 24642
	ref := testArenaRef(vsroManager, styria.ManagerCodename)
	last := styria.ManagerPlacements[len(styria.ManagerPlacements)-1]
	authored := NpcDef{ObjectID: 200001, RefObjID: vsroManager, Codename: styria.ManagerCodename,
		Spawn: Spawn{RegionID: last.RegionID, X: last.X + 0.5, Y: last.Y, Z: last.Z - 0.5}}

	roster := appendArenaManager([]NpcDef{authored}, testArenaIndex(ref), worldNpcLookups{})
	if len(roster) != len(styria.ManagerPlacements) {
		t.Fatalf("roster = %d rows, want the authored one plus %d stood", len(roster), len(styria.ManagerPlacements)-1)
	}
	for _, npc := range roster[1:] {
		if npc.RefObjID != vsroManager {
			t.Fatalf("stood manager ref = %d, want the authored row's %d", npc.RefObjID, vsroManager)
		}
		if npc.Spawn.RegionID == last.RegionID && npc.Spawn.X == last.X && npc.Spawn.Z == last.Z {
			t.Fatal("the authored stand was stood a second time")
		}
	}

	if got := appendArenaManager(nil, map[string]npcWorldRef{}, worldNpcLookups{}); len(got) != 0 {
		t.Fatalf("no manager row: %d stood, want none", len(got))
	}
}

/*
================
TestArenaManagerTakesTheTreeRow

#4866: a tree that already carries the officer (the Alexandria layer
imports it as 24642) keeps one identity: every stand takes that row,
and a row without its npcchat line still speaks the manager's base
line. A tree without the row stands nobody (the boot refuses that case
first, LoadArenaKinds): the port synthesizes no second identity.
================
*/
func TestArenaManagerTakesTheTreeRow(t *testing.T) {
	t.Setenv(styria.Env, "on")
	const alexandriaRef = 24642
	tree := map[uint32]npcWorldRef{
		alexandriaRef: {refObjID: alexandriaRef, tidWord: 0x146, codename: styria.ManagerCodename, scale: 100},
	}
	roster := appendArenaManager(nil, arenaRefsByCodename(tree), worldNpcLookups{})
	if len(roster) != len(styria.ManagerPlacements) {
		t.Fatalf("stands = %d, want %d", len(roster), len(styria.ManagerPlacements))
	}
	for _, npc := range roster {
		if npc.RefObjID != alexandriaRef {
			t.Fatalf("manager ref = %d, want the tree's %d", npc.RefObjID, alexandriaRef)
		}
		if npc.BaseSpeechSymbol != styria.ManagerSpeech {
			t.Fatalf("manager speech = %q, want %q", npc.BaseSpeechSymbol, styria.ManagerSpeech)
		}
	}
	if stood := appendArenaManager(nil, arenaRefsByCodename(map[uint32]npcWorldRef{}), worldNpcLookups{}); len(stood) != 0 {
		t.Fatalf("a tree without the row stood %d managers, want none", len(stood))
	}
}
