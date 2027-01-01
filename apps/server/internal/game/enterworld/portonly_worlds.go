/*
===========================================================================

portonly_worlds.go - the later worlds a boot adds to the catalogue

Port-only, not native: each later world joins the catalogue only while its
own switch is on. All of them join before anything reads the tables, because
a gate building's row names its world by id: while the Baghdad dungeon's
worlds joined after the NPC roster was read, its portals stood in the field,
and a player inside the dungeon found no way out.

===========================================================================
*/
package enterworld

import (
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/styria"
)

// portOnlyWorlds pairs each switch with the worlds it adds.
var portOnlyWorlds = []struct {
	on          func() bool
	definitions func() []instance.Definition
}{
	{monster.PharaohTombEnabled, instance.PharaohTombDefinitions},
	{monster.TempleEnabled, instance.TempleDefinitions},
	// The Baghdad dungeon's switch is apart from the continent's (#4134).
	{monster.BaghdadDungeonEnabled, instance.ArabiaDefinitions},
	{monster.JupiterEnabled, instance.JupiterFieldDefinitions},
	{monster.JupiterTempleEnabled, instance.JupiterTempleDefinitions},
	{monster.MuhanEnabled, instance.MuhanDefinitions},
	{styria.Enabled, instance.StyriaDefinitions},
	{battlearena.Enabled, instance.BattleArenaDefinitions},
	{siegedungeon.Enabled, instance.SiegeDungeonDefinitions},
}

/*
================
registerPortOnlyWorlds
================
*/
func registerPortOnlyWorlds() error {
	for _, world := range portOnlyWorlds {
		if !world.on() {
			continue
		}
		if err := instance.RegisterPortOnly(world.definitions()); err != nil {
			return err
		}
	}
	return nil
}
