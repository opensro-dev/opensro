/*
===========================================================================

battlearena_attack.go - the Battle Arena's attack check and relation

Port of the reference game server's arena attack rules for #3910
(SRO_BATTLE_ARENA). Every object entering a world takes that world's
context controller, a player, a monster and a COS alike, and a Score or
Flag arena world's controller answers every attack permission (a
player's or a COS's, on a player, a monster or a COS) with one check,
in this order:

 1. the target's world holds a match in play (begun, strictly later
    than its start plus the 15 s countdown, and no verdict yet), else
    battleArenaOutOfPlayRefusal;
 2. the attacker (the COS itself when a COS strikes) in body mode 2,
    or the target (a COS target's own mode) in body modes 2-4,
    refuses 0x3020;
 3. a blocked line refuses 0x3010 (the port's skill admission owns
    that test for every world);
 4. a non-monster NPC target refuses 0x3006;
 5. a monster on either side is an enemy; two players (a COS stands
    for its owner) are enemies only on opposite sides, else 0x3006.

None of the open field's tests run there: party, region, aggression,
capes, caravan, guild war, jobs, the area's control flags, the level
floor, the PK limits, a companion's free-battle team or job bandits.
Once a match has begun its world's relation (the one the skills, the
area selection and the hostile registration read) is the same side
test, so a hit makes nobody an aggressor, and a kill by an opponent or
a monster is a team death: no EXP, SP or item loss, no murder, no PK
point (pkdeath.go).

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// battleArenaTeammateRefusal answers an attack on someone of the
// attacker's own side, or on anyone outside the match.
const battleArenaTeammateRefusal uint16 = 0x3006

// battleArenaBodyRefusal answers an untouchable attacker or a protected
// target, as in the open field.
const battleArenaBodyRefusal uint16 = 0x3020

/*
================
battleArenaAttackBody

The body-mode test of the arena check: an untouchable attacker, or a
target in body modes 2 through 4.
================
*/
func battleArenaAttackBody(attackerBody, targetBody uint8) bool {
	return attackerBody == untouchableBodyStatus ||
		targetBody >= mercenaryBodyProtectedFirst && targetBody <= mercenaryBodyProtectedLast
}

/*
================
battleArenaAttackRefusal

The arena check for a player target, or a COS target standing for its
owner (targetBody is then the COS's own mode). arena reports whether
the attacker stands in an arena world, in which case code is the whole
answer and the open-field chain must not run.
================
*/
func (rt *Runtime) battleArenaAttackRefusal(division string, attacker *enterworld.Character, attackerBody uint8,
	target *enterworld.Character, targetBody uint8, now int64) (code uint16, arena bool) {
	if enemy, _, arena := rt.styriaRelation(division, attacker, target, now); arena {
		if battleArenaAttackBody(attackerBody, targetBody) {
			return battleArenaBodyRefusal, true
		}
		if !enemy {
			return battleArenaTeammateRefusal, true
		}
		return 0, true
	}
	if rt.battleArena == nil || !battleArenaWorld(attacker) {
		return 0, false
	}
	if rt.battleArenaOutOfPlay(division, target, now) {
		return battleArenaOutOfPlayRefusal, true
	}
	if battleArenaAttackBody(attackerBody, targetBody) {
		return battleArenaBodyRefusal, true
	}
	if !rt.battleArenaHostile(division, attacker, target) {
		return battleArenaTeammateRefusal, true
	}
	return 0, true
}

/*
================
battleArenaMonsterRefusal

The arena check for a monster target, attackerBody being the striking
object's own body mode (the player's, or the companion's when a COS
strikes). The monster stands in the attacker's layer (the check asks
both to share one world), so the play gate reads the attacker's match;
a monster is always an enemy, and no job-bandit test runs.
================
*/
func (rt *Runtime) battleArenaMonsterRefusal(division string, attacker *enterworld.Character, attackerBody uint8,
	target monster.Instance, now int64) (code uint16, arena bool) {
	if rt.battleArena == nil || !battleArenaWorld(attacker) {
		return 0, false
	}
	if rt.battleArenaOutOfPlay(division, attacker, now) {
		return battleArenaOutOfPlayRefusal, true
	}
	if battleArenaAttackBody(attackerBody, target.BodyStatus) {
		return battleArenaBodyRefusal, true
	}
	return 0, true
}

/*
================
battleArenaMonsterAttackRefused

The arena check with a monster as the attacker, on a player or a COS
target (targetBody the target's own mode, a COS's own for a COS). A
monster takes its world's context controller as every object does,
and a monster's attack permission is the same character check, so in
an arena world no monster strikes a fighter or a companion while the
target's match is not in play (the countdown, the verdict to the
close), a monster in body mode 2 strikes nobody and a target in modes
2-4 is not struck. A monster and a player (or a COS) are always
enemies, so no side test runs. The reference server asks it at the
skill command's target validation and again at every hit the skill
lands (an area victim's too), so a cast begun in play does not land
after the verdict; the AI's target choice does not ask it.
================
*/
func (rt *Runtime) battleArenaMonsterAttackRefused(division string, attacker monster.Instance, target *enterworld.Character,
	targetBody uint8, now int64) bool {
	if rt.battleArena == nil || !battleArenaWorld(target) {
		return false
	}
	if rt.battleArenaOutOfPlay(division, target, now) {
		return true
	}
	return battleArenaAttackBody(attacker.BodyStatus, targetBody)
}

