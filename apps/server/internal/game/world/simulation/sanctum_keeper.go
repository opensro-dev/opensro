/*
===========================================================================

sanctum_keeper.go - the Pharaoh Temple keepers' parked sanctum nests

The five keepers are authored nests of their own sanctum worlds
(monster/pharaoh_temple.go marks them SanctumKeeper). The port keeps the
sanctums as regions of the persistent world, so a keeper nest starts
parked: no timer hatches it outside its window. The sanctum runtime
activates the nest when its gate opens (action/temple_sanctum.go), and
the nest then hatches its authored count through the ordinary nest path,
keeping its home radius, tactics, unique notices and death behaviour.
Its initial slots retry on the next callback when placement refuses or
clips one, separately from a defeated keeper's authored respawn timer;
every successful hatch is recorded as a window root, so a close can take
a dead keeper's summons too. At window end the runtime closes the nest
and quietly removes its keepers and their summons (#3787).

===========================================================================
*/
package simulation

import "opensro.online/server/internal/game/world/monster"

/*
================
sanctumKeeperNestIndex

The authored keeper nest index, by codename and region. The template is
immutable, so the lock is not needed for the lookup itself.
================
*/
func (s *MonsterState) sanctumKeeperNestIndex(codename string, region uint16) (int, bool) {
	for index, nest := range s.template.Nests {
		if !nest.SanctumKeeper || nest.RegionID != region {
			continue
		}
		if ref, ok := s.template.Refs[nest.RefObjID]; ok && ref.Codename == codename {
			return index, true
		}
	}
	return 0, false
}

/*
================
ActivateSanctumKeeper

Opens one keeper nest for its sanctum window and hatches its authored
count now, through the ordinary nest spawn path (native spawn roll,
authored heading, scatter radius, tactics row, home radius, unique
announcement and tracker). Answers the number placed on this opening and
whether the nest was armed: a placement refusal or clip arms the nest
with an outstanding opening slot that retries on the next callback, so
the caller can distinguish that from a successful hatch. The nest stays
armed for its own authored respawn timer during the window, so a killed
keeper has the same three-hour return it has natively.
================
*/
func (s *MonsterState) ActivateSanctumKeeper(population WorldPopulation, codename string, region uint16, nowMs int64) (int, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	index, ok := s.sanctumKeeperNestIndex(codename, region)
	if !ok {
		return 0, false
	}
	state := s.populationForLease(population.Division, population.Lease)
	if state == nil {
		return 0, false
	}
	s.materializeNest(state, index, nowMs)
	n := state.nests[index]
	if n == nil || n.enabled {
		return 0, false
	}
	nest := s.template.Nests[index]
	n.enabled = true
	n.respawn = nest.Respawn
	n.remaining = nest.InstanceLimit()
	n.recovering = false
	n.partyArmed = nest.RetailEvidence && nest.SpawnType == 1
	n.ratePct = 0
	n.heldBy = noHolder
	n.intervalMs, n.reduceMs = s.nestDelay(nest, 0)
	n.lastMs = nowMs
	n.tickMs = nowMs
	n.scheduled = 0
	n.parked = false
	n.openingSlots = nest.InstanceLimit()
	if state.sanctumKeeperRoots == nil {
		state.sanctumKeeperRoots = map[int][]uint32{}
	}
	delete(state.sanctumKeeperRoots, index)
	placed := s.attemptOpeningSlots(state, index, nowMs)
	s.scheduleNest(state, index, nowMs)
	return placed, true
}

/*
================
attemptOpeningSlots

Places up to the keeper nest's outstanding opening slots now. A failed
placement leaves the remaining slots for the next callback; a defeated
keeper is not one of those slots, so its respawn timer is never
accelerated or replaced by a retry. The caller holds s.mu.
================
*/
func (s *MonsterState) attemptOpeningSlots(state *divisionMonsterState, index int, nowMs int64) int {
	n := state.nests[index]
	limit := s.template.Nests[index].InstanceLimit()
	placed := 0
	for n.openingSlots > 0 && n.live < limit {
		if !s.attemptNestSpawn(state, index, nowMs) {
			break
		}
		n.openingSlots--
		placed++
	}
	return placed
}

