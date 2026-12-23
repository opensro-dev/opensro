/*
===========================================================================

kill_door.go - the characters a monster kill's door names

A kill's rewards commit inside one store door. For every character the
door names, the store counts its items twice, moves its commit revision
(which retires its cached appearance and pet rows) and compares the whole
record at the next commit. The door used to name every online player, so
each kill, and each tick of a burn, cost the shard its whole population:
at 215 players the live server compared 194 unchanged records a tick
(#4587).

Only these can change, and the door names them all:

  - who struck, and the players and COS owners an area hit;
  - every actor credited with damage, on the target and on a linked body;
  - every member of those actors' parties, and of a party in an Enraged
    unique's ledger;
  - the owner of the Sook-ok arena the monster died in.

A character changed but not named is saved late or never, so a new reward
that pays anybody else must add them here. kill_door_test.go runs the
settlement under doorWatch, which fails on such a change.

The roster's reads still see the whole division: only the door narrows.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
killDoor

held are the characters the hit itself changes. targets are the monsters
that may die. credits are the actors this hit adds to a target's damage
rows when they are not held: a burn's sources.
================
*/
type killDoor struct {
	held    []*enterworld.Character
	targets []uint32
	credits []uint32
}

/*
================
killDoorNames

The characters named so far, each once, in the order they were found.
================
*/
type killDoorNames struct {
	roster  rewardRoster
	seen    map[*enterworld.Character]bool
	parties map[*RewardParty]bool
	out     []*enterworld.Character
}

/*
================
killDoorNames.add
================
*/
func (n *killDoorNames) add(c *enterworld.Character) {
	if c == nil || n.seen[c] {
		return
	}
	n.seen[c] = true
	n.out = append(n.out, c)
}

/*
================
killDoorNames.addParty
================
*/
func (n *killDoorNames) addParty(party *RewardParty) {
	if party == nil || n.parties[party] {
		return
	}
	n.parties[party] = true
	for _, gid := range party.Members {
		n.add(n.roster.actors[gid].character)
	}
}

/*
================
killDoorNames.addActor

A credited actor and its party. One absent from the roster is paid
nothing, so it is not named.
================
*/
func (n *killDoorNames) addActor(gid uint32) {
	actor := n.roster.actors[gid]
	n.add(actor.character)
	n.addParty(actor.party)
}

/*
================
Runtime.killRoster

The reward roster of a hit that can kill, its door narrowed to the
characters the kill can change. The caller holds the division operation
lock and no character door. A contribution that lands before the commit
moves the target's HP, and the commit then refuses.
================
*/
func (rt *Runtime) killRoster(division string, actor *enterworld.Character, door killDoor, now int64) rewardRoster {
	roster := rt.monsterRewardRoster(division, actor, now)
	roster.characters = rt.killDoorCharacters(roster, door)
	return roster
}

/*
================
Runtime.killDoorCharacters
================
*/
func (rt *Runtime) killDoorCharacters(roster rewardRoster, door killDoor) []*enterworld.Character {
	names := killDoorNames{roster: roster, seen: map[*enterworld.Character]bool{}, parties: map[*RewardParty]bool{}}
	for _, c := range door.held {
		if c == nil {
			continue
		}
		names.add(c)
		names.addActor(enterworld.ObjectIDForCharacter(c))
	}
	for _, gid := range door.credits {
		names.addActor(gid)
	}
	for _, target := range door.targets {
		credits := rt.Monsters.KillCredits(roster.division, target)
		for _, gid := range credits.GIDs {
			names.addActor(gid)
		}
		names.addLedgerParties(credits.Parties)
		names.add(rt.arenaOwner(roster.division, credits))
	}
	return names.out
}

/*
================
killDoorNames.addLedgerParties
================
*/
func (n *killDoorNames) addLedgerParties(keys []uint64) {
	if len(keys) == 0 {
		return
	}
	parties := partiesByKey(n.roster)
	for _, key := range keys {
		n.addParty(parties[key])
	}
}

/*
================
Runtime.arenaOwner

The owner of the Sook-ok arena the target stands in: its kills count on
the owner's chest record, whoever strikes.
================
*/
func (rt *Runtime) arenaOwner(division string, credits simulation.KillCredits) *enterworld.Character {
	arena := rt.sookPopulation(division, credits.Population)
	if arena == nil {
		return nil
	}
	return rt.findCharacter(division, arena.name)
}

/*
================
Runtime.areaKillRoster

An area strike's roster and door. No monster victim can die: the caster,
the player victims and the COS owners, and no roster (#2030).
================
*/
func (rt *Runtime) areaKillRoster(division string, caster *enterworld.Character, plan *areaStrikePlan, now int64) rewardRoster {
	door := killDoor{held: areaDoorCharacters(caster, plan)}
	for _, sequence := range plan.sequences {
		if areaSequenceCanKill(sequence) {
			door.targets = append(door.targets, sequence[0].GID)
		}
	}
	if len(door.targets) == 0 {
		return rewardRoster{division: division, characters: door.held}
	}
	return rt.killRoster(division, caster, door, now)
}
