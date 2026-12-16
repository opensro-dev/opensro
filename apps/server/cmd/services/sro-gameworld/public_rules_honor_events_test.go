/*
===========================================================================

public_rules_honor_events_test.go - the guide follows the sources' gates

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestHonorGuideEventGates
================
*/
func TestHonorGuideEventGates(t *testing.T) {
	for _, key := range []string{nasrun.Env, nasrun.UniqueDropsEnv, quest.EnvDailyQuests, simulation.EnvDailyQuestManagers} {
		t.Setenv(key, "on")
	}
	t.Setenv(honor.EnvEnabled, "off")
	t.Setenv(action.EnvPvpQueue, "off")
	if honorGuideFromEnv(nil) != nil {
		t.Fatal("disabled Honor published rewards")
	}
	config := honor.Config{Enabled: true, Caps: map[string]int64{honor.SourceNasrunUnique: 6}}
	rows := honorExtraSources(config, nil)
	if len(rows) != 1 || rows[0].Cap != 6 || len(rows[0].Awards) != 2 || rows[0].Awards[1].Points != nasrun.TokensHard {
		t.Fatalf("unique rewards %+v", rows)
	}
	t.Setenv(nasrun.UniqueDropsEnv, "off")
	if rows = honorExtraSources(config, nil); len(rows) != 0 {
		t.Fatalf("inactive events %+v", rows)
	}
	war := &jobWar{}
	war.lib.cfg.Rewards = jobwar.Rewards{HunterBase: jobwar.Reward{Honor: 7}, ThiefSale: jobwar.ThiefSaleReward{HonorPerStar: 3, HonorCap: 8}}
	rows = honorExtraSources(config, war)
	if len(rows) != 2 || rows[0].Awards[0].Points != 7 || rows[0].Awards[1].Points != 3 || rows[1].Awards[0].Points != 5 {
		t.Fatalf("caravan and quest %+v", rows)
	}
	t.Setenv(action.EnvPvpQueue, "on")
	rows = honorExtraSources(config, war)
	if len(rows) != 2 || len(rows[1].Awards) != 2 || rows[1].Awards[1].Key != "QSP_PORT_DAILY_WC_PVP_QUEUE" || rows[1].Awards[1].Points != 5 {
		t.Fatalf("with the PvP Queue on %+v", rows)
	}
	t.Setenv(quest.EnvDailyQuests, "off")
	if rows = honorExtraSources(config, war); len(rows) != 1 || rows[0].Key != honor.SourceJobWar {
		t.Fatalf("disabled daily %+v", rows)
	}
}

/*
================
TestHonorGuideShowsTheSurvivalArena

With the Survival Arena on, the guide lists its run award at the code's
amounts; off, it lists none.
================
*/
func TestHonorGuideShowsTheSurvivalArena(t *testing.T) {
	for _, key := range []string{nasrun.Env, nasrun.UniqueDropsEnv, quest.EnvDailyQuests} {
		t.Setenv(key, "off")
	}
	t.Setenv(sookarena.Env, "on")
	rows := honorExtraSources(honor.Config{Enabled: true}, nil)
	if len(rows) != 1 || rows[0].Key != honor.SourceSurvivalArena || len(rows[0].Awards) != 2 ||
		rows[0].Awards[0].Points != action.SookArenaHonorLow || rows[0].Awards[1].Points != action.SookArenaHonorHigh {
		t.Fatalf("survival arena rows %+v", rows)
	}
	t.Setenv(sookarena.Env, "off")
	if rows = honorExtraSources(honor.Config{Enabled: true}, nil); len(rows) != 0 {
		t.Fatalf("an arena that is off listed %+v", rows)
	}
}
