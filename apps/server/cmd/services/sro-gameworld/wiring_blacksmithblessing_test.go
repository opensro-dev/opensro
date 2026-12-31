/*
===========================================================================

wiring_blacksmithblessing_test.go - Blacksmith's Blessing's operator files

The development file names the owner's nominal Blessing; the in-game
test file a short one behind a one-target test mission, with a second,
stronger definition (disabled) for the overlap checks.

===========================================================================
*/
package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"opensro.online/server/internal/config"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/blacksmithblessing"
)

const (
	// serverMissionBlessingLocalTestFile is the Blessing's in-game test
	// file. A shard runs it only when SRO_SERVER_MISSIONS_FILE names it.
	serverMissionBlessingLocalTestFile = "config/servermissions/servermissions.blessing-local-test.json"
)

/*
================
blessingParams
================
*/
type blessingParams struct {
	DurationMinutes           int   `json:"durationMinutes"`
	BonusPercentagePoints     int   `json:"bonusPercentagePoints"`
	ExpirationReminderMinutes []int `json:"expirationReminderMinutes"`
	ExpBonusPercent           int   `json:"expBonusPercent"`
}

/*
================
blessingParamsOf
================
*/
func blessingParamsOf(t *testing.T, event servermission.EventDef) blessingParams {
	t.Helper()
	var params blessingParams
	if err := json.Unmarshal(event.Params, &params); err != nil {
		t.Fatal(err)
	}
	return params
}

/*
================
checkDevelopmentBlessing

The owner's nominal Blessing: 120 minutes, +5 points, +50% kill EXP
and SP (owner 2026-12-21), reminders at 10 and 1 minute.
================
*/
func checkDevelopmentBlessing(t *testing.T, events []servermission.EventDef) {
	t.Helper()
	for _, event := range events {
		if event.Kind != blacksmithblessing.Kind {
			continue
		}
		params := blessingParamsOf(t, event)
		if event.Name != "Blacksmith's Blessing" || params.DurationMinutes != 120 || params.BonusPercentagePoints != 5 || params.ExpBonusPercent != 50 ||
			!slices.Equal(params.ExpirationReminderMinutes, []int{10, 1}) {
			t.Fatalf("development Blessing = %+v, %+v", event, params)
		}
		return
	}
	t.Fatal("the development file has no Blacksmith's Blessing")
}

/*
================
TestServerMissionsBlessingLocalTestFile

The test file loads with the shard's kinds: a one-target test mission,
one-minute preparation and cooldown, the 3 minute +3 Blessing with
reminders at 2 and 1 minute, and a disabled, shorter +5 one for
overlaps; never the default.
================
*/
func TestServerMissionsBlessingLocalTestFile(t *testing.T) {
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(root, serverMissionBlessingLocalTestFile))
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := servermission.ParseConfig(data, serverMissionHandlers(serverMissionWorlds{}, blacksmithblessing.NewBoard()))
	if err != nil {
		t.Fatal(err)
	}
	if parsed.CooldownMinutes != 1 || len(parsed.Missions) != 1 || parsed.Missions[0].Kind != "test-counter" || parsed.Missions[0].Target != 1 ||
		len(parsed.Events) != 2 || serverMissionBlessingLocalTestFile == servermission.DefaultFile {
		t.Fatalf("local test file = %+v", parsed)
	}
	nominal, strong := parsed.Events[0], parsed.Events[1]
	params := blessingParamsOf(t, nominal)
	if nominal.Kind != blacksmithblessing.Kind || nominal.Disabled || nominal.PreparationMinutes == nil || *nominal.PreparationMinutes != 1 ||
		params.DurationMinutes != 3 || params.BonusPercentagePoints != 3 || !slices.Equal(params.ExpirationReminderMinutes, []int{2, 1}) {
		t.Fatalf("local test Blessing = %+v, %+v", nominal, params)
	}
	strongParams := blessingParamsOf(t, strong)
	if strong.Kind != blacksmithblessing.Kind || !strong.Disabled || strongParams.BonusPercentagePoints != 5 ||
		strongParams.DurationMinutes >= params.DurationMinutes {
		t.Fatalf("local overlap Blessing = %+v", strong)
	}
}

/*
================
TestBlessingFollowsItsSwitch

Off unless the shard turns it on.
================
*/
func TestBlessingFollowsItsSwitch(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "on": true} {
		t.Setenv(blacksmithblessing.EnvBlessing, value)
		handler, ok := serverMissionHandlers(serverMissionWorlds{}, blacksmithblessing.NewBoard()).Events[blacksmithblessing.Kind].(servermission.EventAvailability)
		if !ok || handler.Available() != want {
			t.Fatalf("%q: available = %v (%v), want %v", value, !want, ok, want)
		}
	}
}
