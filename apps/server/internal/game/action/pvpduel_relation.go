/*
===========================================================================

pvpduel_relation.go - the ranked duel's rules for everyone else

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go). While a fighter's match
runs:

	- opponents are enemies during a round and untouchable during the
	  countdown, the reset and the verdict; teammates are allies;
	- nobody outside the match can hit, heal or buff a fighter, and a
	  fighter can do none of it to them;
	- no monster sees a fighter: none acquires, chases, strikes or
	  splashes them until they go home (PlayerSealedFromMonsters), so a
	  wandering monster never decides a round;
	- a fighter's death is a team death (pk.DeathTeam, as the Battle
	  Arena's: no EXP loss, no drop, no murder, no PK point);
	- a fighter's own rebirth request is consumed: the match stands the
	  dead up at the reset;
	- the same rules hold for basic attacks, companion strikes and area
	  spill, which only pass the native attack validation
	  (playerAttackRefusal): opponents in a round are admitted ahead of
	  regions, aggression and PK limits, so a no-battle patch inside the
	  fight's radius is no hiding place and a fighter at the PK cap can
	  still fight;
	- each side wears an event team (pvpDuelTeam), so the client admits
	  the attack on an opponent and names the sides;
	- the return and reverse return scrolls are refused;
	- a spectator (pvpduel_watch.go) is sealed from every player and
	  every monster, and refused the scrolls too;
	- a logout forfeits the match for the leaver's side and saves the
	  leaver at home, so the next login starts where the match began.

The server's stop voids every match (no Elo moves) and lets the logout
hook save each fighter at home. A crash saves fighters where they stood
on the field: a field spot, never a closed place.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// The native attack validation's answers the duel gives: a teammate
// refuses as a party member does, anything across the duel's edge (or
// an opponent outside a round) as an untouchable body.
const (
	pvpDuelAllyRefusal   uint16 = 0x3022
	pvpDuelSealedRefusal uint16 = 0x3020
)

// pvpDuelRelation is two players' relation under the duel's rules.
type pvpDuelRelation uint8

const (
	// pvpDuelUnrelated: neither fights in a match; the open field's
	// rules apply.
	pvpDuelUnrelated pvpDuelRelation = iota
	// pvpDuelEnemies: opponents during a round.
	pvpDuelEnemies
	// pvpDuelAllies: teammates.
	pvpDuelAllies
	// pvpDuelSealed: nothing passes between them.
	pvpDuelSealed
)

/*
================
pvpDuelEvent::matchOf

The running match a character fights in and its seat there, or nil:
a fighter who left (logout) fights in nothing. The caller holds mu.
================
*/
func (event *pvpDuelEvent) matchOf(c *enterworld.Character) (*pvpDuelMatch, *pvpDuelFighter) {
	if c == nil {
		return nil, nil
	}
	match := event.fighting[c.ID]
	if match == nil {
		return nil, nil
	}
	for _, f := range match.fighters {
		if f.id == c.ID && !f.gone {
			return match, f
		}
	}
	return nil, nil
}

/*
================
pvpDuelRelationOf
================
*/
func (rt *Runtime) pvpDuelRelationOf(a, b *enterworld.Character) pvpDuelRelation {
	event := rt.pvpDuel
	if event == nil || a == nil || b == nil {
		return pvpDuelUnrelated
	}
	event.mu.Lock()
	defer event.mu.Unlock()
	ma, fa := event.matchOf(a)
	mb, fb := event.matchOf(b)
	switch {
	case event.watchers[a.ID] != nil || event.watchers[b.ID] != nil:
		// A spectator reaches nobody and nobody reaches them.
		return pvpDuelSealed
	case ma == nil && mb == nil:
		return pvpDuelUnrelated
	case ma != mb:
		return pvpDuelSealed
	case fa.side == fb.side:
		return pvpDuelAllies
	case ma.phase == wire.PvpDuelPhaseFight:
		return pvpDuelEnemies
	}
	return pvpDuelSealed
}

/*
================
pvpDuelAttackRefusal

The duel's answer for the native attack validation, and whether it
decided: false when neither player fights in a match.
================
*/
func (rt *Runtime) pvpDuelAttackRefusal(caster, target *enterworld.Character) (uint16, bool) {
	switch rt.pvpDuelRelationOf(caster, target) {
	case pvpDuelEnemies:
		return 0, true
	case pvpDuelAllies:
		return pvpDuelAllyRefusal, true
	case pvpDuelSealed:
		return pvpDuelSealedRefusal, true
	}
	return 0, false
}

