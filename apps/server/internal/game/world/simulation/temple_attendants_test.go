/*
===========================================================================

temple_attendants_test.go - the Forgotten World attendants load from the
import's own rows

The character rows are written in the producer's layout (the NPC class
the import gives the two references, level 0, no hit points) and the
placement file the evidence projection writes, never as hand-built
references: a fixture that hands the loader its references cannot catch a
class gate that drops them.

===========================================================================
*/
package simulation

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/temple"
)

// attendantTestColumns covers every characterdata column the loader reads.
const attendantTestColumns = 100

// placementKey is the projection's standing point: one world and one
// placement X. The fixture gives each placement a distinct X, so the key
// names the nest without the loader carrying an NPC's nest id.
type placementKey struct {
	world instance.DefinitionID
	x     float64
}

/*
================
simulationAttendantCensus

The shard's placements per world: party-recall pillars, then instance
exits (forgotten-world-attendants.md claim 1).
================
*/
var simulationAttendantCensus = map[int][2]int{
	63: {4, 2}, 64: {4, 2}, 65: {4, 2}, 66: {4, 2}, 67: {4, 2}, 68: {4, 2},
	69: {5, 2}, 70: {5, 2}, 71: {5, 2}, 72: {5, 2}, 73: {5, 2}, 74: {5, 2}, 75: {5, 2}, 76: {5, 2},
	77: {4, 2}, 78: {4, 2},
	79: {3, 1}, 80: {3, 1},
	81: {4, 2}, 82: {4, 2},
	83: {3, 1}, 84: {3, 1},
}

/*
================
attendantCharacterRow

One characterdata row as the import writes an attendant: TID 1/2/2, a
still stance at scale 100, level 0 and no hit points.
================
*/
func attendantCharacterRow(refID int, codename string) string {
	cols := make([]string, attendantTestColumns)
	for index := range cols {
		cols[index] = "0"
	}
	cols[npcColService] = "1"
	cols[npcColRefObjID] = strconv.Itoa(refID)
	cols[npcColCodename] = codename
	cols[npcColNameStrID] = "SN_" + codename
	cols[npcColCharBit] = "1"
	cols[npcColTid1] = "1"
	cols[npcColTid2] = "2"
	cols[npcColTid3] = "2"
	cols[npcColScale] = "100"
	cols[npcColModel] = "npc\\attendant.bsr"
	return strings.Join(cols, "\t")
}

