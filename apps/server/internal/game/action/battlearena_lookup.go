/*
===========================================================================

battlearena_lookup.go - which Battle Arena match a fighter stands in

The lookups the request lanes ask (the match a character is entered in,
the camp match they revive in) and the camp seams the revival reads.
Split from battlearena_match.go unchanged.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
)

/*
================
battleArenaMatchOf

The running match a character stands in as an entered participant, or
nil.
================
*/
func (rt *Runtime) battleArenaMatchOf(division string, character *enterworld.Character) *battleArenaMatch {
	if rt.battleArena == nil || character == nil {
		return nil
	}
	rt.battleArena.matches.mu.Lock()
	matches := append([]*battleArenaMatch(nil), rt.battleArena.matches.list...)
	rt.battleArena.matches.mu.Unlock()
	for _, match := range matches {
		if match.division != division {
			continue
		}
		match.mu.Lock()
		p := match.participants[character.ID]
		in := p != nil && p.entered
		match.mu.Unlock()
		if in {
			return match
		}
	}
	return nil
}

/*
================
battleArenaResidentMatch

The camp match a character revives in: an entered participant standing
in the match's own admitted layer. The caller holds the division door.
================
*/
func (rt *Runtime) battleArenaResidentMatch(division string, character *enterworld.Character) *battleArenaMatch {
	match := rt.battleArenaMatchOf(division, character)
	if match == nil || instance.ID(domain.CharacterWorldInstance(character)) != match.lease.ID {
		return nil
	}
	admitted, ok := rt.EntryPopulationLease(division, character.Name)
	if !ok || admitted != match.lease {
		return nil
	}
	return match
}

/*
================
battleArenaMatch.campRebirthPoint

A fallen participant's revival: their side's gate in the match's layer,
until the revivals stop. Only the revival queue revives an arena
fighter (battlearena_revival.go): the request itself never reaches
rebirth.go's choice, so no town revival follows the stop either.
================
*/
func (match *battleArenaMatch) campRebirthPoint(characterID, nowMs int64) (travelPoint, bool) {
	match.mu.Lock()
	defer match.mu.Unlock()
	p := match.participants[characterID]
	if p == nil || !p.entered || match.closeMs != 0 || nowMs >= match.stopRevivalMs {
		return travelPoint{}, false
	}
	return travelPoint{spawn: battleArenaGateSpawn(match.world, p.side), world: match.lease.ID}, true
}

/*
================
battleArenaMatch.campLease
================
*/
func (match *battleArenaMatch) campLease() instance.Lease {
	return match.lease
}

/*
================
battleArenaMatch.campSceneFrames

A revived participant's re-entry: the arena set, the match
state (the time left, which re-arms the timer plate) and then the current
scores. The arena set clears the client's rank window and the paced score
update only goes out on the next change, so without the scores frame the
re-entered client held an empty rank list (and, under the Flag rule, no
team counter) until someone scored again.
================
*/
func (match *battleArenaMatch) campSceneFrames(rt *Runtime, _, nowMs int64) []wire.Frame {
	match.mu.Lock()
	defer match.mu.Unlock()
	mode, rule := uint8(match.plan.Mode), uint8(match.plan.Rule)
	frames := []wire.Frame{
		{Opcode: wire.OpBattleArenaNotice, Payload: wire.EncodeBattleArenaArm(mode, rule)},
		{Opcode: wire.OpBattleArenaNotice, Payload: wire.EncodeBattleArenaSync(uint32(match.clockEndsMs), uint32(nowMs), mode, rule)},
		{Opcode: wire.OpBattleArenaNotice, Payload: match.scoresFrameLocked()},
	}
	return frames
}
