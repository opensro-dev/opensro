/*
===========================================================================

siege_object_attack.go - who may strike a siege object, a flag, an ally

The reference server judges a player's attack on a fortress siege object
(the guards, tablet monsters and flags of monster.SiegeGuildID) in three
places, read in its disassembly for #5328 (which holds the addresses):

  - the attacker's own target check during the war: a siege object of
    the attacker's own guild or union refuses 0x303C, a flag hit by
    anything but the weapon's basic attack refuses 0x3006, and a player
    of the attacker's own guild or union refuses 0x303C;
  - the siege object's own target check: during the war a PC of the
    owner guild or its union refuses 0x303C and a PC failing the
    terrain/line-of-sight check refuses 0x3042 (a flag excepted); outside
    the war an ownerless object refuses 0x3043, the owner's own guild or
    union refuses 0x3042, a murderer or a guild at guild war with the
    owner is admitted, and anyone else refuses 0x3043;
  - its hit: a flag takes damage only from a PC's basic attack.

The port splits the same three ways: monsterTargetRefusal carries the
object's check (it is also the area selector's per-candidate validation,
so an area never splashes a protected siege object), the cast admission
beside the structure check carries the flag's basic-attack rule, and
planCreatureMonsterImpacts carries the hit rule, so neither a companion
nor a credited pulse can damage a flag. fortressAllyRefusal below is the
PC half of the attacker's check, asked by playerAttackRefusal.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// The fortress war's attack refusals (the reference server's two target
// checks; the v1.150 client names 0x303C
// UIIT_MSG_FORT_BATTLE_ERR_CANT_ATTACK_ALLYGUILD).
const (
	// siegeAllyRefused: a target of the attacker's own guild or union
	// during the war (a siege object, or a player in a fortress world).
	siegeAllyRefused uint16 = 0x303c
	// siegeObjectTerrainRefused: the attacker fails the siege object's
	// terrain/line-of-sight check during the war (a flag excepted).
	siegeObjectTerrainRefused uint16 = 0x3042
	// siegeObjectOwnSideRefused: the owner's own guild or union striking
	// its standing siege object outside the war.
	siegeObjectOwnSideRefused uint16 = 0x3042
	// siegeObjectStrangerRefused: an ownerless siege object, or a player
	// with no title to strike an owned one, outside the war.
	siegeObjectStrangerRefused uint16 = 0x3043
	// siegeFlagSkillRefused: a flag struck by anything but the weapon's
	// basic attack during the war (the structures' 0x3006 twin).
	siegeFlagSkillRefused uint16 = 0x3006
)

/*
================
siegeObjectTarget

A siege object a player may strike at: a guard-band monster (the guards
and flags of monster.SiegeGuardTidGate) or any monster a siege summon
owns (SiegeGuildID). Structures answer to structureAttackRefusal, never
to this.
================
*/
func siegeObjectTarget(target monster.Instance) bool {
	return !target.Ref.Structure &&
		(target.SiegeGuildID != 0 || monster.SiegeGuardTidGate(target.Ref.TidWord))
}

/*
================
siegeObjectRefusal

The siege object's own target check for a player attacking target; 0
admits. During the war only the owner's side and a failed line of sight
refuse; outside it the ownerless and the unentitled refuse, each with
its own code. monsterTargetRefusal asks this for direct attacks and for
every area candidate alike.
================
*/
func (rt *Runtime) siegeObjectRefusal(division string, attacker *enterworld.Character, target monster.Instance, now int64) uint16 {
	if !siegeObjectTarget(target) {
		return 0
	}
	owner := int64(target.SiegeGuildID)
	var guild int64
	if attacker.GuildID != nil {
		guild = *attacker.GuildID
	}
	sameSide := rt.sameGuildOrUnion(division, owner, guild)
	if rt.Fortresses != nil && rt.Fortresses.WarActive(division) {
		if sameSide {
			return siegeAllyRefused
		}
		if !monster.SiegeFlag(target.Ref) && rt.siegeLineBlocked(division, attacker, target, now) {
			return siegeObjectTerrainRefused
		}
		return 0
	}
	if owner == 0 {
		return siegeObjectStrangerRefused
	}
	if sameSide {
		return siegeObjectOwnSideRefused
	}
	if murderer(attacker) {
		return 0
	}
	if guild != 0 && rt.GuildWars != nil {
		if _, atWar := rt.GuildWars.Find(division, owner, guild); atWar {
			return 0
		}
	}
	return siegeObjectStrangerRefused
}

