/*
===========================================================================

battlearena_revival.go - a fallen Battle Arena fighter's queued revival

Port-only, not native to v1.150 (#3910). Inside an arena world the
reference server never answers a revival request with the death
dialog's choice. Its arena world consumes the request (the request is
handed to the world's event first and goes no further), and the match
queues the fighter instead:

  - A request from a fighter of the match who is not yet queued queues
    them for ten seconds later (battlearena.ReviveAfterMs) and answers
    {0xFF, 0xF1}, which the client prints as "You will now be moved to
    the starting point of the Battle Arena in 10 sec(s)". A request
    while queued, or from anyone else standing in an arena world, is
    consumed with no answer.
  - The rule's tick, which runs on each firing of the match's rule
    pacer (battlearena_match.go), revives every queued fighter whose
    instant has come: full HP and MP, at their side's gate in the
    match's layer (the camp revival rebirth.go owns). A queued fighter who is no longer there
    (logged out) or no longer dead (a resurrection skill) leaves the
    queue unrevived.
  - Once less than 25 s of the match remain (the shard manager's stop,
    battlearena.StopRevivalBeforeMs) the queue revives nobody: a fighter
    dead then stays dead, and the close moves them out as they lie. The
    stop is the shard manager's word to the game server only; the
    client hears nothing of it.

The request queues whatever the fighter's life: the reference server
tests only that the requester is a fighter of the match (inference: the
object test ahead of it reads as the player-object check, not a life
test), and the tick drops one who is alive. The v1.150 client sends the
request only from its death box.

===========================================================================
*/

package action

import (
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
battleArenaRebirthRequest

A revival request (0x3053) from a character standing in an arena world.
consumed is false only outside the arena (or with the switch off), and
then the ordinary rebirth runs. The caller holds the division door.
================
*/
func (rt *Runtime) battleArenaRebirthRequest(division string, character *enterworld.Character) (result OpResult, consumed bool) {
	if rt.battleArena == nil || character == nil {
		return OpResult{}, false
	}
	var inArena bool
	rt.deps.Read(division, func() { inArena = battleArenaWorld(character) })
	if !inArena {
		return OpResult{}, false
	}
	match := rt.battleArenaResidentMatch(division, character)
	if match == nil || !match.queueRevival(character.ID, rt.Now().UnixMilli()) {
		return OpResult{}, true
	}
	return OpResult{Frames: []wire.Frame{{
		Opcode: wire.OpBattleArenaNotice, Payload: wire.EncodeBattleArenaEndGuidance(),
	}}}, true
}

/*
================
battleArenaMatch.queueRevival

Queues an entered participant not yet queued for ReviveAfterMs from now.
False for anyone else, and for a fighter already queued: their first
instant stands.
================
*/
func (match *battleArenaMatch) queueRevival(characterID, nowMs int64) bool {
	match.mu.Lock()
	defer match.mu.Unlock()
	p := match.participants[characterID]
	if p == nil || !p.entered {
		return false
	}
	if _, queued := match.revivals[characterID]; queued {
		return false
	}
	match.revivals[characterID] = nowMs + battlearena.ReviveAfterMs
	return true
}

/*
================
battleArenaMatch.dueRevivals

Takes every queued revival whose instant has come, in id order. Once the
revivals stop, nothing is due and the queue is left as it stands.
================
*/
func (match *battleArenaMatch) dueRevivals(nowMs int64) []int64 {
	match.mu.Lock()
	defer match.mu.Unlock()
	if nowMs >= match.stopRevivalMs || match.closeMs != 0 {
		return nil
	}
	var due []int64
	for id, atMs := range match.revivals {
		if nowMs >= atMs {
			due = append(due, id)
		}
	}
	for _, id := range due {
		delete(match.revivals, id)
	}
	sort.Slice(due, func(i, j int) bool { return due[i] < due[j] })
	return due
}

/*
================
battleArenaMatch.dropRevivalLocked

A participant's queued revival, given up (they left or logged out).
The caller holds mu.
================
*/
func (match *battleArenaMatch) dropRevivalLocked(characterID int64) {
	delete(match.revivals, characterID)
}

/*
================
battleArenaReviveDue

The match tick's revival step: every due fighter still standing dead in
the match's layer revives at their gate, through the camp revival. The
frames go to the fighter and to the peers who see them.
================
*/
func (rt *Runtime) battleArenaReviveDue(match *battleArenaMatch, nowMs int64) []simulation.DivisionFrames {
	var out []simulation.DivisionFrames
	for _, id := range match.dueRevivals(nowMs) {
		out = append(out, rt.battleArenaReviveOne(match, id, nowMs)...)
	}
	return out
}

/*
================
battleArenaReviveOne

One due fighter, under the division door. Nothing happens unless the
fighter still stands dead in this match's admitted layer and the match
still names their gate: the request never falls through to a town
revival.
================
*/
func (rt *Runtime) battleArenaReviveOne(match *battleArenaMatch, characterID, nowMs int64) []simulation.DivisionFrames {
	match.mu.Lock()
	p := match.participants[characterID]
	var name string
	if p != nil {
		name = p.fighter.Name
	}
	match.mu.Unlock()
	if name == "" {
		return nil
	}
	unlock := rt.lockDivision(match.division)
	defer unlock()
	c := rt.findCharacter(match.division, name)
	if c == nil || c.ID != characterID || rt.battleArenaResidentMatch(match.division, c) != match {
		return nil
	}
	alive := true
	rt.deps.Read(match.division, func() { alive = enterworld.CharacterAlive(c) })
	if alive {
		return nil
	}
	if _, ok := match.campRebirthPoint(characterID, nowMs); !ok {
		return nil
	}
	result := rt.handleRebirthInDoor(match.division, c, wire.RebirthAtSpecifiedPoint, false)
	return campRevivalFrames(match.division, c.ID, enterworld.ObjectIDForCharacter(c), result)
}

/*
================
campRevivalFrames

Both arena queues send the scene to the revived player and the
correction only to nearby peers.
================
*/
func campRevivalFrames(division string, characterID int64, gid uint32, result OpResult) []simulation.DivisionFrames {
	var out []simulation.DivisionFrames
	if len(result.Frames) > 0 {
		out = append(out, simulation.DivisionFrames{
			DivisionID: division, OnlyCharacterID: characterID, Frames: simFrames(result.Frames),
		})
	}
	if len(result.Broadcast) > 0 {
		out = append(out, simulation.DivisionFrames{
			DivisionID: division, SourceGID: gid,
			ExceptCharacterID: characterID, Frames: simFrames(result.Broadcast),
		})
	}
	return out
}

/*
================
battleArenaOnline

Whether a fighter still has a live scene in the match's layer: a
logged-out fighter has none. The reference server drops a queued
fighter whose object is gone; a relog makes a new object, so the queue
never revives across it. The caller holds the division door.
================
*/
func (rt *Runtime) battleArenaOnline(match *battleArenaMatch, c *enterworld.Character) bool {
	if c == nil || instance.ID(domain.CharacterWorldInstance(c)) != match.lease.ID {
		return false
	}
	admitted, ok := rt.EntryPopulationLease(match.division, c.Name)
	return ok && admitted == match.lease
}