/*
================
attendantTextdata

A textdata folder holding the two attendant references, their names and
the placement file the projection writes.
================
*/
func attendantTextdata(t *testing.T, file map[string]any) string {
	t.Helper()
	dir := t.TempDir()
	characters := strings.Join([]string{
		attendantCharacterRow(36033, "NPC_FWORLD_RECALL_PARTY"),
		attendantCharacterRow(36032, "NPC_INS_EXIT_TELEPORT"),
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(dir, "characterdata_370000.txt"), []byte(characters), 0o644); err != nil {
		t.Fatal(err)
	}
	names := "1\tSN_NPC_FWORLD_RECALL_PARTY\tx\tx\tx\tx\tx\tx\tPillar of Party Member Recall\n"
	if err := os.WriteFile(filepath.Join(dir, "textdataname.txt"), []byte(names), 0o644); err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, templeAttendantsFile), data, 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

/*
================
attendantProjection

The shard's census: every recall and exit placement in its world.
================
*/
func attendantProjection() map[string]any {
	worlds := make(map[string]any, temple.WorldCount)
	for world := temple.FirstWorldID; world <= temple.LastWorldID; world++ {
		counts := simulationAttendantCensus[world]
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
TestTempleAttendantsStandInTheirWorld

Both attendants load as world NPCs of their own definition, at the
projection's positions and heading, with the name table's text. Their
services are the two later options, which the v1.150 talk word cannot
carry, so the select answer has no service row.
================
*/
func TestTempleAttendantsStandInTheirWorld(t *testing.T) {
	npcs, err := LoadTempleAttendants(attendantTextdata(t, attendantProjection()), true)
	if err != nil {
		t.Fatal(err)
	}
	if len(npcs) != temple.AttendantCount {
		t.Fatalf("npcs: got %d, want %d", len(npcs), temple.AttendantCount)
	}
	recall := npcs[0]
	if recall.World != instance.DefinitionID(63) || recall.Npc.Codename != "NPC_FWORLD_RECALL_PARTY" ||
		recall.Npc.ObjectID != attendantGIDBase || recall.Npc.Name != "Pillar of Party Member Recall" ||
		recall.Npc.Spawn != (Spawn{RegionID: 32484, X: 0, Y: 20, Z: 200, Angle: 63}) {
		t.Fatalf("recall attendant loaded wrong: %+v", recall)
	}
	var exit *WorldNpc
	for index := range npcs {
		if npcs[index].Npc.Codename == "NPC_INS_EXIT_TELEPORT" {
			exit = &npcs[index]
			break
		}
	}
	if exit == nil {
		t.Fatal("the exit teleporter did not load")
	}
	if exit.World != instance.DefinitionID(63) || exit.Npc.ObjectID != attendantGIDBase+4 ||
		exit.Npc.Spawn != (Spawn{RegionID: 32484, X: 40, Y: 20, Z: 200, Angle: 63}) {
		t.Fatalf("exit attendant loaded wrong: %+v", exit)
	}
	for _, npc := range npcs {
		if !npc.Npc.Services.Has(NpcServiceRecallParty) && !npc.Npc.Services.Has(NpcServiceInstanceExit) {
			t.Fatalf("%s has neither attendant service: %+v", npc.Npc.Codename, npc.Npc.Services)
		}
		if npc.Npc.TalkFlags != 0 {
			t.Fatalf("%s talk flags = %#x, want none", npc.Npc.Codename, npc.Npc.TalkFlags)
		}
		if npc.Npc.Services.Has(NpcServiceTalk) {
			t.Fatalf("%s carries the talk row, want no service rows", npc.Npc.Codename)
		}
	}
}

/*
================
TestTempleAttendantGIDsFollowTheCensusOrder

The identity is the placement's index in (world, nest) order, not the
file's order: a projection whose every world lists its rows backwards
gives the same nest -> GID mapping.
================
*/
func TestTempleAttendantGIDsFollowTheCensusOrder(t *testing.T) {
	original := attendantProjection()
	reversed := make(map[string]any, len(original["worlds"].(map[string]any)))
	for key, value := range original["worlds"].(map[string]any) {
		rows := value.([]any)
		flipped := make([]any, len(rows))
		for index := range rows {
			flipped[len(rows)-1-index] = rows[index]
		}
		reversed[key] = flipped
	}
	reordered := map[string]any{
		"format": original["format"], "sourceSHA256": original["sourceSHA256"], "worlds": reversed,
	}

	want := map[placementKey]uint32{}
	next := uint32(0)
	for world := temple.FirstWorldID; world <= temple.LastWorldID; world++ {
		counts := simulationAttendantCensus[world]
		for index := 0; index < counts[0]+counts[1]; index++ {
			want[placementKey{instance.DefinitionID(world), float64(index * 10)}] = attendantGIDBase + next
			next++
		}
	}
	for name, file := range map[string]map[string]any{"original": original, "reordered": reordered} {
		npcs, err := LoadTempleAttendants(attendantTextdata(t, file), true)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		got := make(map[placementKey]uint32, len(npcs))
		for _, npc := range npcs {
			got[placementKey{npc.World, npc.Npc.Spawn.X}] = npc.Npc.ObjectID
		}
		if len(got) != len(want) {
			t.Fatalf("%s: %d identities, want %d", name, len(got), len(want))
		}
		for placement, gid := range want {
			if got[placement] != gid {
				t.Fatalf("%s: world %d x %.0f has gid %d, want %d",
					name, placement.world, placement.x, got[placement], gid)
			}
		}
	}
}

/*
================
TestTempleAttendantsFollowTheSwitch

Off reads nothing even when the file stands. On refuses a missing file,
an unknown world, a missing placement, a missing reference and a
character row outside the NPC class.
================
*/
func TestTempleAttendantsFollowTheSwitch(t *testing.T) {
	dir := attendantTextdata(t, attendantProjection())
	if npcs, err := LoadTempleAttendants(dir, false); err != nil || npcs != nil {
		t.Fatalf("off: got %v, %v; want nothing", npcs, err)
	}
	if _, err := LoadTempleAttendants(t.TempDir(), true); err == nil {
		t.Fatal("on without the placement file loaded; want a refusal")
	}
	for name, mutate := range map[string]func(map[string]any){
		"unknown world": func(file map[string]any) {
			file["worlds"].(map[string]any)["85"] = []any{}
		},
		"unsupported attendant": func(file map[string]any) {
			rows := file["worlds"].(map[string]any)["63"].([]any)
			rows[0].(map[string]any)["codeName"] = "NPC_SOMETHING_ELSE"
		},
		"missing placement": func(file map[string]any) {
			rows := file["worlds"].(map[string]any)["84"].([]any)
			file["worlds"].(map[string]any)["84"] = rows[:len(rows)-1]
		},
	} {
		file := attendantProjection()
		mutate(file)
		if _, err := LoadTempleAttendants(attendantTextdata(t, file), true); err == nil {
			t.Fatalf("%s: loaded; want a refusal", name)
		}
	}
	// A valid placement whose reference the character tables lack.
	file := attendantProjection()
	file["worlds"].(map[string]any)["63"].([]any)[0].(map[string]any)["codeName"] = "NPC_INS_EXIT_TELEPORT"
	dir = attendantTextdata(t, file)
	rows := strings.Join([]string{attendantCharacterRow(36033, "NPC_FWORLD_RECALL_PARTY")}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(dir, "characterdata_370000.txt"), []byte(rows), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadTempleAttendants(dir, true); err == nil {
		t.Fatal("a placement without its reference loaded; want a refusal")
	}
	// The class gate: a monster-class row is not an attendant reference.
	dir = attendantTextdata(t, attendantProjection())
	monster := attendantCharacterRow(36033, "NPC_FWORLD_RECALL_PARTY")
	monster = strings.Replace(monster, "1\t2\t2\t", "1\t2\t1\t", 1)
	if err := os.WriteFile(filepath.Join(dir, "characterdata_370000.txt"), []byte(monster+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadTempleAttendants(dir, true); err == nil {
		t.Fatal("a monster-class reference loaded; want a refusal")
	}
}

/*
================
TestTempleAttendantKinds

The bake roster's view of the attendants: one def per kind, sorted by
identity, reference-only (no placement identity, no spawn), because the
kinds stand at many positions and a def names the kind, not a stand.
================
*/
func TestTempleAttendantKinds(t *testing.T) {
	npcs, err := LoadTempleAttendants(attendantTextdata(t, attendantProjection()), true)
	if err != nil {
		t.Fatal(err)
	}
	defs := TempleAttendantKinds(npcs)
	want := []struct {
		refObjID uint32
		codename string
	}{
		{36032, "NPC_INS_EXIT_TELEPORT"},
		{36033, "NPC_FWORLD_RECALL_PARTY"},
	}
	if len(defs) != len(want) {
		t.Fatalf("defs: got %d, want %d", len(defs), len(want))
	}
	for index, expect := range want {
		def := defs[index]
		if def.RefObjID != expect.refObjID || def.Codename != expect.codename {
			t.Fatalf("def %d = %d %s, want %d %s",
				index, def.RefObjID, def.Codename, expect.refObjID, expect.codename)
		}
		if def.ObjectID != 0 || def.Spawn != (Spawn{}) {
			t.Fatalf("%s is not reference-only: %+v", def.Codename, def)
		}
	}
	if empty := TempleAttendantKinds(nil); len(empty) != 0 {
		t.Fatalf("no attendants made %d defs, want none", len(empty))
	}
}