/*
================
CloseSanctumKeeper

Ends one keeper nest's window: its keepers and their summons leave
silently, alive or dead, with no death notice, reward or corpse, and
the nest returns to its parked closed state. The roots recorded at each
successful hatch cover a keeper killed during the window, including a
keeper placed by an opening retry, whose summons still stand. Answers
false when the nest was not open.
================
*/
func (s *MonsterState) CloseSanctumKeeper(population WorldPopulation, codename string, region uint16, nowMs int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	index, ok := s.sanctumKeeperNestIndex(codename, region)
	if !ok {
		return false
	}
	state := s.populationForLease(population.Division, population.Lease)
	if state == nil {
		return false
	}
	n := state.nests[index]
	if n == nil || !n.enabled {
		return false
	}
	roots := append([]uint32(nil), state.sanctumKeeperRoots[index]...)
	delete(state.sanctumKeeperRoots, index)
	for _, root := range roots {
		s.removeTempleTreeLocked(state, root)
	}
	nest := s.template.Nests[index]
	n.enabled = false
	n.respawn = nest.Respawn
	n.remaining = nest.InstanceLimit()
	n.live = 0
	n.recovering = false
	n.partyArmed = false
	n.ratePct = 0
	n.heldBy = noHolder
	n.intervalMs, n.reduceMs = s.nestDelay(nest, 0)
	n.lastMs = nowMs
	n.tickMs = 0
	n.scheduled = 0
	n.parked = true
	n.openingSlots = 0
	return true
}

/*
================
RetireTempleActor

Takes one temple spawn and its summoned children out of the world
silently at the window close, alive or dead. A Haroeris killed before
the close is already gone from the population, but his summons still
carry his gid as SummonerGID; the tree walk finds them from the root
gid alone.
================
*/
func (s *MonsterState) RetireTempleActor(population WorldPopulation, gid uint32) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(population.Division, population.Lease)
	if state == nil {
		return false
	}
	return s.removeTempleTreeLocked(state, gid)
}

/*
================
removeTempleTreeLocked

Quietly removes root and every actor whose SummonerGID reaches it.
Children go first so each removal sees the population its parent left
behind; the caller holds s.mu.
================
*/
func (s *MonsterState) removeTempleTreeLocked(state *divisionMonsterState, root uint32) bool {
	doomed := map[uint32]bool{root: true}
	var children []uint32
	for changed := true; changed; {
		changed = false
		for gid, row := range state.instances.values() {
			if doomed[gid] || row.SummonerGID == 0 || !doomed[row.SummonerGID] {
				continue
			}
			doomed[gid] = true
			children = append(children, gid)
			changed = true
		}
	}
	removed := false
	for i := len(children) - 1; i >= 0; i-- {
		if row, ok := state.instances.lookup(children[i]); ok {
			s.removeTempleActorLocked(state, children[i], row)
			removed = true
		}
	}
	if row, ok := state.instances.lookup(root); ok {
		s.removeTempleActorLocked(state, root, row)
		removed = true
	}
	return removed
}

/*
================
removeTempleActorLocked

One actor out of the population with no death: no corpse, settlement,
notice or reward. Mirrors the Enraged quiet removal; the caller holds
s.mu.
================
*/
func (s *MonsterState) removeTempleActorLocked(state *divisionMonsterState, gid uint32, row monster.Instance) {
	delete(state.pendingSummons, gid)
	state.unlinkSummonedPair(gid)
	s.removeInstanceLocked(state, gid, row)
	delete(state.lifetimes, gid)
	delete(state.uniqueDeaths, gid)
	delete(state.uniqueKillers, gid)
	delete(state.sightQuiet, gid)
}
