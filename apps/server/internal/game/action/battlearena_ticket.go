/*
===========================================================================

battlearena_ticket.go - the arena entry ticket a death in a match drops

Port-only, not native to v1.150 (#3910). As the reference server does,
three deaths inside a match roll the world group's ticket drop rate
(battlearena.World.TicketDropRate, world/battlearena ticket.go for the
roll): a Score monster of the match killed by a fighter, a Score fighter
killed by an opponent, and any Flag fighter's death with a killer behind
it, a monster included. On a hit the one who died drops one
ITEM_ETC_BATTLE_ARENA_TICKET where they lie, owned by the killer.

The reference rate is 0 in every arena group, so the port drops nothing
by default; the rule is ported so that the data decides. A tree whose
item data lacks the ticket row drops nothing either, though the roll
still runs (the reference server rolls first and then asks for the
item). The drop's owner is the killer's object id, whatever the killer
is: the reference server asks the killer object for its id and hands it
to the drop with no player test, so a monster's kill under the Flag
rule leaves a ticket reserved to that monster, which no player holds.

===========================================================================
*/

package action

import (
	"math/rand/v2"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
battleArenaTicketDraw

The roll's draw, 0-100: the injected one when a test pinned it.
================
*/
func (rt *Runtime) battleArenaTicketDraw() int {
	if rt.battleArenaTicketRoll != nil {
		return rt.battleArenaTicketRoll()
	}
	return rand.IntN(battlearena.TicketDrawRange)
}

/*
================
battleArenaTicketDrop

One death's roll in a match; on a hit one ticket on the ground at the
place of death, reserved to the killer's object id (killerGID), and the
frames that show it to everyone around. killer is the player behind that
id, nil for a monster killer (the drop then names no owner). Nothing for
a missing killer (killerGID 0). Runs under the death's door; it takes
the match lock alone.
================
*/
func (rt *Runtime) battleArenaTicketDrop(match *battleArenaMatch, at simulation.Spawn, killer *enterworld.Character, killerGID uint32, now time.Time) []wire.Frame {
	if match == nil || killerGID == 0 {
		return nil
	}
	match.mu.Lock()
	hit := match.ticket.Roll(match.ticketRate, rt.battleArenaTicketDraw)
	match.mu.Unlock()
	if !hit || rt.Ground == nil {
		return nil
	}
	owner := ""
	if killer != nil {
		owner = killer.Name
	}
	item, ok := rt.prepareSelectedDrop(loot.DropItem{Codename: battlearena.TicketCodename, Count: 1, Assigned: true}, at, owner, now)
	if !ok {
		return nil
	}
	item.OwnerJID = killerGID
	item.Population = grounditem.Population{World: uint32(match.lease.ID), Generation: match.lease.Generation}
	added := rt.Ground.Add(match.division, item)
	if added.Gid == 0 {
		return nil
	}
	frames := rt.groundReferences([]grounditem.Item{added})
	return append(frames, wire.DropBroadcastFrames(added.SpawnRow(true))...)
}
