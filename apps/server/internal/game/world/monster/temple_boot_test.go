/*
===========================================================================

temple_boot_test.go - the temple switch's boot and refusal legs

Port-only, not native. AppendTemple is the boot composition's one
temple call: off must be the native state (the population file is
never read), and on must refuse before startup - first when the
cap-110 expansion it requires is off, before any temple data is
read, then when the installed population is absent or malformed.
Which rows the population admits is temple_test.go's data level;
this file pins the switch contract the boot sees.

===========================================================================
*/
package monster

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/temple"
)

/*
================
TestTempleOffNeverReads

Off returns the template untouched: an empty folder would fail any
read, and a malformed marker on disk is never opened either,
whatever the expansion setting - off short-circuits both.
================
*/
func TestTempleOffNeverReads(t *testing.T) {
	template := tombTemplate("MOB_GOD_SOLDIER", 70, 0)
	t.Setenv(EnvCap110Monsters, "off")
	got, err := AppendTemple(template, t.TempDir(), false)
	if err != nil || len(got.Nests) != len(template.Nests) {
		t.Fatalf("off touched the population: %v (%d nests)", err, len(got.Nests))
	}
	t.Setenv(EnvCap110Monsters, "on")
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, templePopulationFile), []byte("not a population"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err = AppendTemple(template, dir, false)
	if err != nil || len(got.Nests) != len(template.Nests) {
		t.Fatalf("off read the temple file: %v (%d nests)", err, len(got.Nests))
	}
}

/*
================
TestTempleRequiresCap110BeforeAnyRead

On without the expansion refuses with the requires error even when
a valid population is installed (any other outcome proves the file
was read first), and a malformed marker meets the same refusal
rather than a parse error: the requirement is checked before the
read, so the refusal names the two settings in every posture.
================
*/
func TestTempleRequiresCap110BeforeAnyRead(t *testing.T) {
	template := tombTemplate("MOB_GOD_SOLDIER", 70, 0)
	t.Setenv(EnvCap110Monsters, "off")
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, templePopulationFile), templeSource(t, "MOB_GOD_SOLDIER", 70, 0), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := AppendTemple(template, dir, true); !templeRefusalNamesThePair(err) {
		t.Fatalf("valid marker without the expansion: %v", err)
	}
	dir = t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, templePopulationFile), []byte("not a population"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := AppendTemple(template, dir, true); !templeRefusalNamesThePair(err) {
		t.Fatalf("malformed marker without the expansion: %v", err)
	}
}

/*
================
templeRefusalNamesThePair

The boot refusal an operator reads: it must name both settings, so
a mistyped shard is corrected from the message alone.
================
*/
func templeRefusalNamesThePair(err error) bool {
	return err != nil && strings.Contains(err.Error(), "requires") &&
		strings.Contains(err.Error(), EnvCap110Temple) && strings.Contains(err.Error(), EnvCap110Monsters)
}

/*
================
TestTempleOnLoadsInstalledPopulation

On with the expansion: absent or malformed population data refuses
the start, and the installed population joins its band world.
================
*/
func TestTempleOnLoadsInstalledPopulation(t *testing.T) {
	template := tombTemplate("MOB_GOD_SOLDIER", 70, 0)
	t.Setenv(EnvCap110Monsters, "on")
	if _, err := AppendTemple(template, t.TempDir(), true); err == nil {
		t.Fatal("on admitted missing input")
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, templePopulationFile), []byte("not a population"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := AppendTemple(template, dir, true); err == nil {
		t.Fatal("on admitted malformed input")
	}
	dir = t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, templePopulationFile), templeSource(t, "MOB_GOD_SOLDIER", 70, 0), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := AppendTemple(template, dir, true)
	if err != nil || len(got.Nests) != 2 {
		t.Fatalf("installed population refused: %v", err)
	}
	if got.Nests[1].WorldCode != "INS_GOD_FLAME_71_80_LEVEL_2" {
		t.Fatalf("installed nest joined %q, want INS_GOD_FLAME_71_80_LEVEL_2", got.Nests[1].WorldCode)
	}
}

/*
================
templeEntryEnvyTemplate

The entry template both Envy boot tests stage: the seven pillar references
and one ENVY_DROP kind whose original reference is MOB_GOD_GHOST_ENVY_A1,
plus one tactics row per pillar codename.
================
*/
func templeEntryEnvyTemplate() (Template, map[string]TacticsControls) {
	template := tombTemplate("MOB_GOD_SOLDIER", 70, 0)
	codenames := temple.PillarCodenames()
	controls := make(map[string]TacticsControls, len(codenames)+1)
	for index, code := range codenames {
		id := uint32(index + 1)
		template.Refs[id] = MonsterRef{RefObjID: id, Codename: code, Level: 70, MaxHP: 100}
		controls[code] = TacticsControls{ID: uint32(43000 + index), ObjectID: id, SightRange: 100}
	}
	template.Refs[templeEntryEnvyID] = MonsterRef{RefObjID: templeEntryEnvyID,
		Codename: "MOB_GOD_PILLAR_ENVY_DROP_35_50", OriginalCodename: "MOB_GOD_GHOST_ENVY_A1", Level: 70, MaxHP: 100}
	return template, controls
}

