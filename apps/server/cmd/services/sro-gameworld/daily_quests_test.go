/*
===========================================================================

daily_quests_test.go - SRO_DAILY_QUESTS at boot (#6167)

Off closes every daily; on needs the managers and every enabled daily's
staged rows; a malformed value refuses the boot.

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
fakeDailyDefinitions

The definitions the switch reads: which codenames loaded, and the
reason the dailies were closed with.
================
*/
type fakeDailyDefinitions struct {
	loaded map[string]bool
	closed string
	// closedCodes is each codename closed one by one, with its reason.
	closedCodes map[string]string
}

func (f *fakeDailyDefinitions) ByCodename(code string) (*quest.Definition, bool) {
	if !f.loaded[code] {
		return nil, false
	}
	return &quest.Definition{}, true
}

func (f *fakeDailyDefinitions) CloseDailyQuests(reason string) {
	f.closed = reason
}

func (f *fakeDailyDefinitions) CloseDailyQuestCodenames(codes []string, reason string) {
	if f.closedCodes == nil {
		f.closedCodes = map[string]string{}
	}
	for _, code := range codes {
		f.closedCodes[code] = reason
	}
}

/*
================
allDailiesLoaded
================
*/
func allDailiesLoaded() *fakeDailyDefinitions {
	f := &fakeDailyDefinitions{loaded: map[string]bool{}}
	for _, code := range quest.DailyQuestCodenames(false) {
		f.loaded[code] = true
	}
	return f
}

/*
================
TestApplyDailyQuestSwitch
================
*/
func TestApplyDailyQuestSwitch(t *testing.T) {
	cases := []struct {
		name, dailies, managers string
		defs                    *fakeDailyDefinitions
		wantErr                 string
		wantClosed              bool
	}{
		{name: "off closes", dailies: "", managers: "on", defs: allDailiesLoaded(), wantClosed: true},
		{name: "on opens", dailies: "on", managers: "on", defs: allDailiesLoaded()},
		{name: "malformed", dailies: "maybe", managers: "on", defs: allDailiesLoaded(), wantErr: quest.EnvDailyQuests},
		{name: "managers off", dailies: "on", managers: "off", defs: allDailiesLoaded(), wantErr: simulation.EnvDailyQuestManagers},
		{name: "rows missing", dailies: "on", managers: "on", defs: &fakeDailyDefinitions{loaded: map[string]bool{}}, wantErr: "SRO_V1696_ROOT"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(quest.EnvDailyQuests, tc.dailies)
			t.Setenv(simulation.EnvDailyQuestManagers, tc.managers)
			err := applyDailyQuestSwitch(tc.defs)
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("err = %v, want one naming %s", err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if (tc.defs.closed != "") != tc.wantClosed {
				t.Fatalf("closed = %q, want closed %v", tc.defs.closed, tc.wantClosed)
			}
		})
	}
}

/*
================
TestDailyQuestJobWarRowClosedWithoutJobWar

The Job War daily could never be done on a shard without the event: with
the dailies on and SRO_JOB_WAR off it alone is closed; with the event on
it stays open.
================
*/
func TestDailyQuestJobWarRowClosedWithoutJobWar(t *testing.T) {
	const jobWarDaily = "QSP_PORT_DAILY_WC_JOBWAR_CARAVAN"
	t.Setenv(quest.EnvDailyQuests, "on")
	t.Setenv(simulation.EnvDailyQuestManagers, "on")
	t.Setenv(action.EnvPvpQueue, "on")
	t.Setenv(monster.EnvJobWar, "")
	off := allDailiesLoaded()
	if err := applyDailyQuestSwitch(off); err != nil {
		t.Fatal(err)
	}
	if off.closedCodes[jobWarDaily] != "SRO_JOB_WAR is off" || len(off.closedCodes) != 1 || off.closed != "" {
		t.Fatalf("closed %q, one by one %v; want only the Job War daily", off.closed, off.closedCodes)
	}
	t.Setenv(monster.EnvJobWar, "on")
	on := allDailiesLoaded()
	if err := applyDailyQuestSwitch(on); err != nil {
		t.Fatal(err)
	}
	if len(on.closedCodes) != 0 || on.closed != "" {
		t.Fatalf("with the event on, closed %q / %v", on.closed, on.closedCodes)
	}
}

/*
================
TestDailyQuestPvpRowClosedWithoutPvpQueue

The PvP daily could never be done on a shard without the PvP Queue: with
the dailies on and SRO_PVP_QUEUE off it alone is closed; with the queue
on it stays open.
================
*/
func TestDailyQuestPvpRowClosedWithoutPvpQueue(t *testing.T) {
	const pvpDaily = "QSP_PORT_DAILY_WC_PVP_QUEUE"
	t.Setenv(quest.EnvDailyQuests, "on")
	t.Setenv(simulation.EnvDailyQuestManagers, "on")
	t.Setenv(monster.EnvJobWar, "on")
	t.Setenv(action.EnvPvpQueue, "")
	off := allDailiesLoaded()
	if err := applyDailyQuestSwitch(off); err != nil {
		t.Fatal(err)
	}
	if off.closedCodes[pvpDaily] != "SRO_PVP_QUEUE is off" || len(off.closedCodes) != 1 || off.closed != "" {
		t.Fatalf("closed %q, one by one %v; want only the PvP daily", off.closed, off.closedCodes)
	}
	t.Setenv(action.EnvPvpQueue, "on")
	on := allDailiesLoaded()
	if err := applyDailyQuestSwitch(on); err != nil {
		t.Fatal(err)
	}
	if len(on.closedCodes) != 0 || on.closed != "" {
		t.Fatalf("with the queue on, closed %q / %v", on.closed, on.closedCodes)
	}
}

/*
================
TestRoadBoot

TestRoadBoot protects old staged builds and refuses a half-installed expansion.
================
*/
func TestRoadBoot(t *testing.T) {
	t.Setenv(quest.EnvDailyQuests, "on")
	t.Setenv(simulation.EnvDailyQuestManagers, "on")
	t.Setenv(quest.EnvRoad, "off")
	t.Setenv(progression.EnvLevelCap, "100")
	old := allDailiesLoaded()
	delete(old.loaded, "QSP_PORT_ROAD_90")
	if err := applyDailyQuestSwitch(old); err != nil {
		t.Fatal(err)
	}
	t.Setenv(quest.EnvRoad, "on")
	if err := applyDailyQuestSwitch(old); err == nil {
		t.Fatal("missing chapter accepted")
	}
	if err := applyDailyQuestSwitch(allDailiesLoaded()); err != nil {
		t.Fatal(err)
	}
	t.Setenv(progression.EnvLevelCap, "90")
	if err := applyDailyQuestSwitch(allDailiesLoaded()); err == nil {
		t.Fatal("wrong level cap accepted")
	}
}
