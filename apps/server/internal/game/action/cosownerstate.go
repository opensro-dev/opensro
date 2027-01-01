/*
===========================================================================

cosownerstate.go - whose companion this is: the owner's job and PvP state

The original server writes both into the row other players receive for a
companion, and the client decides from them whether a thief may attack a
trader's transport with a plain click.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

/*
================
companionOwnerState

The job class (4 outside job mode) and the PvP state a companion's row
carries, by its family. A transport and an attack pet carry both, a pickup
pet the job alone, and a riding horse neither: the client asks its rider.
A guild soldier's row is filled by its own rule (companionPresentationsWhere).
================
*/
func companionOwnerState(band uint8, owner *enterworld.Character) (job, pvp uint8) {
	switch band {
	case domain.TransportBand, attackPetBand:
		return enterworld.PartyJobClass(owner), owner.PVPState()
	case domain.PickupPetBand:
		return enterworld.PartyJobClass(owner), 0
	}
	return 0, 0
}
