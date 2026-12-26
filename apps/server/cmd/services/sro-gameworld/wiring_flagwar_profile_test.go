/*
===========================================================================
wiring_flagwar_profile_test.go - Capture the Flag on the OpenSRO shard
===========================================================================
*/
package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/action"
)

/*
================
TestFlagWarReleaseProfile

Exercise the GameWorld parser with the shipped values, independent of
the test runner's environment. The native defaults are tested separately.
================
*/
func TestFlagWarReleaseProfile(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "config", "shard-settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	var profile map[string]string
	if err := json.Unmarshal(data, &profile); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{
		action.EnvFlagWarStartUTC, action.EnvFlagWarMinPlayers, action.EnvFlagWarAI,
		action.EnvFlagWarPractice, action.EnvFlagWarKillTrophies, action.EnvFlagWarTrophyExchange,
		action.EnvFlagWarResultCards, action.EnvGachaEarnSources,
	} {
		t.Setenv(key, profile[key])
	}
	settings, err := action.FlagWarSettingsFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if !settings.Hourly || settings.MinPlayers != 1 || !settings.AI || settings.Practice {
		t.Fatalf("expected hourly team matches from one human signup: %+v", settings)
	}
	if !settings.KillTrophies || !settings.TrophyExchange || !settings.ResultCards || !action.GachaEarnSourcesFromEnv() {
		t.Fatalf("incomplete CTF rewards: %+v", settings)
	}
}
