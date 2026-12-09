/*
===========================================================================

npc_headings_daily.go - the Daily Quest Managers' switch and town facing

Port-only, later-native (v1.696, #6137). SRO_DAILY_QUEST_MANAGERS is a
build-time switch: the variant stages the eight NPC_*_DAYMISSION kinds
and stands the five the later client's npcpos places
(scripts/content/daily_manager_import.py). The server stands them from
the shipped roster like any town NPC; their npcchat speech gives them
the talk row (ResolveNpcServices). Nothing here runs a rule of theirs.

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

// EnvDailyQuestManagers names the build-time switch the variant import
// reads; the server reads it only to describe the rule.
const EnvDailyQuestManagers = "SRO_DAILY_QUEST_MANAGERS"

/*
================
dailyManagerNPCHeadings

Exact placement keys of the five stands (the later npcpos rows, float32
tenths). With the switch off no row stands there, so nothing matches.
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

The same on values the importer accepts (build_env.switch); any other
non-empty value is refused, so a typo cannot describe the wrong shard.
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