/*
================
battleArenaMonsterWorld

Whether the monster gid stands in a Battle Arena world. The arena's
team test calls two monsters no enemies, so in such a world a monster
never strikes another one (a Temptation fight included).
================
*/
func (rt *Runtime) battleArenaMonsterWorld(division string, gid uint32) bool {
	if rt.battleArena == nil || rt.Monsters == nil {
		return false
	}
	lease, ok := rt.Monsters.ObjectPopulation(division, gid)
	return ok && simulation.BattleArenaInstance(uint32(lease.ID))
}

/*
================
companionMonsterRefusal

The attack validation of a companion's strike on a monster. Every
object entering a world takes that world's context controller, a COS
too, so in an arena world a companion's attack is the arena check with
the COS as the attacker: its own body mode, not its owner's. Elsewhere
it is validated through its owner (monsterTargetRefusal, #2080).
================
*/
func (rt *Runtime) companionMonsterRefusal(division string, owner *enterworld.Character, pet *enterworld.CharacterCOS,
	target monster.Instance, now int64) uint16 {
	if pet != nil {
		if code, arena := rt.battleArenaMonsterRefusal(division, owner, pet.NativeBodyStatus, target, now); arena {
			return code
		}
	}
	if ref, found := rt.cosReferenceVerdict(pet); found && siegeEngineRef(ref) {
		return rt.siegeEngineRefusal(division, owner, ref, target)
	}
	// No other companion strikes a fortress structure (structure_attack.go).
	if target.Ref.Structure {
		return structureRefusedCompanion
	}
	return rt.monsterTargetRefusal(division, owner, target, now)
}

/*
================
battleArenaCompanionRefusal

The arena check for a companion attacking a player or a COS. The COS is
the attacker (its own body mode), the target's body mode is the COS's
own when it is one (a rider's mount included), and the side test reads
the COS's owner against the target's owner. arena false: not an arena
world, and the open-field companion chain applies (the owner's
free-battle team, then the owner's attack validation).
================
*/
func (rt *Runtime) battleArenaCompanionRefusal(division string, owner *enterworld.Character, pet *enterworld.CharacterCOS,
	target petCombatTarget, now int64) (code uint16, arena bool) {
	if pet == nil || target.snapshot == nil {
		return 0, false
	}
	targetBody := target.snapshot.NativeBodyStatus
	if target.cos != nil {
		targetBody = target.cos.NativeBodyStatus
	}
	return rt.battleArenaAttackRefusal(division, owner, pet.NativeBodyStatus, target.snapshot, targetBody, now)
}

/*
================
battleArenaBegun

Whether c stands in an arena world whose match has begun (strictly
later than its start plus the 15 s countdown). Unlike the attack
check's play gate it has no verdict test: the relation and the kill
classification read the begin alone.
================
*/
func (rt *Runtime) battleArenaBegun(division string, c *enterworld.Character) bool {
	if rt.battleArena == nil || !battleArenaWorld(c) {
		return false
	}
	match := rt.battleArenaLayerMatch(division, c)
	if match == nil {
		return false
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	return rt.Now().UnixMilli() > match.beginMs
}

/*
================
battleArenaRelation

The relation of two players once a's world holds a match that has
begun: arena reports that the arena relation applies, hostile that
they stand on opposite sides. The relation has no verdict test (only
the begin), and before the begin the open-field relation applies.
================
*/
func (rt *Runtime) battleArenaRelation(division string, a, b *enterworld.Character) (hostile, arena bool) {
	if !rt.battleArenaBegun(division, a) {
		return false, false
	}
	return rt.battleArenaHostile(division, a, b), true
}

/*
================
battleArenaTeamKill

Whether a death is an arena kill, which the reference server classes
as a team death (pk.DeathTeam: no EXP or SP loss, no drop, no murder,
no PK point), ahead of the open-field PK ladder: the victim's world
holds a begun match and the killer is a monster, or a player (a
companion's blow names its owner) on the other side. A teammate's kill
falls through to the open-field ladder, as natively.
================
*/
func (rt *Runtime) battleArenaTeamKill(division string, victim *enterworld.Character, killer deathKiller) bool {
	if killer.monster == nil && killer.player == nil {
		return false
	}
	if !rt.battleArenaBegun(division, victim) {
		return false
	}
	return killer.monster != nil || rt.battleArenaHostile(division, victim, killer.player)
}
