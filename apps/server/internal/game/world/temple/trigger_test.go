/*
===========================================================================

trigger_test.go - the staged trigger loader and its pure evaluation

===========================================================================
*/
package temple

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

/*
================
triggerFixture

A staged projection shaped like the committed file: 22 worlds, a hive
kill trigger and a codename trigger in world 63, an entrance notice in
every world, and one zone.
================
*/
func triggerFixture() map[string]any {
	worlds := map[string]any{}
	for world := FirstWorldID; world <= LastWorldID; world++ {
		triggers := []any{map[string]any{
			"id": 370 + world - FirstWorldID, "codeName": "TRI_NOTICE", "repeat": true,
			"event": "WORLD_ENTRANCE",
			"actions": []any{map[string]any{
				"kind": "MESSAGE_SYSTEM_WINDOW", "delayMs": 0,
				"text": "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR", "target": "EVENT_USER",
			}},
		}}
		if world == FirstWorldID {
			triggers = append(triggers,
				map[string]any{
					"id": 17, "codeName": "TRI_HIVE", "repeat": false, "event": "MONSTER_KILL",
					"condition": map[string]any{"kind": "HIVE_KILL", "hive": 679},
					"actions": []any{
						map[string]any{"kind": "ACTIVE_NEST", "delayMs": 0, "nest": 30115},
						map[string]any{"kind": "SWITCH_EVENTZONE", "delayMs": 0, "zone": "POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1", "open": true},
					},
				},
				map[string]any{
					"id": 20, "codeName": "TRI_BOSS", "repeat": false, "event": "MONSTER_KILL",
					"condition": map[string]any{"kind": "MONSTER_KILL", "codeName": "MOB_GOD_GHOST_UNDINE_BOSS"},
					"actions": []any{map[string]any{
						"kind": "LOAD_MONSTER", "delayMs": 0, "codeName": "MOB_GOD_GHOST_CURSE_A1",
						"count": 1, "unused": 6, "probability": 1, "target": "RANDOM",
					}},
				})
		}
		worlds[fmt.Sprintf("%d", world)] = triggers
	}
	return map[string]any{
		"format": "opensro-temple-trigger-source-v1", "sourceSHA256": "test",
		"worlds": worlds,
		"hives":  map[string]any{"679": map[string]any{"nests": []any{30121}, "total": 1}},
		"zones": map[string]any{"POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1": map[string]any{
			"id": 236, "structure": "STRUCTURE_GOD_BIG_GATE_TOGUI_1", "param1": 4, "param2": 2,
		}},
		"activeNests": []any{30115},
		"notices":     []any{"UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR"},
	}
}

/*
================
loadFixture
================
*/
func loadFixture(t *testing.T, document map[string]any) *Definitions {
	t.Helper()
	data, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "temple-triggers.json")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	defs, err := LoadDefinitions(path)
	if err != nil {
		t.Fatal(err)
	}
	return defs
}

/*
================
TestTriggerLoadAndKillEvaluation
================
*/
func TestTriggerLoadAndKillEvaluation(t *testing.T) {
	defs := loadFixture(t, triggerFixture())
	counts := map[uint32]int{}
	fired := defs.FireKill(FirstWorldID, KillEvent{Codename: "MOB_GOD_TOGUI_NORMAL", NestID: 30121}, counts)
	if len(fired) != 1 || fired[0].ID != 17 {
		t.Fatalf("hive kill fired %+v", fired)
	}
	if counts[679] != 1 {
		t.Fatalf("hive count = %d", counts[679])
	}
	if fired = defs.FireKill(FirstWorldID, KillEvent{Codename: "MOB_OTHER", NestID: 30121}, counts); len(fired) != 1 {
		t.Fatalf("second hive kill fired %+v", fired)
	}
	if fired = defs.FireKill(FirstWorldID, KillEvent{Codename: "MOB_GOD_GHOST_UNDINE_BOSS"}, counts); len(fired) != 1 || fired[0].ID != 20 {
		t.Fatalf("boss kill fired %+v", fired)
	}
	if fired = defs.FireKill(FirstWorldID, KillEvent{Codename: "MOB_GOD_GHOST_UNDINE_OTHER"}, counts); len(fired) != 0 {
		t.Fatalf("other kill fired %+v", fired)
	}
	if fired = defs.FireEntrance(FirstWorldID); len(fired) != 1 || !fired[0].Repeat {
		t.Fatalf("entrance fired %+v", fired)
	}
	if fired = defs.FireEntrance(FirstWorldID + 1); len(fired) != 1 {
		t.Fatalf("second world entrance fired %+v", fired)
	}
}

/*
================
TestTriggerRefusesUnknownKinds

A share that grew a rule this port does not know must stop boot by name,
not drop the action.
================
*/
func TestTriggerRefusesUnknownKinds(t *testing.T) {
	for _, mutate := range []func(map[string]any){
		func(document map[string]any) {
			trigger := document["worlds"].(map[string]any)["63"].([]any)[1].(map[string]any)
			trigger["event"] = "WORLD_CREATE"
		},
		func(document map[string]any) {
			trigger := document["worlds"].(map[string]any)["63"].([]any)[1].(map[string]any)
			trigger["actions"] = []any{map[string]any{"kind": "CREATE_OBJECT"}}
		},
		func(document map[string]any) {
			document["activeNests"] = []any{}
		},
	} {
		document := triggerFixture()
		mutate(document)
		data, _ := json.Marshal(document)
		path := filepath.Join(t.TempDir(), "temple-triggers.json")
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := LoadDefinitions(path); err == nil {
			t.Fatal("unknown trigger data was accepted")
		}
	}
}
