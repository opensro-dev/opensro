/*
===========================================================================

daily_quests.go - SRO_DAILY_QUESTS at boot

Port-only, custom (#6167). The Daily Quest Managers' daily quests come
from the quest package's table (quest/daily_quests.go); this file decides
at boot whether they are offered. Off is native: every daily is closed
(no manager offers one). On needs the managers standing
(SRO_DAILY_QUEST_MANAGERS) and every enabled daily's rows in the build
(staged by the managers' layer, which needs SRO_V1696_ROOT): a missing
daily refuses the boot rather than offering nothing in silence. A jobwar
daily (port-only, custom) is closed on a shard without SRO_JOB_WAR, a pvp
one on a shard without SRO_PVP_QUEUE: those alone could complete them.

===========================================================================
*/
package main

import (
	"fmt"
	"os"
	"strings"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// dailyQuestsOffReason is a closed daily's acceptance refusal.
	dailyQuestsOffReason = "SRO_DAILY_QUESTS is off"
	// dailyJobWarOffReason closes the jobwar dailies without the event.
	dailyJobWarOffReason = "SRO_JOB_WAR is off"
	// dailyJobWarKind is the table's jobwar objective kind.
	dailyJobWarKind = "jobwar"
	// dailyPvpOffReason closes the pvp dailies without the PvP Queue.
	dailyPvpOffReason = "SRO_PVP_QUEUE is off"
)

/*
================
dailyQuestDefinitions

What the switch reads and changes of the loaded quest definitions.
================
*/
type dailyQuestDefinitions interface {
	ByCodename(codename string) (*quest.Definition, bool)
	CloseDailyQuests(reason string)
	CloseDailyQuestCodenames(codes []string, reason string)
}

/*
================
applyDailyQuestSwitch

Reads SRO_DAILY_QUESTS once, before any character can talk to a manager.
On, every required row must load. Road chapters are required only when enabled. The importer
stages each row whatever its enabled flag, so a missing one means a build
without the managers' layer, not a row left out on purpose.
================
*/
func applyDailyQuestSwitch(defs dailyQuestDefinitions) error {
	on, err := quest.DailyQuestsFromEnv(os.Getenv)
	if err != nil {
		return err
	}
	switch strings.ToLower(strings.TrimSpace(os.Getenv(quest.EnvRoad))) {
	case "", "off":
	case "on":
		cap, err := progression.LevelCapFromEnv()
		if err != nil || !on || cap != quest.RoadCap {
			return fmt.Errorf("%s requires cap 100 and %s=on", quest.EnvRoad, quest.EnvDailyQuests)
		}
	default:
		return fmt.Errorf("%s must be on or off", quest.EnvRoad)
	}
	if !on {
		defs.CloseDailyQuests(dailyQuestsOffReason)
		return nil
	}
	managers, err := simulation.DailyQuestManagersFromEnv()
	if err != nil {
		return err
	}
	if !managers {
		return fmt.Errorf("%s=on needs %s=on: no manager would stand to give the daily quests", quest.EnvDailyQuests, simulation.EnvDailyQuestManagers)
	}
	for _, code := range quest.RequiredManagerRows() {
		if _, ok := defs.ByCodename(code); !ok {
			return fmt.Errorf("%s=on but daily quest %s has no staged rows: build with SRO_V1696_ROOT set (the managers' layer stages them)", quest.EnvDailyQuests, code)
		}
	}
	if !monster.JobWarEnabled() {
		defs.CloseDailyQuestCodenames(quest.DailyQuestCodenamesOfKind(dailyJobWarKind), dailyJobWarOffReason)
	}
	if !action.PvpDuelFromEnv() {
		defs.CloseDailyQuestCodenames(quest.DailyQuestCodenamesOfKind(quest.DailyObjectivePvp), dailyPvpOffReason)
	}
	return nil
}
