/*
===========================================================================

battlearena_flag_name_test.go - the Battle Arena Flag objects carry
their display names

Port-only (#3910). The client draws a spawned NPC's name from the
create row before its own reference row, so a pole or a dropped flag
whose row carries its codename shows the codename over it. Every Flag
object takes the name the arena kinds resolved from the tables.

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
)

// arenaKindFixtureColumns is a characterdata row's width in the
// fixture: every column the NPC roster loader reads (its last, the
// max HP, is column 59).
const arenaKindFixtureColumns = 60

// arenaKindFixtureFirstID is the first identity the fixture allocates.
const arenaKindFixtureFirstID = 60001

/*
================
arenaKindFixtureNames

Each kind the Battle Arena switch needs, with the name its fixture
row's string identity resolves to. The pole and flag names are the
later client's own (textdata_object "Flagpole (Red)" and its kin).
================
*/
func arenaKindFixtureNames() map[string]string {
	return map[string]string{
		styria.ManagerCodename:              "Battle Arena Manager",
		battlearena.ExchangerCodename:       "Battle Arena Exchanger",
		battlearena.PoleRedCodename:         "Flagpole (Red)",
		battlearena.PoleRedFlyingCodename:   "Flagpole (Red)",
		battlearena.PoleBlueCodename:        "Flagpole (Blue)",
		battlearena.PoleBlueFlyingCodename:  "Flagpole (Blue)",
		battlearena.PoleWhiteCodename:       "Flagpole",
		battlearena.PoleWhiteFlyingCodename: "Flagpole",
		battlearena.GroundFlagCodename:      "Flag",
	}
}

/*
================
arenaKindFixtureRow

One TID 1/2/2 NPC characterdata row and its textdataname row.
================
*/
func arenaKindFixtureRow(id int, codename string, name string) (character, text string) {
	cols := make([]string, arenaKindFixtureColumns)
	for index := range cols {
		cols[index] = "0"
	}
	strID := "SN_" + codename
	cols[0], cols[1], cols[2], cols[5] = "1", strconv.Itoa(id), codename, strID
	cols[8], cols[9], cols[10], cols[11] = "1", "1", "2", "2"
	cols[46], cols[47], cols[48] = "16", "50", "100"
	cols[52] = `npc\arena\` + strings.ToLower(codename) + ".bsr"
	cols[57], cols[59] = "1", "100"
	textCols := []string{"1", strID, "", "", "", "", "", "", name}
	return strings.Join(cols, "\t"), strings.Join(textCols, "\t")
}

/*
================
arenaKindsFixture

The arena kinds resolved, through the boot loader, from a textdata
directory holding only the kinds the Battle Arena switch needs.
================
*/
func arenaKindsFixture(t *testing.T) simulation.ArenaKinds {
	t.Helper()
	t.Setenv(battlearena.Env, "on")
	t.Setenv(styria.Env, "off")
	var characters, texts []string
	id := arenaKindFixtureFirstID
	names := arenaKindFixtureNames()
	for _, code := range simulation.FlagWarKindCodenames() {
		names[code] = "CTF object"
	}
	for codename, name := range names {
		character, text := arenaKindFixtureRow(id, codename, name)
		characters, texts = append(characters, character), append(texts, text)
		id++
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "characterdata.txt"), []byte(strings.Join(characters, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "textdataname.txt"), []byte(strings.Join(texts, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	kinds, err := simulation.LoadArenaKinds(dir)
	if err != nil {
		t.Fatalf("fixture kinds refused: %v", err)
	}
	return kinds
}

/*
================
arenaCreateRowNamed

Whether a create row carries the name as its length-prefixed tail.
================
*/
func arenaCreateRowNamed(row []byte, name string) bool {
	tail := binary.LittleEndian.AppendUint16(nil, uint16(len(name)))
	return bytes.HasSuffix(row, append(tail, name...))
}

/*
================
TestArenaFlagObjectsCarryTheirNames

A Flag match's poles, in every owner and shape, and a dropped flag:
each create row carries the kind's display name ("Flagpole (Red)",
"Flag"), not its codename.
================
*/
func TestArenaFlagObjectsCarryTheirNames(t *testing.T) {
	kinds := arenaKindsFixture(t)
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	rt.NpcSpawn.ArenaKinds = kinds
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	match := onlyArenaMatch(t, rt)
	red := fighters[0]
	if match.participants[red.ID].side != 0 {
		red = fighters[1]
	}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs)
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	var blue *enterworld.Character
	for _, c := range fighters {
		if match.participants[c.ID].side == 1 {
			blue = c
		}
	}
	rt.battleArenaRecordDeath(testDivision, red, blue)
	if len(match.flag.Grounds) != 1 {
		t.Fatal("the dying carrier dropped no flag")
	}

	names := arenaKindFixtureNames()
	seen := map[string]bool{}
	for _, def := range rt.WorldNpcs(testDivision, uint32(match.lease.ID)) {
		want, ok := names[def.Codename]
		if !ok {
			continue
		}
		seen[def.Codename] = true
		if def.RefObjID != kinds.ID(def.Codename) {
			t.Fatalf("%s stands at %d, want its resolved %d", def.Codename, def.RefObjID, kinds.ID(def.Codename))
		}
		if row := simulation.BuildNpcCreateRow(def, def.Spawn); !arenaCreateRowNamed(row, want) {
			t.Fatalf("%s's create row does not carry %q (name %q)", def.Codename, want, def.Name)
		}
	}
	for _, code := range battlearena.FlagKindCodenames() {
		if !seen[code] {
			t.Fatalf("the match stood no %s", code)
		}
	}
}
