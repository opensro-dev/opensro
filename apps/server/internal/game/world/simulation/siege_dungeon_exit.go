/*
===========================================================================

siege_dungeon_exit.go - the way out of the Cave of Discipline (port-only)

The v1.188 shard stands one NPC in the cave: NPC_SIEGE_DUNGEON_TELEPORT,
in the entrance room beside the landing. It carries the service option
0x28, past the 32 the v1.150 select u32 can carry, so it is met like the
Forgotten World's exit (temple_attendants.go) and answers the same exit
request: the player goes back to where they entered from.

Port-only to v1.150, behind SRO_SIEGE_DUNGEON. The build stages its kind
(scripts/content/siege_dungeon_kinds_import.py).

===========================================================================
*/
package simulation

import (
	"fmt"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/siegedungeon"
)

const (
	siegeDungeonExitCodename = "NPC_SIEGE_DUNGEON_TELEPORT"

	// siegeDungeonExitGID is the one identity it wears in every layer of
	// the cave, above the Forgotten World attendants' band (244000..244131)
	// and below the teleport gates at 250000 + RefObjID.
	siegeDungeonExitGID uint32 = 245000
)

// siegeDungeonExitSpawn is its v1.188 nest row (hive 647).
var siegeDungeonExitSpawn = Spawn{RegionID: siegedungeon.Region, X: 1134.79, Y: 0, Z: -864.29}

/*
================
LoadSiegeDungeonExit

Off reads nothing. On refuses the boot when the build did not stage the
kind: a cave without its exit must not open.
================
*/
func LoadSiegeDungeonExit(textdataDir string, enabled bool) ([]WorldNpc, error) {
	if !enabled {
		return nil, nil
	}
	for _, ref := range loadNpcWorldRefs(textdataDir) {
		if ref.codename == siegeDungeonExitCodename {
			npc := newWorldNpc(ref, siegeDungeonExitGID, siegeDungeonExitSpawn, worldNpcLookups{})
			return []WorldNpc{{World: instance.DefinitionID(siegedungeon.WorldID), Npc: npc}}, nil
		}
	}
	return nil, fmt.Errorf("the Cave of Discipline's exit %s is not in the character tables under %s", siegeDungeonExitCodename, textdataDir)
}
