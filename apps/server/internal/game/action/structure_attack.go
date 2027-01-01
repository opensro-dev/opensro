/*
===========================================================================

structure_attack.go - who may strike a fortress structure, and when

A structure answers to players, and to a siege engine's own prey
(siege_engine.go, later-native). The reference server refuses a COS
(a pet, a guild soldier, a ridden vehicle) every structure with 0x3045, war
or peace, and the structure's own damage entry takes a hit only from a
player's basic weapon attack (structureImpactRefused).

The reference server's attack-target check answers for a player attacking a
CICATStruct (TypeID band 0x2C6):

  - outside a fortress war never: 0x3041
  - with anything but the weapon's basic attack: 0x3006
  - a headquarters (TID4 5) of the attacker's own guild or union: 0x303E
    (its camp row names the guild or union, #5328)
  - another structure of the guild that holds its fortress: 0x303F

The reference server also refuses an open gate, 0x3042: past the headquarters branch,
it asks the target whether it is a gate (vfunc +0x3EC) and
then for its state word (+0x654); a nonzero word (a pulley opened
it, fortress_gates.go) refuses every attacker, and a shut gate skips the
own-structure test. (Its other 0x3042 answers follow a missing guild
record, and a failed region line query.)

and for the fort stone, while guard towers stand 0x3040 and during the
countdown after the last falls 0x3046 (the fortress authority's
capture.go).

INFERENCE: the guild-owner tests read the attacker's side through
the attacker's fortress or arena context, so the owner's allies are refused the
owner's structures as its members are (fortress_allies.go).

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
)

const (
	structureRefusedOutsideWar   uint16 = 0x3041
	structureRefusedSkill        uint16 = 0x3006
	structureRefusedOwnHQ        uint16 = 0x303e
	structureRefusedOwnStructure uint16 = 0x303f
	structureRefusedOpenGate     uint16 = 0x3042
	structureRefusedCompanion    uint16 = 0x3045

	// TypeID4 of the CICATStruct band (the fort stone, gate
	// and headquarters tests).
	structureKindGate         uint8 = 3
	structureKindHeadquarters uint8 = 5
)

/*
================
structureAttackRefusal

The reference server's structure branch for skill `skillID` aimed at target; 0
admits. A structure in a world no fortress owns keeps only the war and
basic-attack tests, as the reference server skips the owner tests without a record;
the fort stone answers to its capture guards first.
================
*/
func (rt *Runtime) structureAttackRefusal(division string, attacker *enterworld.Character, target monster.Instance, skillID uint32, nowMs int64) uint16 {
	if !rt.Fortresses.WarActive(division) {
		return structureRefusedOutsideWar
	}
	basic, _, why := rt.resolveBasicAttack(attacker)
	if why != "" || basic.ID != skillID {
		return structureRefusedSkill
	}
	record, _, ok := rt.structureFortress(division, target)
	if !ok {
		return 0
	}
	if target.Ref.TypeID4 == structureKindFortStone {
		if code := rt.Fortresses.StoneRefusal(division, record.ID, nowMs); code != 0 {
			return code
		}
	}
	// Reference server: an open gate refuses whoever strikes it.
	if target.Ref.TypeID4 == structureKindGate && target.StructureState != 0 {
		return structureRefusedOpenGate
	}
	// The siege structure's +0x24: the fortress's structures belong to its
	// holder; a headquarters belongs to the attacking guild whose camp
	// manual placed it (siege_manual.go).
	if target.Ref.TypeID4 == structureKindHeadquarters {
		camp := rt.fortressCamps.owner(fortressCampKey{division, record.ID, target.Nest.EventStructID})
		if attacker.GuildID != nil && rt.sameGuildOrUnion(division, camp, *attacker.GuildID) {
			return structureRefusedOwnHQ
		}
		return 0
	}
	owner := record.Holder()
	if owner == 0 || attacker.GuildID == nil || !rt.fortressDefender(division, record, *attacker.GuildID) {
		return 0
	}
	switch target.Ref.TypeID4 {
	case structureKindGate:
		return 0
	}
	return structureRefusedOwnStructure
}

/*
================
structureImpactRefused

The hit rule at the damage planner: a structure takes damage only from a
player's own basic attack or a siege engine, whose target its strike has
checked already (siegeEngineRefusal), so another companion's, a creature's or a credited hit
on one plans nothing, whichever lane brought it here.
================
*/
func (rt *Runtime) structureImpactRefused(caster monsterImpactCaster, skill enterworld.SkillRow, target monster.Instance) bool {
	if !target.Ref.Structure || caster.siegeEngine {
		return false
	}
	return caster.character == nil || !rt.basicAttackRow(caster.character, skill.ID)
}
