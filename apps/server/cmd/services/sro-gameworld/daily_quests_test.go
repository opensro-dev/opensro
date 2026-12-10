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

	"opensro.online/server/internal/game/quest"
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
