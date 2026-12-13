/*
===========================================================================

spawnable_npcs_test.go - the bake roster carries the Forgotten World
attendants

The export is the model bake's only roster, so a kind the server stands
but the export omits is drawn by no client. The attendants stand in
their worlds' layers, never in npcpos, which is the gap this file pins:
the switch on publishes both kinds once, the switch off changes nothing.

===========================================================================
*/
package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/game/world/temple"
)

// The characterdata columns the roster loader reads, copied from
// internal/game/world/simulation/npcworlddata.go: the simulation package
// keeps them unexported, and a test outside it cannot name them.
const (
	spawnableColumnCount  = 100
	spawnableColService   = 0
	spawnableColRefObjID  = 1
	spawnableColCodename  = 2
	spawnableColNameStrID = 5
	spawnableColCharBit   = 8
	spawnableColTid1      = 9
	spawnableColTid2      = 10
	spawnableColTid3      = 11
	spawnableColScale     = 48
	spawnableColModel     = 52
)

// The shard's attendant placements per world: party-recall pillars, then
// instance exits (forgotten-world-attendants.md claim 1).
var spawnableAttendantCensus = map[int][2]int{
	63: {4, 2}, 64: {4, 2}, 65: {4, 2}, 66: {4, 2}, 67: {4, 2}, 68: {4, 2},
	69: {5, 2}, 70: {5, 2}, 71: {5, 2}, 72: {5, 2}, 73: {5, 2}, 74: {5, 2}, 75: {5, 2}, 76: {5, 2},
	77: {4, 2}, 78: {4, 2},
	79: {3, 1}, 80: {3, 1},
	81: {4, 2}, 82: {4, 2},
	83: {3, 1}, 84: {3, 1},
}

/*
================
spawnableCharacterRow

One characterdata row in the NPC class the roster loader admits: TID
1/2/2, a still stance at scale 100, level 0 and no hit points.
================
*/
func spawnableCharacterRow(refID int, codename string) string {
	cols := make([]string, spawnableColumnCount)
	for index := range cols {
		cols[index] = "0"
	}
	cols[spawnableColService] = "1"
	cols[spawnableColRefObjID] = strconv.Itoa(refID)
	cols[spawnableColCodename] = codename
	cols[spawnableColNameStrID] = "SN_" + codename
	cols[spawnableColCharBit] = "1"
	cols[spawnableColTid1] = "1"
	cols[spawnableColTid2] = "2"
	cols[spawnableColTid3] = "2"
	cols[spawnableColScale] = "100"
	cols[spawnableColModel] = "npc\\test.bsr"
	return strings.Join(cols, "\t")
}

/*
================
spawnableAttendantProjection

The shard's census as the evidence projection writes it: every recall and
exit placement in its world, with a nest id unique across the file.
================
*/
func spawnableAttendantProjection() map[string]any {
	worlds := make(map[string]any, temple.WorldCount)
	for world := temple.FirstWorldID; world <= temple.LastWorldID; world++ {
		counts := spawnableAttendantCensus[world]
		rows := make([]any, 0, counts[0]+counts[1])
		for index := 0; index < counts[0]+counts[1]; index++ {
			code := "NPC_FWORLD_RECALL_PARTY"
			if index >= counts[0] {
				code = "NPC_INS_EXIT_TELEPORT"
			}
			rows = append(rows, map[string]any{
				"nest": world*1000 + index, "codeName": code, "region": 32484,
				"x": index * 10, "y": 20, "z": 200, "direction": world,
			})
		}
		worlds[strconv.Itoa(world)] = rows
	}
	return map[string]any{
		"format": "opensro-temple-attendant-source-v1", "sourceSHA256": strings.Repeat("0", 64),
		"worlds": worlds,
	}
}

/*
================
spawnableTextdata

A textdata folder holding one placed town NPC, both attendant references
at their shard identities, and the placement file the projection writes.
================
*/
func spawnableTextdata(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	rows := []string{
		spawnableCharacterRow(2001, "NPC_CH_TEST"),
		spawnableCharacterRow(36033, "NPC_FWORLD_RECALL_PARTY"),
		spawnableCharacterRow(36032, "NPC_INS_EXIT_TELEPORT"),
	}
	ctf := []string{simulation.FlagWarCodenameMasterKeyNPC, simulation.FlagWarCodenameFlagNPC,
		simulation.FlagWarCodenameDoorRed, simulation.FlagWarCodenameDoorBlue}
	for _, poles := range simulation.FlagWarPoleCodenames {
		ctf = append(ctf, poles[:]...)
	}
	for i, code := range ctf {
		rows = append(rows, spawnableCharacterRow(24000+i, code))
	}
	characters := strings.Join(rows, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(dir, "characterdata_370000.txt"), []byte(characters), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "npcpos.txt"), []byte("2001\t25000\t0\t0\t0\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	names := "1\tSN_NPC_CH_TEST\tx\tx\tx\tx\tx\tx\tTest Town NPC\n"
	if err := os.WriteFile(filepath.Join(dir, "textdataname.txt"), []byte(names), 0o644); err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(spawnableAttendantProjection())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "temple-attendants.json"), data, 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

/*
================
TestSpawnableNpcRefsCarryTempleAttendants

On, the roster carries both attendant kinds exactly once, after every
placed type; off, it is the placed roster alone. The arena switches are
pinned off so a kind they stand cannot mask the attendants' own result.
================
*/
func TestSpawnableNpcRefsCarryTempleAttendants(t *testing.T) {
	dir := spawnableTextdata(t)
	t.Setenv(styria.Env, "off")
	t.Setenv(battlearena.Env, "off")

	t.Run("on publishes both kinds", func(t *testing.T) {
		t.Setenv(monster.EnvForgottenWorldEntry, "on")
		refs, err := spawnableNpcRefs(dir)
		if err != nil {
			t.Fatal(err)
		}
		counts := make(map[string]int, len(refs))
		position := make(map[string]int, len(refs))
		for index, ref := range refs {
			counts[ref.Codename]++
			position[ref.Codename] = index
		}
		if counts[simulation.FlagWarCodenameMasterKeyNPC] != 1 {
			t.Fatal("CTF master key missing with both later arena switches disabled")
		}
		placed, found := position["NPC_CH_TEST"]
		if !found {
			t.Fatalf("the placed NPC is missing from the roster: %+v", refs)
		}
		for _, code := range []string{"NPC_FWORLD_RECALL_PARTY", "NPC_INS_EXIT_TELEPORT"} {
			if counts[code] != 1 {
				t.Fatalf("%s appears %d times, want once: %+v", code, counts[code], refs)
			}
			if position[code] <= placed {
				t.Fatalf("%s comes before the placed types: %+v", code, refs)
			}
		}
	})

	t.Run("off publishes neither", func(t *testing.T) {
		t.Setenv(monster.EnvForgottenWorldEntry, "off")
		refs, err := spawnableNpcRefs(dir)
		if err != nil {
			t.Fatal(err)
		}
		if len(refs) == 0 {
			t.Fatal("the placed NPC did not resolve")
		}
		for _, ref := range refs {
			if ref.Codename == "NPC_FWORLD_RECALL_PARTY" || ref.Codename == "NPC_INS_EXIT_TELEPORT" {
				t.Fatalf("%s is in the roster with the switch off: %+v", ref.Codename, refs)
			}
		}
	})
}