// The staged ENVY_DROP reference both Envy boot tests name, and the object
// and tactics row its original reference's default tactics resolve to.
const (
	templeEntryEnvyID        = 100
	templeEntryEnvyTacticsID = 43420
	templeEntryEnvyObjectID  = 36305
)

/*
================
TestTempleEntryRefusesEnvyWithoutTactics

forgotten-world-envy-aggression-v1188.md claim 2: a staged Envy kind with
neither its own tactics row nor its original reference's would spawn
passive, so the entry refuses boot by name before the triggers load.
================
*/
func TestTempleEntryRefusesEnvyWithoutTactics(t *testing.T) {
	template, controls := templeEntryEnvyTemplate()
	data, err := json.Marshal(controls)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, templePopulationFile), templeSource(t, "MOB_GOD_SOLDIER", 70, 0), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "temple-entry-tactics.txt"), data, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(EnvCap110Monsters, "on")
	t.Setenv(EnvForgottenWorldEntry, "on")
	_, err = AppendTemple(template, dir, true)
	if err == nil || !strings.Contains(err.Error(), "missing tactics for MOB_GOD_PILLAR_ENVY_DROP_35_50") {
		t.Fatalf("an Envy kind without tactics booted: %v", err)
	}
}

/*
================
TestTempleEntryAttachesEnvyTactics

The other half of claim 2: with every kind's tactics staged, boot attaches
the Envy's original reference row to the staged child, and a later
population append keeps it.
================
*/
func TestTempleEntryAttachesEnvyTactics(t *testing.T) {
	template, controls := templeEntryEnvyTemplate()
	controls["MOB_GOD_GHOST_ENVY_A1"] = TacticsControls{ID: templeEntryEnvyTacticsID,
		ObjectID: templeEntryEnvyObjectID, SightRange: 400, AggressType: 0}
	tactics, err := json.Marshal(controls)
	if err != nil {
		t.Fatal(err)
	}
	worlds := make(map[string]any, temple.LastWorldID-temple.FirstWorldID+1)
	for world := temple.FirstWorldID; world <= temple.LastWorldID; world++ {
		worlds[strconv.Itoa(world)] = []any{map[string]any{
			"id": 370 + world - temple.FirstWorldID, "codeName": "TRI_NOTICE", "repeat": true,
			"event": "WORLD_ENTRANCE",
			"actions": []any{map[string]any{
				"kind": "MESSAGE_SYSTEM_WINDOW", "delayMs": 0,
				"text": "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR", "target": "EVENT_USER",
			}},
		}}
	}
	triggers, err := json.Marshal(map[string]any{
		"format": "opensro-temple-trigger-source-v1", "sourceSHA256": "test",
		"worlds":  worlds,
		"notices": []any{"UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR"},
	})
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	for name, data := range map[string][]byte{
		templePopulationFile:       templeSource(t, "MOB_GOD_SOLDIER", 70, 0),
		"temple-entry-tactics.txt": tactics,
		"temple-triggers.json":     triggers,
	} {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv(EnvCap110Monsters, "on")
	t.Setenv(EnvForgottenWorldEntry, "on")
	got, err := AppendTemple(template, dir, true)
	if err != nil {
		t.Fatalf("staged entry refused: %v", err)
	}
	if row := got.TempleSummonControls[templeEntryEnvyID]; row.ID != templeEntryEnvyTacticsID {
		t.Fatalf("Envy tactics = %+v, want row %d", row, templeEntryEnvyTacticsID)
	}
	rebuilt := got.WithAdditionalNests([]NestRow{{MaxCount: 1}})
	if row := rebuilt.TempleSummonControls[templeEntryEnvyID]; row.ID != templeEntryEnvyTacticsID || row.SightRange != 400 {
		t.Fatalf("a rebuild dropped the Envy tactics: %+v", row)
	}
}

/*
================
TestTempleFlagWords
================
*/
func TestTempleFlagWords(t *testing.T) {
	for word, want := range map[string]bool{"": false, "off": false, "0": false, "on": true, "1": true, "TRUE": true} {
		t.Setenv(EnvCap110Temple, word)
		if got := TempleEnabled(); got != want {
			t.Fatalf("%q = %t, want %t", word, got, want)
		}
	}
}
