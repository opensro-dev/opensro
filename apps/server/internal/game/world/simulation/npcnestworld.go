/*
===========================================================================

npcnestworld.go - roster NPCs whose native nest stands in another world

v1.150 npcpos.txt has no world column, so LoadNpcWorldRoster projects
every row into the field roster, which stands in every world. The v1.188
shard's nests name each NPC's world: the fortress staff (manager, battle
aide, smith, trainer) stand in their fortress's siege world (INS_FORT_JA
for Jangan), not in INS_DEFAULT. The client shows a fortress NPC's
service rows only to a player whose own world is that fortress world
(client 5D7AD0 reads the fortress from the player's world word through
client 8645E0, never from the NPC), so a staff NPC in the field world
answers nobody.

Some rows have no nest: a fortress gate pulley (characterdata column 4
names its gate's event zone, whose eventzonedata row names INS_FORT_JA)
and a placed gate building (its teleportdata row names world 2 for
Jangan's inner gates, 112 for the Baghdad dungeon's portals). Their own row's world (NpcDef.WorldCode) places
them; the v1.188 server spawns the pulleys as NPCs too, from the
fortress's own tables.

SplitNestWorldNpcs moves those rows to the WorldNpc path, keeping each
row's object identity, so the scope pass publishes them only to their
world's sessions and select and the NPC requests resolve them there.
The field roster left behind stands in the field world only
(RosterStandsIn): every object stands in one world (#5392).

===========================================================================
*/

package simulation

import (
	"fmt"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
SplitNestWorldNpcs

The roster rows whose own row (WorldCode) or, lacking one, v1.188 nest
names a world other than the field world, as world NPCs of that world
definition; every other row stays in the field roster in its order. A
world the v1.150 catalogue does not ship refuses: the NPC would
otherwise stand nowhere.
================
*/
func SplitNestWorldNpcs(roster []NpcDef) ([]NpcDef, []WorldNpc, error) {
	field := make([]NpcDef, 0, len(roster))
	var world []WorldNpc
	for _, npc := range roster {
		code, ok := npc.WorldCode, npc.WorldCode != ""
		if !ok {
			code, ok = monster.NestWorldCode(npc.Codename, npc.Spawn.RegionID, npc.Spawn.X, npc.Spawn.Y, npc.Spawn.Z)
		}
		if !ok || code == fieldDefaultWorld {
			field = append(field, npc)
			continue
		}
		definition, found := worldByCode(code)
		if !found {
			return nil, nil, fmt.Errorf("npc %s: nest world %s is not in the catalogue", npc.Codename, code)
		}
		world = append(world, WorldNpc{World: definition.ID, Npc: npc})
	}
	return field, world, nil
}

/*
================
worldByCode

The shipped worlds and the port-only ones whose switch is on.
================
*/
func worldByCode(code string) (instance.Definition, bool) {
	for _, definition := range instance.Definitions() {
		if definition.CodeName == code {
			return definition, true
		}
	}
	return instance.Definition{}, false
}
