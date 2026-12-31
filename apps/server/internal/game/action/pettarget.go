/*
===========================================================================

pettarget.go - companion combat resolves player-owned victims

Guild soldiers use the same creature HP/status door as monster attacks on
companions. Their target identity remains separate from its owning player.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

/*
================
petCombatTarget
================
*/
type petCombatTarget struct {
	combatTarget
	cos    *enterworld.CharacterCOS
	cosRef *enterworld.CharacterRef
}

/*
================
petAttackBodyAllowed

Natively the COS check rejects a companion in body mode 2 and player or companion
victims in modes 2 through 4 before consulting the owner's attack
permission, and the attackable check also rejects a companion victim whose owner
is in modes 2 through 4. Read the companion's own mode: owner transitions
do not always propagate to it. In a Battle Arena world the arena's check
reads only each object's own mode, so a companion victim is not refused
for its owner's.
================
*/
func petAttackBodyAllowed(pet *enterworld.CharacterCOS, target combatTarget) bool {
	if pet.NativeBodyStatus == untouchableBodyStatus {
		return false
	}
	if target.cos != nil && target.cos.NativeBodyStatus >= mercenaryBodyProtectedFirst &&
		target.cos.NativeBodyStatus <= mercenaryBodyProtectedLast {
		return false
	}
	if target.cos != nil && battleArenaWorld(target.snapshot) {
		return true
	}
	return target.snapshot == nil || target.snapshot.NativeBodyStatus < mercenaryBodyProtectedFirst ||
		target.snapshot.NativeBodyStatus > mercenaryBodyProtectedLast
}

/*
================
resolvePetCombatTarget

A guild soldier's player and COS victims pass its owner's world
relation (worldPlayerEnemy), except in a Battle Arena world: there the
arena's check alone judges a companion's attack (the callers run it,
battlearena_attack.go), and it has no such test.
================
*/
func (rt *Runtime) resolvePetCombatTarget(step petCombatStep, gid uint32) (petCombatTarget, bool) {
	if step.pet.NativeBodyStatus == untouchableBodyStatus {
		return petCombatTarget{}, false
	}
	soldier := step.ref.TidWord>>11 == domain.MercenaryBand
	arena := rt.battleArena != nil && battleArenaWorld(step.snapshot)
	target, found := rt.resolveCombatTarget(step.key.division, step.snapshot, gid, step.nowMs)
	if !found {
		return petCombatTarget{}, false
	}
	if !petAttackBodyAllowed(step.pet, target) {
		return petCombatTarget{}, false
	}
	if target.cos != nil {
		if soldier && !arena && !rt.worldPlayerEnemy(step.key.division, step.snapshot, target.snapshot) {
			return petCombatTarget{}, false
		}
		cos, ref := target.cos, target.cosRef
		target.cos, target.cosRef = nil, nil
		return petCombatTarget{combatTarget: target, cos: cos, cosRef: ref}, true
	}
	if target.snapshot != nil {
		if soldier && (!mercenaryBodyVisible(target.snapshot.NativeBodyStatus) ||
			!arena && !rt.worldPlayerEnemy(step.key.division, step.snapshot, target.snapshot)) {
			return petCombatTarget{}, false
		}
		if ride := ridingCOS(target.snapshot); ride != 0 {
			pet := target.snapshot.CompanionByGID(ride)
			ref, valid := rt.cosReference(pet, target.snapshot)
			if !valid || !mercenaryBodyVisible(pet.NativeBodyStatus) {
				return petCombatTarget{}, false
			}
			target.gid = ride
			return petCombatTarget{combatTarget: target, cos: pet, cosRef: ref}, true
		}
	}
	return petCombatTarget{combatTarget: target}, true
}
