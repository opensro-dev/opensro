/*
===========================================================================

siege_engine.go - the catapult and the battering ram of a fortress war

Port-only, later-native (v1.696, #4982), behind SRO_FORTRESS_SIEGE_ENGINES.
A player learns an engine's recipe from a scroll, crafts the engine's own
summon scroll and rides the engine in a fortress during its war. The later
client's tables and texts give everything a player sees: the recipes, their
prices and waits, the engines' HP, speed, attack and reach, and what each one
strikes - the ram only a gate, the catapult only a guard tower. v1.150's
server has no code for either and refuses every companion a structure
(structure_attack.go), so this file is the one exception to that rule.

INFERENCE, as the later server is not available:
  - a hit is a plain draw from the engine's own attack values, as a fortress
    weapon's is (combat/structurehit.go): the lane formula reads a character's
    attributes, and an engine has none;
  - an engine is summoned only inside a fortress while its war runs, which the
    later client's refusals name, and is gone once either ends;
  - an engine stays where its rider steps off, like a trade transport.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// siegeEngineRetireDoor is the commit label of an engine's retirement.
const siegeEngineRetireDoor = "siege-engine-retire"

/*
================
siegeEngines

Whether the shard runs them: then it has their recipes.
================
*/
func (rt *Runtime) siegeEngines() bool {
	rules := rt.craftRules()
	return rules != nil && len(rules.Scrolls) != 0
}

/*
================
siegeEngineRef
================
*/
func siegeEngineRef(ref *enterworld.CharacterRef) bool {
	return ref != nil && domain.SiegeEngineBand(ref.TidWord>>11)
}

/*
================
siegeEngineSummonRefusal

Why an engine cannot be summoned where its owner stands, or 0.
================
*/
func (rt *Runtime) siegeEngineSummonRefusal(division string, c *enterworld.Character) uint8 {
	if rt.inFortressWar(division, c) {
		return 0
	}
	if rt.Fortresses == nil || !rt.Fortresses.WarActive(division) {
		return repairOutsideWar
	}
	return repairOutsideFortress
}

/*
================
siegeEngineRefusal

Why an engine may not strike target, or 0. The codes are the ones a player's
own attack on a structure gets.
================
*/
func (rt *Runtime) siegeEngineRefusal(division string, owner *enterworld.Character, ref *enterworld.CharacterRef, target monster.Instance) uint16 {
	prey := structureKindGate
	if ref.TidWord>>11 == domain.CatapultBand {
		prey = structureKindGuardTower
	}
	if !target.Ref.Structure || target.Ref.TypeID4 != prey {
		return structureRefusedCompanion
	}
	if !rt.inFortressWar(division, owner) {
		return structureRefusedOutsideWar
	}
	// An opened gate lets everyone through, and a fallen structure is rubble.
	if target.StructureState != 0 {
		return structureRefusedOpenGate
	}
	record, _, owned := rt.structureFortress(division, target)
	if prey == structureKindGuardTower && owned && owner.GuildID != nil && rt.fortressDefender(division, record, *owner.GuildID) {
		return structureRefusedOwnStructure
	}
	return 0
}

/*
================
siegeEngineImpact
================
*/
func (rt *Runtime) siegeEngineImpact(skill enterworld.SkillRow) (combat.Result, error) {
	power := combat.Stats{PhysicalAttackMin: float64(skill.Attack.Min), PhysicalAttackMax: float64(skill.Attack.Max)}
	damage, err := combat.StructureHitDamage(fortressWeaponKind, power, rt.CombatRoll)
	return combat.Result{Damage: damage, ResultFlags: 1}, err
}

/*
================
siegeEngineStranded

Whether the companion is an engine with no war around it.
================
*/
func (rt *Runtime) siegeEngineStranded(division string, c *enterworld.Character, pet *enterworld.CharacterCOS) bool {
	if pet != c.ActiveCOS {
		return false
	}
	ref, found := rt.cosReferenceVerdict(pet)
	return found && siegeEngineRef(ref) && !(rt.siegeEngines() && rt.inFortressWar(division, c))
}

/*
================
retireSiegeEngine

The engine is gone for good, as a vehicle its dead rider leaves is.
================
*/
func (rt *Runtime) retireSiegeEngine(key petOwnerKey, state *petSession, nowMs int64) []simulation.Frame {
	c := state.character
	var public, private []wire.Frame
	if !rt.deps.UpdateDeferred(c, siegeEngineRetireDoor, func() bool {
		pet := c.ActiveCOS
		if pet == nil || pet.GID != key.gid {
			return false
		}
		if pet.Mounted {
			public, private = rt.releaseRiddenVehicleInDoor(key.division, c, nowMs, "")
			return true
		}
		pet.Summoned = false
		pet.StateFlags &^= cosStateSummoned
		c.ActiveCOS = nil
		public = append(rt.retireCosRuntime(key.division, c, pet.GID),
			wire.Frame{Opcode: wire.OpObjectDespawn, Payload: wire.ObjectDespawn{Gid: pet.GID}.Encode()})
		private = []wire.Frame{cosRemovalNotice(pet.GID)}
		return true
	}) {
		return nil
	}
	state.public = append(state.public, public...)
	return append(simFrames(private), simFrames(public)...)
}
