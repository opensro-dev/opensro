/*
===========================================================================

population_members.go - the characters a world layer counts

The allocator owns the count (world/instance); here it is joined with the
layer's monsters, which stop when the last member leaves.

===========================================================================
*/
package simulation

import "opensro.online/server/internal/game/world/instance"

/*
================
AdmitPopulationPC
================
*/
func (s *MonsterState) AdmitPopulationPC(division string, lease instance.Lease, gid uint32, capacityBypass bool) instance.Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.populationForLease(division, lease) == nil {
		return instance.InvalidLayer
	}
	return s.worldAllocators[division].AdmitPC(lease, gid, capacityBypass)
}

/*
================
PopulationHoldsPC
================
*/
func (s *MonsterState) PopulationHoldsPC(division string, lease instance.Lease, gid uint32) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.populationForLease(division, lease) != nil && s.worldAllocators[division].HoldsPC(lease, gid)
}

/*
================
LeavePopulationPC
================
*/
func (s *MonsterState) LeavePopulationPC(division string, lease instance.Lease, gid uint32) (instance.Status, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.populationForLease(division, lease) == nil {
		return instance.MissingLayer, false
	}
	status, request := s.worldAllocators[division].LeavePC(lease, gid)
	if request {
		s.requestPopulationRetirement(division, lease)
	}
	return status, request
}
