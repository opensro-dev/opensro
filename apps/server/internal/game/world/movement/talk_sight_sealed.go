/*
===========================================================================

talk_sight_sealed.go - NPCs who stand on scenery nobody can walk onto

===========================================================================
*/
package movement

import (
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
SealedStation

Whether a point stands on an object deck without any exit to open ground
(objectDeckStandSealed). Nobody can walk onto such a deck, so no player can
walk around its rim to the NPC either.
================
*/
func (v *WaterValidator) SealedStation(at simulation.Spawn) bool {
	owner, _, ok := v.ResolveNavOwner(at, simulation.NavOwner{})
	if !ok || owner.Kind != simulation.NavOwnerObject {
		return false
	}
	stand := v.standForOwner(owner)
	return stand != nil && v.objectDeckStandSealed(stand)
}

/*
================
sealedStation

SealedStation for the applied clip; validators without decks answer false.
================
*/
func sealedStation(validator ClipPathValidator, at simulation.Spawn) bool {
	decks, ok := validator.(interface {
		SealedStation(at simulation.Spawn) bool
	})
	return ok && decks.SealedStation(at)
}
