/*
===========================================================================

jobwar_bundle_test.go - exercise the released binary outside the source tree

===========================================================================
*/
package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestJobWarStandaloneLibrary
================
*/
func TestJobWarStandaloneLibrary(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Setenv(EnvJobWarFile, "")
	lib, err := loadJobWarLibrary(jobWarDefaultFile, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(lib.cfg.Schedule) == 0 || len(lib.routes["donwhang-hotan"]) == 0 || lib.cfg.Rewards.HunterBase.Honor == 0 || lib.cfg.Rewards.ThiefSale.HonorPerStar == 0 {
		t.Fatal("standalone release lost caravan schedule, road or rewards")
	}
	t.Setenv(EnvJobWarFile, jobWarDefaultFile)
	if _, err = loadJobWarLibrary(jobWarDefaultFile, nil, nil); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("missing explicit file: %v", err)
	}
	t.Setenv(EnvJobWarFile, "")
	if err = os.MkdirAll(filepath.Dir(jobWarDefaultFile), 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(jobWarDefaultFile, []byte(jobWarTestConfig), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = loadJobWarLibrary(jobWarDefaultFile, nil, nil); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("missing external route: %v", err)
	}
}

/*
================
TestJobWarPublicRuleRequiresScheduledRoute
================
*/
func TestJobWarPublicRuleRequiresScheduledRoute(t *testing.T) {
	t.Setenv(monster.EnvJobWar, "on")
	for _, active := range []bool{false, true} {
		found := false
		for _, row := range worldRules(active) {
			if row.Flag == monster.EnvJobWar {
				found = true
				if row.On != active {
					t.Fatalf("scheduled %t: rule %+v", active, row)
				}
			}
		}
		if !found {
			t.Fatal("missing Job War rule")
		}
	}
}
