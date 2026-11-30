/*
===========================================================================

npcarenakinds_test.go - the arena NPC kinds resolve by codename

Port-only (#3648, #3910): every arena kind is the tables' own row,
found by codename; a switch whose kind the tables lack refuses, naming
the codename and the layer that stages it; and with both switches on
the roster and its model export carry one codename at one identity.

===========================================================================
*/
package simulation

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
testArenaRef

An NPC-class reference row at an identity the test chooses (the variant
allocates its own; nothing may assume the later client's).
================
*/
func testArenaRef(id uint32, codename string) npcWorldRef {
	return npcWorldRef{refObjID: id, tidWord: 0x146, codename: codename, scale: 100}
}

/*
================
testArenaIndex

A codename index over the given rows, as the roster loader builds one.
================
*/
func testArenaIndex(refs ...npcWorldRef) map[string]npcWorldRef {
	byID := make(map[uint32]npcWorldRef, len(refs))
	for _, ref := range refs {
		byID[ref.refObjID] = ref
	}
	return arenaRefsByCodename(byID)
}

/*
================
testArenaKinds

Resolved kinds over the given rows, every row a need.
================
*/
func testArenaKinds(t *testing.T, refs ...npcWorldRef) ArenaKinds {
	t.Helper()
	needs := make([]arenaKindNeed, 0, len(refs))
	for _, ref := range refs {
		needs = append(needs, arenaKindNeed{ref.codename, "test"})
	}
	kinds, err := resolveArenaKinds(testArenaIndex(refs...), needs)
	if err != nil {
		t.Fatalf("test kinds refused: %v", err)
	}
	return kinds
}

/*
================
TestArenaKindsResolveByCodename

A present codename resolves to the identity the tables give it,
whatever that is; a missing one refuses, naming every missing codename
once with the layer that stages it.
================
*/
func TestArenaKindsResolveByCodename(t *testing.T) {
	index := testArenaIndex(testArenaRef(51799, battlearena.ExchangerCodename),
		testArenaRef(24642, styria.ManagerCodename))
	needs := []arenaKindNeed{
		{styria.ManagerCodename, "styria layer"},
		{battlearena.ExchangerCodename, "arena layer"},
	}
	kinds, err := resolveArenaKinds(index, needs)
	if err != nil {
		t.Fatalf("present kinds refused: %v", err)
	}
	if kinds.ID(battlearena.ExchangerCodename) != 51799 || kinds.ID(styria.ManagerCodename) != 24642 {
		t.Fatalf("resolved ids = %d/%d, want 51799/24642",
			kinds.ID(battlearena.ExchangerCodename), kinds.ID(styria.ManagerCodename))
	}
	if kinds.ID(battlearena.GroundFlagCodename) != 0 {
		t.Fatal("an unresolved codename read an identity")
	}

	needs = append(needs, arenaKindNeed{battlearena.GroundFlagCodename, "arena layer"},
		arenaKindNeed{battlearena.GroundFlagCodename, "arena layer"})
	if _, err := resolveArenaKinds(index, needs); err == nil {
		t.Fatal("a missing kind did not refuse")
	} else if !strings.Contains(err.Error(), battlearena.GroundFlagCodename+" (staged by arena layer)") ||
		strings.Count(err.Error(), battlearena.GroundFlagCodename) != 1 {
		t.Fatalf("refusal %q does not name the missing kind once with its layer", err)
	}
}

/*
================
TestArenaKindsRefuseASharedCodename

Two rows of one codename are ambiguous: neither resolves, so the
switch refuses instead of standing either.
================
*/
func TestArenaKindsRefuseASharedCodename(t *testing.T) {
	index := testArenaIndex(testArenaRef(24642, styria.ManagerCodename), testArenaRef(26790, styria.ManagerCodename))
	if _, ok := index[styria.ManagerCodename]; ok {
		t.Fatal("a codename two rows share resolved")
	}
}

/*
================
TestArenaKindNeedsFollowTheSwitches

Off, no kind is needed; each switch needs its own; both together need
the manager once per switch and the union of the rest.
================
*/
func TestArenaKindNeedsFollowTheSwitches(t *testing.T) {
	codes := func() map[string]bool {
		out := map[string]bool{}
		for _, need := range arenaKindNeeds() {
			out[need.codename] = true
		}
		return out
	}
	t.Setenv(styria.Env, "off")
	t.Setenv(battlearena.Env, "off")
	if got := arenaKindNeeds(); len(got) != 0 {
		t.Fatalf("switches off need %v", got)
	}
	t.Setenv(styria.Env, "on")
	if got := codes(); !got[styria.ManagerCodename] || !got[styria.BoxCodename] || got[battlearena.ExchangerCodename] {
		t.Fatalf("styria needs %v", got)
	}
	t.Setenv(styria.Env, "off")
	t.Setenv(battlearena.Env, "on")
	got := codes()
	for _, code := range append(battlearena.FlagKindCodenames(), styria.ManagerCodename, battlearena.ExchangerCodename) {
		if !got[code] {
			t.Fatalf("battle arena needs %v, missing %s", got, code)
		}
	}
	if got[styria.BoxCodename] {
		t.Fatal("the battle arena needs the Styria box")
	}
}

/*
================
TestArenaRosterHasOneIdentityPerCodename

On the shipped tables with both switches on: the arena kinds resolve,
the roster's model export (unique RefObjIDs, sro-evidence
spawnable-npcs) carries no codename at two identities, the exchanger
stands at its own identity, and every kind's row is in the client's
mirror set (ArenaKinds.Defs).
================
*/
func TestArenaRosterHasOneIdentityPerCodename(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)
	t.Setenv(styria.Env, "on")
	t.Setenv(battlearena.Env, "on")
	kinds, err := LoadArenaKinds(dir)
	if err != nil {
		t.Skipf("the game data predates the arena kind staging (rebuild the variant with both arena layers on): %v", err)
	}
	byCode := map[string]uint32{}
	for _, npc := range LoadNpcWorldRoster(dir) {
		if id, seen := byCode[npc.Codename]; seen && id != npc.RefObjID {
			t.Fatalf("%s stands at two identities, %d and %d", npc.Codename, id, npc.RefObjID)
		}
		byCode[npc.Codename] = npc.RefObjID
	}
	exchanger := byCode[battlearena.ExchangerCodename]
	if exchanger == 0 || exchanger != kinds.ID(battlearena.ExchangerCodename) {
		t.Fatalf("exchanger stands at %d, want the resolved %d", exchanger, kinds.ID(battlearena.ExchangerCodename))
	}
	for code, id := range byCode {
		if id == exchanger && code != battlearena.ExchangerCodename {
			t.Fatalf("the exchanger's identity %d is %s's too", id, code)
		}
	}
	mirrored := map[uint32]string{}
	for _, def := range kinds.Defs() {
		mirrored[def.RefObjID] = def.Codename
	}
	for _, code := range append(battlearena.FlagKindCodenames(), styria.BoxCodename, battlearena.ExchangerCodename) {
		if id := kinds.ID(code); id == 0 || mirrored[id] != code {
			t.Fatalf("%s is not mirrored at its identity %d", code, id)
		}
	}
}
