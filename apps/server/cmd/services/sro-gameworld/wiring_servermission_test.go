/*
===========================================================================

wiring_servermission_test.go - the Server Mission Engine on the real
authority store, with the switch off and on

Off: nothing is installed, /MISSION answers off, a division that never
ran the engine is not written, and one that did is marked for the next
enabled boot's reset. On: the engine runs a test file, its notices leave
as native notification frames, /MISSION drives it, and a restart (a new
engine on the reopened store) resumes the same mission.

===========================================================================
*/
package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
)

const (
	testMissionDivision = "test"
	// testMissionFile is a file of the test kinds only.
	testMissionFile = `{"missions":[{"id":"m1","kind":"test-counter","name":"Test Mission","target":2}],
		"events":[{"id":"e1","kind":"test-timer","name":"Test Event","params":{"durationSeconds":60}}]}`
	// testMissionStart is the first tick (2026-12-11 00:00 UTC).
	testMissionStart = int64(1_765_411_200_000)
	// notificationOpcode is wire.NotificationFrame's.
	notificationOpcode = 0x3667
)

/*
================
openMissionStore
================
*/
func openMissionStore(t *testing.T, dir string) *store.Store {
	t.Helper()
	authority, err := store.Open(dir, store.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	return authority
}

/*
================
TestServerMissionsOff
================
*/
func TestServerMissionsOff(t *testing.T) {
	t.Setenv(servermission.EnvEnabled, "off")
	authority := openMissionStore(t, t.TempDir())
	missions := openServerMissions(testMissionDivision, authority)
	if missions != nil || len(serverMissionHooks(missions)) != 0 {
		t.Fatal("the engine was installed with the switch off")
	}
	if got := authority.ServerMissions(testMissionDivision); got.State.Enabled || got.State.Revision != 0 {
		t.Fatalf("a never-run division was written: %+v", got.State)
	}
	if reply, ok := (gmLaneOwner{}).ServerMissionGM(testMissionDivision, "Gm", "status"); ok || !strings.Contains(reply, "off") {
		t.Fatalf("/MISSION with the switch off = %q, %v", reply, ok)
	}
	if err := authority.SaveServerMissionState(testMissionDivision, domain.ServerMissionState{Enabled: true, Generation: 1}); err != nil {
		t.Fatal(err)
	}
	openServerMissions(testMissionDivision, authority)
	if got := authority.ServerMissions(testMissionDivision); got.State.Enabled {
		t.Fatal("a division that ran the engine was not marked disabled")
	}
}

/*
================
TestServerMissionsOn
================
*/
func TestServerMissionsOn(t *testing.T) {
	file := filepath.Join(t.TempDir(), "servermissions.json")
	if err := os.WriteFile(file, []byte(testMissionFile), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(servermission.EnvEnabled, "on")
	t.Setenv(servermission.EnvFile, file)
	dir := t.TempDir()
	authority := openMissionStore(t, dir)
	missions := openServerMissions(testMissionDivision, authority)
	hooks := serverMissionHooks(missions)
	if len(hooks) != 1 || hooks[0].Name != serverMissionHookName {
		t.Fatalf("hooks = %+v", hooks)
	}
	frames := hooks[0].Hook(testMissionStart)
	if len(frames) != 1 || frames[0].DivisionID != testMissionDivision || frames[0].Frames[0].Opcode != notificationOpcode {
		t.Fatalf("the mission start notice = %+v", frames)
	}
	owner := gmLaneOwner{missions: missions}
	if _, ok := owner.ServerMissionGM("elsewhere", "Gm", "status"); ok {
		t.Fatal("another division's /MISSION was answered")
	}
	reply, ok := owner.ServerMissionGM(testMissionDivision, "Gm", "status")
	if !ok || !strings.Contains(reply, "mission 1 m1 active 0/2") {
		t.Fatalf("status = %q, %v", reply, ok)
	}
	if _, err := authority.AppendServerMissionContribution(testMissionDivision, domain.ServerMissionContribution{
		Instance: 1, Kind: servermission.KindTestCounter, Key: "a", Amount: 1, AtMs: testMissionStart + 1}); err != nil {
		t.Fatal(err)
	}
	hooks[0].Hook(testMissionStart + 1000)
	authority.Close()

	reopened := openMissionStore(t, dir)
	restarted := openServerMissions(testMissionDivision, reopened)
	if frames := serverMissionHooks(restarted)[0].Hook(testMissionStart + 2000); len(frames) != 0 {
		t.Fatalf("a restart sent %d notice(s)", len(frames))
	}
	m := reopened.ServerMissions(testMissionDivision).State.Mission
	if m == nil || m.Instance != 1 || m.Progress != 1 {
		t.Fatalf("after the restart: %+v", m)
	}
}
