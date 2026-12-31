/*
===========================================================================

war_worlds.go - the worlds a guild-war declaration refuses from

The native declaration tests each master's current world twice, after
the union check: a timed-event lookup both masters must hit (refusal
0x4C79), then the world manager's battle-arena slot test either master
may hit (refusal 0x4C7A). WarRuntime's world hooks carry those tests;
this file owns the production answers wired in cmd/services.

TimedEventWorld binds the timed-event lookup to the port's timed event
surfaces: a Sook survival run (the character's SookArenaActive mark,
the run's world is its own instance) and the Styria Clash world. The
native flag war has no port world (#826), so those are the timed event
worlds the refusal can see.

BattleArenaWorld is the instance catalog's BattleArena class (the
world-manager slot the native test calls). The Styria world is that
class too, so one master in Styria with the other outside the event
hears the arena refusal; two inside hear the timed-event refusal
first, as the native order runs it.

===========================================================================
*/
package guild

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/styria"
)

/*
================
TimedEventWorld

The production InFlagWarWorld: a master inside a Sook survival run or
standing in the Styria Clash world is in a timed event world.
================
*/
func TimedEventWorld(division string, character *enterworld.Character) bool {
	if character == nil {
		return false
	}
	if character.SookArenaActive {
		return true
	}
	definition, ok := enterworld.WorldDefinition(character)
	return ok && definition.CodeName == styria.WorldCodeName
}

/*
================
BattleArenaWorld

The production InBattleArenaWorld: a master standing in a world of the
catalog's Battle Arena class (the native world-manager slot test).
================
*/
func BattleArenaWorld(division string, character *enterworld.Character) bool {
	if character == nil {
		return false
	}
	definition, ok := enterworld.WorldDefinition(character)
	return ok && definition.BattleArena()
}
