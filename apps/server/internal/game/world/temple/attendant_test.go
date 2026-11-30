/*
===========================================================================

attendant_test.go - the attendant projection loader

A synthetic file carries the shard's census in each temple world, so the
loader's world coverage, per-kind counts and total are exercised. Every
refusal the boot path makes is tested by name.

===========================================================================
*/
package temple

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

/*
================
attendantCensus

The shard's placements per world: party-recall pillars, then instance
exits (forgotten-world-attendants.md claim 1).
================
*/
var attendantCensus = map[int][2]int{
	63: {4, 2}, 64: {4, 2}, 65: {4, 2}, 66: {4, 2}, 67: {4, 2}, 68: {4, 2},
	69: {5, 2}, 70: {5, 2}, 71: {5, 2}, 72: {5, 2}, 73: {5, 2}, 74: {5, 2}, 75: {5, 2}, 76: {5, 2},
	77: {4, 2}, 78: {4, 2},
	79: {3, 1}, 80: {3, 1},
	81: {4, 2}, 82: {4, 2},
	83: {3, 1}, 84: {3, 1},
}

/*
================
attendantFile

Writes one projection and returns its path.
================
*/
func attendantFile(t *testing.T, file stagedAttendants) string {
	t.Helper()
	data, err := json.Marshal(file)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "temple-attendants.json")
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

/*
================
fullAttendantFile

The shard's census: every recall and exit placement in its world.
================
*/
func fullAttendantFile() stagedAttendants {
	worlds := make(map[string][]stagedAttendant, WorldCount)
	for world := FirstWorldID; world <= LastWorldID; world++ {
		counts := attendantCensus[world]
		rows := make([]stagedAttendant, 0, counts[0]+counts[1])
		for index := 0; index < counts[0]+counts[1]; index++ {
			code := "NPC_FWORLD_RECALL_PARTY"
			if index >= counts[0] {
				code = "NPC_INS_EXIT_TELEPORT"
			}
			rows = append(rows, stagedAttendant{
				Nest: uint32(world*1000 + index), CodeName: code, Region: 32484,
				X: float64(index * 10), Y: 20, Z: 200, Direction: uint16(world),
			})
		}
		worlds[strconv.Itoa(world)] = rows
	}
	return stagedAttendants{Format: "opensro-temple-attendant-source-v1", Worlds: worlds}
}

/*
================
TestLoadAttendantsCarriesTheCensus
================
*/
func TestLoadAttendantsCarriesTheCensus(t *testing.T) {
	defs, err := LoadAttendants(attendantFile(t, fullAttendantFile()))
	if err != nil {
		t.Fatal(err)
	}
	if got := defs.Count(); got != AttendantCount {
		t.Fatalf("count = %d, want %d", got, AttendantCount)
	}
	worlds := defs.Worlds()
	if len(worlds) != WorldCount || worlds[0] != FirstWorldID || worlds[len(worlds)-1] != LastWorldID {
		t.Fatalf("worlds = %v, want %d..%d", worlds, FirstWorldID, LastWorldID)
	}
	counts := map[string]int{}
	for _, world := range worlds {
		rows := defs.World(world)
		if want := attendantCensus[world]; len(rows) != want[0]+want[1] {
			t.Fatalf("world %d rows = %d, want %d", world, len(rows), want[0]+want[1])
		}
		for _, row := range rows {
			counts[row.Codename]++
		}
	}
	if counts["NPC_FWORLD_RECALL_PARTY"] != AttendantRecallPartyCount ||
		counts["NPC_INS_EXIT_TELEPORT"] != AttendantInstanceExitCount {
		t.Fatalf("kind counts = %v, want %d recall and %d exit", counts, AttendantRecallPartyCount, AttendantInstanceExitCount)
	}
	if len(defs.World(99)) != 0 {
		t.Fatal("a world outside the band carries attendants")
	}
}

/*
================
TestLoadAttendantsRefusesWhatCannotStand
================
*/
func TestLoadAttendantsRefusesWhatCannotStand(t *testing.T) {
	if _, err := LoadAttendants(filepath.Join(t.TempDir(), "absent.json")); err == nil {
		t.Fatal("a missing file loaded")
	}
	for name, mutate := range map[string]func(*stagedAttendants){
		"unknown world": func(file *stagedAttendants) {
			file.Worlds["85"] = file.Worlds["63"]
		},
		"missing world": func(file *stagedAttendants) {
			delete(file.Worlds, "64")
		},
		"missing placement": func(file *stagedAttendants) {
			file.Worlds["84"] = file.Worlds["84"][:len(file.Worlds["84"])-1]
		},
		"wrong kind count": func(file *stagedAttendants) {
			file.Worlds["63"][0].CodeName = "NPC_INS_EXIT_TELEPORT"
		},
		"malformed world": func(file *stagedAttendants) {
			file.Worlds["63junk"] = file.Worlds["63"]
		},
		"padded world": func(file *stagedAttendants) {
			file.Worlds["063"] = file.Worlds["63"]
		},
		"unsupported attendant": func(file *stagedAttendants) {
			file.Worlds["63"][0].CodeName = "NPC_SOMETHING_ELSE"
		},
		"no region": func(file *stagedAttendants) {
			file.Worlds["63"][0].Region = 0
		},
		"stands twice": func(file *stagedAttendants) {
			file.Worlds["64"][0].Nest = file.Worlds["63"][0].Nest
		},
		"bad format": func(file *stagedAttendants) {
			file.Format = "something-else"
		},
	} {
		file := fullAttendantFile()
		mutate(&file)
		if _, err := LoadAttendants(attendantFile(t, file)); err == nil {
			t.Fatalf("%s: loaded; want a refusal", name)
		}
	}
}