/*
================
pvpDuelHolds

Whether the character is in a match, its verdict included: the duel
stands its fallen up until the trip home (rebirth.go).
================
*/
func (rt *Runtime) pvpDuelHolds(c *enterworld.Character) bool {
	event := rt.pvpDuel
	if event == nil {
		return false
	}
	event.mu.Lock()
	defer event.mu.Unlock()
	match, _ := event.matchOf(c)
	return match != nil
}

/*
================
pvpDuelFighting

Whether the character fights in a match that has no verdict yet.
================
*/
func (rt *Runtime) pvpDuelFighting(c *enterworld.Character) bool {
	event := rt.pvpDuel
	if event == nil {
		return false
	}
	event.mu.Lock()
	defer event.mu.Unlock()
	match, _ := event.matchOf(c)
	return match != nil && match.phase != wire.PvpDuelPhaseOver
}

/*
================
PlayerSealedFromMonsters

Whether a player fights in a match, verdict included, so the monsters
leave them be (the monster leg, area victims and attack commands ask).
Asked for every player at every monster leg: the switch off or no
match running answers before the character lookup.
================
*/
func (rt *Runtime) PlayerSealedFromMonsters(division string, playerGID uint32) bool {
	event := rt.pvpDuel
	if event == nil {
		return false
	}
	event.mu.Lock()
	idle := len(event.fighting) == 0 && len(event.watchers) == 0
	event.mu.Unlock()
	if idle {
		return false
	}
	c := rt.findCharacterByGid(division, playerGID)
	if c == nil {
		return false
	}
	event.mu.Lock()
	defer event.mu.Unlock()
	match, _ := event.matchOf(c)
	return match != nil || event.watchers[c.ID] != nil
}

/*
================
pvpDuelRebirthRequest

Consumes a fighter's own rebirth request while the match has no
verdict: the reset stands them up where they fell.
================
*/
func (rt *Runtime) pvpDuelRebirthRequest(c *enterworld.Character) (OpResult, bool) {
	if !rt.pvpDuelFighting(c) {
		return OpResult{}, false
	}
	return pvpDuelRefusal(wire.PvpDuelRefuseEscape), true
}

/*
================
pvpDuelEscapeRefused

The return cast's refusal inside a match: the arena's return code,
which the v1.150 client does not word, and the duel's own notice.
================
*/
func (rt *Runtime) pvpDuelEscapeRefused(c *enterworld.Character, result *OpResult) bool {
	if !rt.pvpDuelFighting(c) && !rt.pvpDuelWatching(c) {
		return false
	}
	*result = itemUseFailure(errCodeArenaReturn)
	result.Frames = append(result.Frames, pvpDuelFrame(wire.EncodePvpDuelRefusal(wire.PvpDuelRefuseEscape)))
	return true
}

/*
================
pvpDuelLogoutLeave

The logout hook. A queued character's entry leaves the queue (the
partner hears it). A fighter is saved at home and, unless the server is
stopping, leaves the match. Only a started fight can be forfeited.
================
*/
func (rt *Runtime) pvpDuelLogoutLeave(division, name string) {
	event := rt.pvpDuel
	c := rt.findCharacter(division, name)
	if event == nil || c == nil {
		return
	}
	for _, seat := range rt.pvpDuelUnqueue(division, c.ID) {
		if seat.id != c.ID {
			rt.pvpDuelPush(seat.division, seat.name, pvpDuelFrame(wire.EncodePvpDuelRefusal(wire.PvpDuelRefusePartner)), rt.pvpDuelStatusFrame(seat.division, seat.id))
		}
	}
	rt.pvpDuelWatcherLogout(c)
	event.mu.Lock()
	event.forgetAsks(c.ID)
	event.forgetListener(c.ID)
	delete(event.readyAware, c.ID)
	match, f := event.matchOf(c)
	if f != nil {
		f.gone = true
	}
	event.mu.Unlock()
	if f == nil {
		return
	}
	home := simulation.SeedWorldState(c)
	home.Spawn = f.home
	rt.deps.Update(c, "pvp-duel-logout-home", func() bool {
		writeBackWorld(c, home)
		c.EventMembership = nil
		return true
	})
	if !event.draining.Load() {
		rt.pvpDuelStopEarly(match, 1-f.side, "logout", rt.Now().UnixMilli())
	}
}

/*
================
ShutdownPvpDuel

The server's stop, before the sessions drain: no tick, request or
verdict runs after it, so every running match is void and each
fighter's logout saves them at home. Safe with the switch off, and
when called again.
================
*/
func (rt *Runtime) ShutdownPvpDuel() {
	if rt.pvpDuel != nil {
		rt.pvpDuel.draining.Store(true)
	}
}