/*
================
siegeLineBlocked

The terrain/line-of-sight half of the siege object's war check: the
attacker's line to the object, through the same query the repair check
uses (fortress_repair.go). No query composed means no refusal.
================
*/
func (rt *Runtime) siegeLineBlocked(division string, attacker *enterworld.Character, target monster.Instance, now int64) bool {
	if rt.LineOfSight == nil {
		return false
	}
	from, nav := rt.liveNav(simulation.WorldKey(division, attacker.Name), attacker, now)
	return !rt.LineOfSight(from, nav, rt.monsterSpawn(division, target.Gid, now))
}

/*
================
basicAttackRow

Whether skillID is the character's weapon basic attack, the one strike
a flag and a structure accept.
================
*/
func (rt *Runtime) basicAttackRow(attacker *enterworld.Character, skillID uint32) bool {
	basic, _, why := rt.resolveBasicAttack(attacker)
	return why == "" && basic.ID == skillID
}

/*
================
siegeFlagSkillRefusal

The attacker's flag rule for a cast aimed at a flag: during the
war anything but the weapon's basic attack refuses 0x3006. Outside the
war the cast is admitted and the hit rule below takes the damage.
================
*/
func (rt *Runtime) siegeFlagSkillRefusal(division string, attacker *enterworld.Character, target monster.Instance, skillID uint32) uint16 {
	if !monster.SiegeFlag(target.Ref) {
		return 0
	}
	if rt.Fortresses == nil || !rt.Fortresses.WarActive(division) {
		return 0
	}
	if rt.basicAttackRow(attacker, skillID) {
		return 0
	}
	return siegeFlagSkillRefused
}

/*
================
siegeFlagImpactRefused

The hit rule at the damage planner: a flag takes damage only
from a player's own basic attack, so a companion's, a creature's or a
credited hit on a flag plans nothing. Beside monsterImpactRefused in
planCreatureMonsterImpacts, and mirrored in the area selector so a
refused flag costs no target slot.
================
*/
func (rt *Runtime) siegeFlagImpactRefused(caster monsterImpactCaster, skill enterworld.SkillRow, target monster.Instance) bool {
	if !monster.SiegeFlag(target.Ref) {
		return false
	}
	if caster.character == nil {
		return true
	}
	return !rt.basicAttackRow(caster.character, skill.ID)
}

/*
================
fortressAllyRefusal

The attacker's own target check for a player target: during a fortress
war, in a fortress world, a player of the caster's own guild or union
refuses 0x303C instead of falling through to the neutral refusals.
playerAttackRefusal asks this only for a direct attack; an area spares
an ally silently, as it spares every neutral.
================
*/
func (rt *Runtime) fortressAllyRefusal(division string, caster, target *enterworld.Character) uint16 {
	if rt.Fortresses == nil || !rt.Fortresses.WarActive(division) {
		return 0
	}
	world, found := instance.Lookup(instance.ID(domain.CharacterWorldInstance(caster)).Definition())
	if !found || !world.Siege() {
		return 0
	}
	if caster.GuildID == nil || target.GuildID == nil {
		return 0
	}
	if rt.sameGuildOrUnion(division, *caster.GuildID, *target.GuildID) {
		return siegeAllyRefused
	}
	return 0
}
