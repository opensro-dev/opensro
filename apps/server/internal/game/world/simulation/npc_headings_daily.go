/*
===========================================================================

npc_headings_daily.go - the Daily Quest Managers' switch and town facing

Port-only, later-native (v1.696, #6137). The variant always stages
seven NPC_*_DAYMISSION kinds and the five stands the later client's
npcpos places, whenever the pinned v1.696 client is there
(scripts/content/daily_manager_import.py). SRO_DAILY_QUEST_MANAGERS
decides at boot: off (native) the roster skips their stands, on it
stands them like any town NPC, their npcchat speech giving them the
talk row (ResolveNpcServices). The bundle is the same either way, so
the switch never changes the data a world is bound to. Nothing here
runs a rule of theirs.

The later npcpos has no heading column, and no reviewed nest source
places these managers, so every heading below is inferred, port-only:
the Arabia "open" rule (npc_headings_arabia.go), facing away from the
solid models of the region and its neighbours within 30 m, weighted by
inverse distance, seasonal and nature models excluded. Hotan's and
Samarkand's stands have no solid model within 30 m; theirs widen the
radius to 60 m. Bai Man's stand is 23 m from the Donwhang portal and
faces away from it.

===========================================================================
*/
package simulation

import (
	"fmt"
	"os"
	"strings"
)

// EnvDailyQuestManagers names the boot switch that stands the managers.
const EnvDailyQuestManagers = "SRO_DAILY_QUEST_MANAGERS"

// dailyQuestManagerPrefix and dailyQuestManagerSuffix frame every v1.696
// Daily Quest Manager codename (characterdata 40771-40778); no v1.150
// kind carries the suffix.
const (
	dailyQuestManagerPrefix = "NPC_"
	dailyQuestManagerSuffix = "_DAYMISSION"
)

/*
================
dailyManagerNPCHeadings

Exact placement keys of the five stands (the later npcpos rows, float32
tenths). With the switch off the roster skips them, so nothing asks.
================
*/
var dailyManagerNPCHeadings = map[npcHeadingKey]uint16{
	{"NPC_CH_DAYMISSION", 25000, 7170, -332, 11072}:   55964, // inferred: open, Jangan
	{"NPC_WC_DAYMISSION", 26265, 11383, -1067, 17751}: 58232, // inferred: open, Donwhang portal
	{"NPC_KT_DAYMISSION", 23687, 16749, 2484, 5593}:   1786,  // inferred: open (60 m), Hotan
	{"NPC_EU_DAYMISSION", 26959, 8980, 837, 7212}:     64712, // inferred: open, Constantinople
	{"NPC_CA_DAYMISSION", 27500, 2392, 1800, 3396}:    13097, // inferred: open (60 m), Samarkand
}

/*
================
DailyQuestManagersFromEnv

The on and off spellings every shard switch takes; any other non-empty
value is refused, and the boot (loadSaveFreeInputs) refuses it before
the roster loads, so a typo cannot stand the wrong town.
================
*/
func DailyQuestManagersFromEnv() (bool, error) {
	switch value := strings.ToLower(strings.TrimSpace(os.Getenv(EnvDailyQuestManagers))); value {
	case "1", "on", "true":
		return true, nil
	case "", "0", "off", "false":
		return false, nil
	default:
		return false, fmt.Errorf("%s=%q: want on or off", EnvDailyQuestManagers, value)
	}
}

/*
================
dailyQuestManagersShown

Whether the roster stands the managers. A malformed value stands none;
the boot refuses it first.
================
*/
func dailyQuestManagersShown() bool {
	on, err := DailyQuestManagersFromEnv()
	return on && err == nil
}

/*
================
isDailyQuestManager
================
*/
func isDailyQuestManager(codename string) bool {
	return strings.HasPrefix(codename, dailyQuestManagerPrefix) && strings.HasSuffix(codename, dailyQuestManagerSuffix)
}
