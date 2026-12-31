/*
===========================================================================

siege_dungeon.go - the Cave of Discipline's monsters (port-only)

Port-only, not native to v1.150, behind the cave's own switch
(SRO_SIEGE_DUNGEON, world/siegedungeon). The cave's world, map and doors
came without its nests: the population evidence keeps the rows whose
monsters v1.150 knows, and a nest only joins the template from npcpos or
an optional population like this one. So an open cave stood empty.

The nests are the v1.188 shard's own (85 in twelve hives, world 61), in
the shared Version-2 schema: data/siege_dungeon_population.json, written
by scripts/analysis/project_siege_dungeon.py. Twelve ordinary kinds
(MOB_EVE_STRONG_*) are the build's to stage
(scripts/content/siege_dungeon_kinds_import.py). The generals
(MOB_FW_*) are the rows v1.150 already ships for its fortress tablets.

===========================================================================
*/
package monster

import (
	_ "embed"
	"fmt"
	"strings"

	"opensro.online/server/internal/game/world/siegedungeon"
)

//go:embed data/siege_dungeon_population.json
var siegeDungeonPopulation []byte

const (
	siegeDungeonLabel         = "cave of discipline population"
	siegeDungeonStrongPrefix  = "MOB_EVE_STRONG_"
	siegeDungeonGeneralPrefix = "MOB_FW_"

	// siegeDungeonServiceLevel is the v1.188 server's own top level: its
	// spawner skips a monster above it in a world whose group sets
	// DO_NOT_SPAWN_MONSTER_OVER_MAX_SERVICE_LEVEL, as the cave's does. It
	// stands in where a caller names no cap.
	siegeDungeonServiceLevel = 110
)

/*
================
AppendSiegeDungeon

Off leaves the template alone. On joins the cave's nests to its world. A
nest whose monster stands above the shard's level cap is held back: the
cave's world group says so, and the original server compares with its own
top level. levelCap 0 names no cap.
================
*/
func AppendSiegeDungeon(template Template, enabled bool, levelCap int64) (Template, error) {
	if !enabled {
		return template, nil
	}
	if levelCap == 0 {
		levelCap = siegeDungeonServiceLevel
	}
	return appendNestRows(template, siegeDungeonPopulation, nestRules{
		Label:   siegeDungeonLabel,
		Admit:   admitSiegeDungeon,
		Skip:    func(ref MonsterRef, _ string) bool { return int64(ref.Level) > levelCap },
		WorldOf: siegeDungeonWorldCode,
		Region:  func(region uint16) bool { return region == siegedungeon.Region },
	})
}

/*
================
admitSiegeDungeon
================
*/
func admitSiegeDungeon(_ MonsterRef, codename string) bool {
	return strings.HasPrefix(codename, siegeDungeonStrongPrefix) || strings.HasPrefix(codename, siegeDungeonGeneralPrefix)
}

/*
================
siegeDungeonWorldCode
================
*/
func siegeDungeonWorldCode(row cap110Nest) (string, error) {
	if row.WorldID != siegedungeon.WorldID {
		return "", fmt.Errorf("%s has nest %d in another world %d", siegeDungeonLabel, row.NestID, row.WorldID)
	}
	return siegedungeon.WorldCodeName, nil
}
