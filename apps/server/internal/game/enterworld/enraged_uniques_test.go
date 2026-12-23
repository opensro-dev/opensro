/*
===========================================================================

enraged_uniques_test.go - the boot's Enraged references, on and off

Off (the native default) the template is untouched whatever the file
says; on, a file naming a hunt adds one STR and one INT variant per
announced unique; a missing or broken file adds nothing and does not
stop the boot.

===========================================================================
*/
package enterworld

import (
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// enragedBootUnique and enragedBootReference are the two announced
	// uniques of the test template; enragedBootOrdinary a field monster.
	enragedBootUnique    = 1954
	enragedBootReference = 3875
	enragedBootOrdinary  = 1933
	// enragedBootCap is the level cap the variants stand at.
	enragedBootCap = 90
	// enragedBootFile is a one-hunt operator file.
	enragedBootFile = `{"cooldownMinutes": 240, "missions": [], "events": [{"id": "hunt", "kind": "enraged-unique-hunt",
		"name": "Enraged Unique Hunt", "params": {"scaling": {"references": {"90": "MOB_RM_TAHOMET"},
		"hp": 3, "physicalAttack": 1.5, "magicalAttack": 1.5, "defense": 1, "modelScale": 1.2, "modelScales": {"MOB_CH_TIGERWOMAN": 2.5}}}}]}`
)

/*
================
enragedBootTemplate
================
*/
func enragedBootTemplate() monster.Template {
	unique := monster.MonsterRef{RefObjID: enragedBootUnique, Codename: "MOB_CH_TIGERWOMAN", Name: "Tiger Girl",
		TidWord: 0xc6, MonsterType: 3, Level: 20, MaxHP: 20000, CombatPinned: true}
	reference := monster.MonsterRef{RefObjID: enragedBootReference, Codename: "MOB_RM_TAHOMET", Name: "Demon Shaitan",
		TidWord: 0xc6, MonsterType: 3, Level: 90, MaxHP: 1_000_000, CombatPinned: true}
	ordinary := monster.MonsterRef{RefObjID: enragedBootOrdinary, Codename: "MOB_CH_MANGNYANG", TidWord: 0xc6, Level: 1, MaxHP: 54}
	return monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		enragedBootUnique: unique, enragedBootReference: reference, enragedBootOrdinary: ordinary,
	}, nil)
}

/*
================
enragedBootFileAt
================
*/
func enragedBootFileAt(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "servermissions.json")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

/*
================
TestEnragedUniquesFollowTheSwitch
================
*/
func TestEnragedUniquesFollowTheSwitch(t *testing.T) {
	template := enragedBootTemplate()
	t.Setenv(servermission.EnvFile, enragedBootFileAt(t, enragedBootFile))
	t.Setenv(servermission.EnvEnabled, "0")
	off, err := appendEnragedUniques(template, nil, enragedBootCap)
	if err != nil || len(off.Refs) != len(template.Refs) || off.EnragedScaling != nil {
		t.Fatalf("switch off: %d refs (native %d), scaling %v, %v", len(off.Refs), len(template.Refs), off.EnragedScaling, err)
	}
	t.Setenv(servermission.EnvEnabled, "1")
	on, err := appendEnragedUniques(template, nil, enragedBootCap)
	if err != nil || len(on.Refs) != len(template.Refs)+4 || on.EnragedScaling == nil {
		t.Fatalf("switch on: %d refs (native %d), %v", len(on.Refs), len(template.Refs), err)
	}
	if native := on.Refs[enragedBootUnique]; native != template.Refs[enragedBootUnique] {
		t.Fatal("the native unique changed with the switch on")
	}
	for _, body := range []string{"{", `{"events": [{"id": "hunt", "kind": "enraged-unique-hunt", "params": {"scaling": {"hp": 3}}}]}`} {
		t.Setenv(servermission.EnvFile, enragedBootFileAt(t, body))
		broken, err := appendEnragedUniques(template, nil, enragedBootCap)
		if err != nil || len(broken.Refs) != len(template.Refs) {
			t.Fatalf("file %q: %d refs, %v", body, len(broken.Refs), err)
		}
	}
	t.Setenv(servermission.EnvFile, filepath.Join(t.TempDir(), "absent.json"))
	if absent, err := appendEnragedUniques(template, nil, enragedBootCap); err != nil || len(absent.Refs) != len(template.Refs) {
		t.Fatalf("no file: %d refs, %v", len(absent.Refs), err)
	}
}

/*
================
TestEnragedRowNamesItsBaseModel

The published row of a variant wears its base's model at the base's own
model scale, else the common one; a native row names no other model.
================
*/
func TestEnragedRowNamesItsBaseModel(t *testing.T) {
	t.Setenv(servermission.EnvFile, enragedBootFileAt(t, enragedBootFile))
	t.Setenv(servermission.EnvEnabled, "1")
	built, err := appendEnragedUniques(enragedBootTemplate(), nil, enragedBootCap)
	if err != nil {
		t.Fatal(err)
	}
	registry := simulation.NewMonsterState(built)
	variants := 0
	for _, ref := range built.Refs {
		row := monsterRefObjRow(ref, registry)
		if ref.EnragedOf == 0 {
			if row.ModelRefObjID != 0 || row.ModelScale != 0 {
				t.Fatalf("native %s names model %d at %v", ref.Codename, row.ModelRefObjID, row.ModelScale)
			}
			continue
		}
		variants++
		want := float32(1.2)
		if ref.EnragedOf == enragedBootUnique {
			want = 2.5
		}
		if row.ModelRefObjID != ref.EnragedOf || row.ModelScale != want {
			t.Fatalf("%s wears model %d at %v", ref.Codename, row.ModelRefObjID, row.ModelScale)
		}
	}
	if variants != 4 {
		t.Fatalf("%d variant rows, want 4", variants)
	}
}
