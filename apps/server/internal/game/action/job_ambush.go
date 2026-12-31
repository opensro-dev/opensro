/*
===========================================================================

job_ambush.go - port-only companion burst limit for spawned job ambushers

===========================================================================
*/
package action

import "opensro.online/server/internal/game/enterworld"

const ambushCastsFromFull = 4

type ambushLimit struct {
	left    uint32
	enabled bool
}

/*
================
ambushBudget
================
*/
func ambushBudget(jobNPC bool, ref *enterworld.CharacterRef) ambushLimit {
	if !jobNPC || ref.MaxHP == 0 || (!isVehicleCOS(ref.TidWord) && ref.TidWord>>11 != attackPetBand) {
		return ambushLimit{}
	}
	return ambushLimit{left: max(1, ref.MaxHP/ambushCastsFromFull), enabled: true}
}

func (b *ambushLimit) debit(damage uint32) uint32 {
	if !b.enabled {
		return damage
	}
	applied := min(damage, b.left)
	b.left -= applied
	return applied
}
