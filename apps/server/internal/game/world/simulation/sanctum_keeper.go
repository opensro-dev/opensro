/*
===========================================================================

sanctum_keeper.go - the Pharaoh Temple keepers' dormant nests

The temple's five keepers are authored nests of their own sanctum worlds
(monster/pharaoh_temple.go marks them SanctumKeeper). Those worlds open
only for the sanctum's schedule window, so the port keeps the nest timer
parked and lets the sanctum runtime spawn each keeper for the window
(action/temple_sanctum.go, #3787).

===========================================================================
*/
package simulation

import "opensro.online/server/internal/game/world/monster"

/*
================
SanctumKeeperNest

The authored nest of one sanctum keeper, by codename and region. The
template never changes, so this reads it without a lock.
================
*/
func (s *MonsterState) SanctumKeeperNest(codename string, region uint16) (monster.NestRow, bool) {
	for _, nest := range s.template.Nests {
		if !nest.SanctumKeeper || nest.RegionID != region {
			continue
		}
		if ref, ok := s.template.Refs[nest.RefObjID]; ok && ref.Codename == codename {
			return nest, true
		}
	}
	return monster.NestRow{}, false
}
