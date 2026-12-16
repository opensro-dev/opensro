/*
===========================================================================

wiring_enraged_caps_test.go - every shipped hunt scales at the shipped cap

The Enraged references are kept per level cap (scaling.references). The
cap-100 release raised SRO_LEVEL_CAP while every file named only the
cap-90 reference, so the boot built no Enraged unique, the engine
refused the whole file and no Server Mission ran. A shipped file whose
hunt has no reference for the shipped cap, or for the native cap, now
fails here before a release can carry it.

===========================================================================
*/

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"opensro.online/server/internal/config"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/servermission/enragedhunt"
)

// nativeLevelCap is the cap a shard runs without SRO_LEVEL_CAP.
const nativeLevelCap = 90

/*
================
shippedLevelCap

The cap config/shard-settings.json gives the deployed shards.
================
*/
func shippedLevelCap(t *testing.T, root string) uint8 {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, "config", "shard-settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	var settings map[string]string
	if err := json.Unmarshal(data, &settings); err != nil {
		t.Fatal(err)
	}
	cap, err := strconv.ParseUint(settings[enterworld.EnvLevelCap], 10, 8)
	if err != nil {
		t.Fatalf("shard-settings.json %s = %q: %v", enterworld.EnvLevelCap, settings[enterworld.EnvLevelCap], err)
	}
	return uint8(cap)
}

/*
================
TestShippedHuntsScaleAtTheShippedCap
================
*/
func TestShippedHuntsScaleAtTheShippedCap(t *testing.T) {
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatal(err)
	}
	caps := []uint8{nativeLevelCap, shippedLevelCap(t, root)}
	files, err := filepath.Glob(filepath.Join(root, "config", "servermissions", "*.json"))
	if err != nil || len(files) == 0 {
		t.Fatalf("no shipped servermissions file (%v)", err)
	}
	for _, file := range files {
		data, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		scaling, err := enragedhunt.BootScaling(data)
		if err != nil {
			t.Fatalf("%s: %v", filepath.Base(file), err)
		}
		if scaling == nil {
			continue
		}
		for _, cap := range caps {
			if scaling.References[cap] == "" {
				t.Errorf("%s: no Enraged reference for level cap %d", filepath.Base(file), cap)
			}
		}
	}
}
