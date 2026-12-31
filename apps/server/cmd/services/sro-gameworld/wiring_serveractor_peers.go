/*
===========================================================================

wiring_serveractor_peers.go - who hears a server actor's peer frames

PushDivisionPeerFrames routes a character's frames to the players who
observe it, starting from that character's session. A RuntimeOnly actor
(a hired caravan hunter, trader or thief) has no session, yet every
nearby player observes it. Before this owner its peer frames were
dropped: the ended-effect packet of an expired imbue (#6114: "hired
hunters stack imbue", each recast added an icon that never left) and the
revival of an accepted resurrection. They now go out from the actor's
own object, as the caravan's action frames already do
(publishCaravanAction).

===========================================================================
*/

package main

import (
	"opensro.online/server/internal/game/enterworld"
)

/*
================
serverActorPeerSource

The object a session-less character's peer frames start from: its
object id when it is a RuntimeOnly actor, else nothing (a player
without a session is not in the world, so nobody observes it).
================
*/
func serverActorPeerSource(deps *enterworld.Deps, division, name string) (uint32, bool) {
	c := deps.CharacterByName(division, name)
	if c == nil || !c.RuntimeOnly {
		return 0, false
	}
	return enterworld.ObjectIDForCharacter(c), true
}
