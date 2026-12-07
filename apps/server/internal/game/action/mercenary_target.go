/*
===========================================================================

mercenary_target.go - guild soldiers acquire enemies through their owner

Selector 6 chooses the nearest eligible object inside the authored
sight range. Players must also pass their owner's world-context predicate:
the open-world relation, or in a Battle Arena world that world's side test
(a soldier there takes opponents, never teammates).

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	mercenarySightRange               = 130
	mercenaryBodyProtectedFirst uint8 = 2
	mercenaryBodyProtectedLast  uint8 = 4
	mercenaryBodyHiddenFirst    uint8 = 6
	mercenaryBodyHiddenLast     uint8 = 7
)

/*
================
acquireMercenaryTarget

The native nearest accumulator is an integer: each accepted float distance
is truncated before the next comparison, rather than sorting float values.
================
*/
func (rt *Runtime) acquireMercenaryTarget(step petCombatStep) {
	if step.ref.TidWord>>11 != domain.MercenaryBand || step.state.combat != nil {
		return
	}
	at := step.state.mover.AnyFollower().Position(step.nowMs)
	best, gid := uint32(mercenarySightRange), uint32(0)
	admit := func(target uint32, pose simulation.Spawn) {
		// A target a fight just yielded on sits out its cooldown
		// (petrecovery.go): re-acquiring it on the next tick would send
		// the soldier straight back to the wall it could not pass.
		if target == step.state.stallTarget && step.nowMs < step.state.stallUntilMs {
			return
		}
		// Natively the distance is stored as float32 before the inclusive sight test.
		// Only an existing selection uses the strict integer-best test.
		distance := float64(float32(areaDistance(at, pose)))
		if distance > mercenarySightRange || gid != 0 && distance >= float64(best) {
			return
		}
		best, gid = uint32(distance), target
	}
	if lease, ok := rt.casterPopulation(step.key.division, step.snapshot); ok && rt.Monsters != nil {
		for _, m := range rt.Monsters.CombatCandidatesInPopulation(step.key.division, lease, at, mercenarySightRange, step.nowMs, true) {
			admit(m.Gid, rt.monsterSpawn(step.key.division, m.Gid, step.nowMs))
		}
	}
	world := domain.CharacterWorldInstance(step.snapshot)
	// An arena world's context controller answers the owner's relation with
	// the side test alone: no begin, aggression or level test.
	arena := rt.battleArena != nil && battleArenaWorld(step.snapshot)
	for _, present := range rt.PopulationPlayers(step.key.division, step.nowMs) {
		if present.World != world || !samePlaneAdjacent(at, present.Spawn) {
			continue
		}
		target := rt.findCharacterByGid(step.key.division, present.GID)
		snapshot := rt.characterSnapshot(step.key.division, target)
		if snapshot == nil || snapshot.DeletePending {
			continue
		}
		if arena && !rt.battleArenaHostile(step.key.division, step.snapshot, snapshot) ||
			!arena && !rt.worldPlayerEnemy(step.key.division, step.snapshot, snapshot) {
			continue
		}
		if enterworld.CharacterAlive(snapshot) && mercenaryBodyVisible(snapshot.NativeBodyStatus) {
			admit(present.GID, present.Spawn)
		}
		for _, pet := range rt.companionTargets(step.key.division, present.GID, step.nowMs) {
			if pet.Band == 4 || !mercenaryBodyVisible(pet.NativeBodyStatus) {
				continue
			}
			admit(pet.Gid, pet.Pose)
		}
	}
	if gid != 0 {
		step.state.combat = &petCombatIntent{target: gid, nextAttackMs: step.nowMs}
		// Entering BATTLE is a state change.
		resetPetStuck(step.state)
	}
}

/*
================
mercenaryBodyVisible

Natively guild soldiers have no monster-only hidden-target tactics override.
================
*/
func mercenaryBodyVisible(body uint8) bool {
	return !(body >= mercenaryBodyProtectedFirst && body <= mercenaryBodyProtectedLast ||
		body >= mercenaryBodyHiddenFirst && body <= mercenaryBodyHiddenLast)
}
