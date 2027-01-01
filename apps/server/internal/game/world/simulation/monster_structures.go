/*
===========================================================================

monster_structures.go - fortress structures in their population

A fortress structure lives in its world's population like a monster, but
its death is a state, not a removal: the retail server's killed path
sets the destroyed bit and the structure stays where it stood until the
fortress's structures are reinstalled. The fortress-war owner in the
action package drives these functions; this file only keeps the
population consistent.

===========================================================================
*/
package simulation

import (
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// The killed path sets the structure state to 1, or 3 for a gate.
	structureStateDestroyed     uint16 = 1
	structureStateGateDestroyed uint16 = 3
	structureKindGate           uint8  = 3
	// structureKindGodGate is the Forgotten World gate kind: its rows pack
	// as zone objects, not the fortress CICATStruct band
	// (forgotten-world-triggers-v1188.md claim 5). The switch uses the same
	// gate state word.
	structureKindGodGate uint8  = 4
	templeGateOpen       uint16 = 2
)

/*
================
gateStructure

Whether a structure reference is a gate the switch may open and close: a
fortress gate or a Forgotten World event-zone gate.
================
*/
func gateStructure(ref monster.MonsterRef) bool {
	return ref.Structure && (ref.TypeID4 == structureKindGate || ref.TypeID4 == structureKindGodGate)
}

/*
================
MarkStructureDestroyed

Sets a dead structure's destroyed state and returns it; false when gid is
not a dead structure or is already marked.
================
*/
func (s *MonsterState) MarkStructureDestroyed(divisionID string, gid uint32) (monster.Instance, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(divisionID, gid)
	row, ok := state.instances.lookup(gid)
	if !ok || !row.Ref.Structure || row.CurrentHP != 0 || row.StructureState&structureStateDestroyed != 0 {
		return monster.Instance{}, false
	}
	row.StructureState = structureStateDestroyed
	if row.Ref.TypeID4 == structureKindGate {
		row.StructureState = structureStateGateDestroyed
	}
	state.instances.set(gid, row)
	return row, true
}

/*
================
StandingStructures

How many structures of TypeID4 kind still stand in a world's population
(the retail server's standing-guard-tower count counts kind 2).
================
*/
func (s *MonsterState) StandingStructures(divisionID string, world instance.ID, kind uint8) int {
	lease, ok := s.PopulationLease(divisionID, world)
	if !ok {
		return 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(divisionID, lease)
	if state == nil {
		return 0
	}
	standing := 0
	for _, row := range state.instances.values() {
		if row.Ref.Structure && row.Ref.TypeID4 == kind && row.StructureState&structureStateDestroyed == 0 {
			standing++
		}
	}
	return standing
}

/*
================
StandingSiegeGuards

How many fortress guards (monster.SiegeGuardTidGate) still live in a
world's population: the fortress's guard count the guard cap compares.
INFERENCE: a fortress flag shares the guard band but is not a guard (a
flag item is used at war, when no guard scroll may be), so it is not
counted.
================
*/
func (s *MonsterState) StandingSiegeGuards(divisionID string, world instance.ID) int {
	lease, ok := s.PopulationLease(divisionID, world)
	if !ok {
		return 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(divisionID, lease)
	if state == nil {
		return 0
	}
	standing := 0
	for _, row := range state.instances.values() {
		if monster.SiegeGuardTidGate(row.Ref.TidWord) && !monster.SiegeFlag(row.Ref) && row.CurrentHP > 0 {
			standing++
		}
	}
	return standing
}

/*
================
Contributions

The damage each credited actor dealt gid, in object order.
================
*/
func (s *MonsterState) Contributions(divisionID string, gid uint32) []MonsterContribution {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.populationForObject(divisionID, gid).contributionSnapshot(gid)
}

/*
================
ReinstallStructures

Removes every structure of a world's population and spawns each one's
nest afresh, at full hit points under a new object. A capture and a war
end used to settle this way (the 0x1D/0x1E results of the retail
server's fortress database-result handler); they now settle each
structure by the native level rules (action/fortress_settle.go), and
this wholesale reinstall remains for population tests and repairs.
Returns how many stand again.
================
*/
func (s *MonsterState) ReinstallStructures(divisionID string, world instance.ID, nowMs int64) int {
	lease, ok := s.PopulationLease(divisionID, world)
	if !ok {
		return 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(divisionID, lease)
	if state == nil {
		return 0
	}
	// Collect first: removeInstanceLocked removes from the storage
	// values walks, and a hot removal swaps the last row into the
	// hole (see monsterHotSlot), so the walk must not remove.
	var structures []monster.Instance
	for _, row := range state.instances.values() {
		if row.Ref.Structure {
			structures = append(structures, row)
		}
	}
	var nests []int
	for _, row := range structures {
		gid := row.Gid
		index, attached := state.gidNests[gid]
		s.removeInstanceLocked(state, gid, row)
		if attached {
			if n := state.nests[index]; n.live > 0 {
				n.live--
			}
			nests = append(nests, index)
		}
	}
	installed := 0
	for _, index := range nests {
		if s.attemptNestSpawn(state, index, nowMs) {
			installed++
		}
		// A zone the spawn refused stays eligible: re-arm its callback
		// (scheduleNest parks the ones that stand again).
		s.scheduleNest(state, index, nowMs)
	}
	return installed
}

/*
================
SetStructureOccupant

The one owner of a fortress zone's occupant: the stored row's RefObjID.
0 vacates the zone, as a demolition does (the retail handler's case 0x15
erases the structure and releases it): whatever stands
there goes, and neither the hive nor ReinstallStructures spawns it again.
Any other reference replaces what stands there with that structure at full
hit points, also when it is not the nest's authored default (construction,
upgrade). Reports false when the world has no structure nest on zone.
================
*/
func (s *MonsterState) SetStructureOccupant(divisionID string, world instance.ID, zone uint32, refObjID uint32, nowMs int64) bool {
	lease, ok := s.PopulationLease(divisionID, world)
	if !ok {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(divisionID, lease)
	if state == nil {
		return false
	}
	index, found := -1, false
	for candidate := range state.nests {
		nest := s.template.Nests[candidate]
		if nest.EventStructID == zone && s.template.Refs[nest.RefObjID].Structure {
			index, found = candidate, true
			break
		}
	}
	if !found {
		return false
	}
	if _, known := s.template.Refs[refObjID]; refObjID != 0 && !known {
		return false
	}
	n := state.nests[index]
	for gid, attached := range state.gidNests {
		if attached != index {
			continue
		}
		if row, live := state.instances.lookup(gid); live {
			s.removeInstanceLocked(state, gid, row)
		}
		if n.live > 0 {
			n.live--
		}
	}
	n.vacant, n.occupant = refObjID == 0, 0
	if n.vacant {
		delete(state.structureOwners, index)
	}
	if refObjID != 0 && refObjID != s.template.Nests[index].RefObjID {
		n.occupant = refObjID
	}
	if n.vacant {
		s.scheduleNest(state, index, nowMs)
		return true
	}
	placed := s.attemptNestSpawn(state, index, nowMs)
	s.scheduleNest(state, index, nowMs)
	return placed
}

/*
================
SetStructureOwner

Names the guild a fortress zone's structure belongs to: the structure
standing there now and every later spawn on the zone carry it, until the
zone is vacated. Only a headquarters' spawn row writes it. Reports false
when the world has no structure nest on zone.
================
*/
func (s *MonsterState) SetStructureOwner(divisionID string, world instance.ID, zone uint32, guildID uint32, guildName string) bool {
	lease, ok := s.PopulationLease(divisionID, world)
	if !ok {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(divisionID, lease)
	if state == nil {
		return false
	}
	owner := &monster.StructureOwner{GuildID: guildID, GuildName: guildName}
	found := false
	for index := range state.nests {
		nest := s.template.Nests[index]
		if nest.EventStructID != zone || !s.template.Refs[nest.RefObjID].Structure {
			continue
		}
		if state.structureOwners == nil {
			state.structureOwners = make(map[int]*monster.StructureOwner)
		}
		state.structureOwners[index], found = owner, true
		for gid, attached := range state.gidNests {
			if attached != index {
				continue
			}
			if row, live := state.instances.lookup(gid); live {
				row.Owner = owner
				state.instances.set(gid, row)
			}
		}
	}
	return found
}

/*
================
StructureZone

A fortress world's structure site on zone: the reference the event zone
authors for it (the nest's default) and whether a structure stands there
now. A zero reference when the zone names a structure that has none;
false when the world has no structure nest on zone.
================
*/
func (s *MonsterState) StructureZone(divisionID string, world instance.ID, zone uint32) (monster.MonsterRef, bool, bool) {
	lease, ok := s.PopulationLease(divisionID, world)
	if !ok {
		return monster.MonsterRef{}, false, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(divisionID, lease)
	if state == nil {
		return monster.MonsterRef{}, false, false
	}
	for index := range state.nests {
		nest := s.template.Nests[index]
		if nest.EventStructID != zone {
			continue
		}
		ref, known := s.template.Refs[nest.RefObjID]
		if !known {
			// The construction handler's 0x281E: the zone names a structure with no reference.
			return monster.MonsterRef{}, false, true
		}
		if !ref.Structure {
			continue
		}
		occupied := false
		for _, attached := range state.gidNests {
			occupied = occupied || attached == index
		}
		return ref, occupied, true
	}
	return monster.MonsterRef{}, false, false
}

/*
================
StructureSite

Where a fortress world's structure zone stands: its nest's authored
point, whether or not a structure stands there now (the native zone
record's position, which the siege manuals measure from). False when the
world has no structure nest on zone.
================
*/
func (s *MonsterState) StructureSite(divisionID string, world instance.ID, zone uint32) (monster.SpawnPoint, bool) {
	lease, ok := s.PopulationLease(divisionID, world)
	if !ok {
		return monster.SpawnPoint{}, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(divisionID, lease)
	if state == nil {
		return monster.SpawnPoint{}, false
	}
	for index := range state.nests {
		nest := s.template.Nests[index]
		// The zone's point, also when its structure names no reference.
		if nest.EventStructID == zone {
			return nest.SpawnPoint, true
		}
	}
	return monster.SpawnPoint{}, false
}

/*
================
divisionMonsterState.indexStructureZone

Records a freshly spawned structure under its event zone, so the gate
rule finds the standing gate in O(1) (StructureByZone). removeInstanceLocked
drops the entry when that copy goes.
================
*/
func (state *divisionMonsterState) indexStructureZone(ref monster.MonsterRef, zone, gid uint32) {
	if state.structureZones != nil && ref.Structure && zone != 0 {
		state.structureZones[zone] = gid
	}
}

/*
================
removeInstanceLocked

Drops one instance and everything keyed by it, as Defeat does, without
the nest's death bookkeeping.
================
*/
func (s *MonsterState) removeInstanceLocked(state *divisionMonsterState, gid uint32, row monster.Instance) {
	// A removed copy no longer stands: the unique tracker forgets it,
	// or the reference would read alive forever.
	if state.structureZones != nil && row.Ref.Structure && row.Nest.EventStructID != 0 &&
		state.structureZones[row.Nest.EventStructID] == gid {
		delete(state.structureZones, row.Nest.EventStructID)
	}
	state.markUniqueDeath(row.Ref.RefObjID, gid)
	state.instances.remove(gid)
	s.releaseAnchorHeldBy(state, gid)
	state.forgetDormant(gid)
	delete(state.contributions, gid)
	state.releaseApproachActor(gid)
	state.movers.remove(gid)
	state.behavior.remove(gid)
	delete(state.aiTimers, gid)
	delete(state.gidNests, gid)
	if row.NestDetached {
		state.dropHeldNest(gid)
	}
	state.removeRegionGid(row.Spawn.RegionID, gid)
}

/*
================
WorldStructures

Every structure of a world's population, standing or destroyed.
================
*/
func (s *MonsterState) WorldStructures(divisionID string, world instance.ID) []monster.Instance {
	lease, ok := s.PopulationLease(divisionID, world)
	if !ok {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(divisionID, lease)
	if state == nil {
		return nil
	}
	return state.instances.structuralRows(func(ref monster.MonsterRef) bool { return ref.Structure })
}

/*
================
AppendWorldStructurals

Every structure and every fortress flag (monster.SiegeFlag) of a world's
population, standing or fallen, each once and in gid order, appended to
dst: a lane that asks each tick passes the same list again.
================
*/
func (s *MonsterState) AppendWorldStructurals(dst []monster.Instance, divisionID string, world instance.ID) []monster.Instance {
	lease, ok := s.PopulationLease(divisionID, world)
	if !ok {
		return dst
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(divisionID, lease)
	if state == nil {
		return dst
	}
	return state.instances.appendStructuralRows(dst, structuralRef)
}

/*
================
WorldSiegeObjects

Every siege object standing in a world's population (SiegeGuildID
set, standing or fallen): the guards, flags and tablet monsters of
its fortresses, by kind through their references.
================
*/
func (s *MonsterState) WorldSiegeObjects(divisionID string, world instance.ID) []monster.Instance {
	lease, ok := s.PopulationLease(divisionID, world)
	if !ok {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForLease(divisionID, lease)
	if state == nil {
		return nil
	}
	var out []monster.Instance
	for _, row := range state.instances.values() {
		if row.SiegeGuildID != 0 {
			out = append(out, row)
		}
	}
	return out
}

/*
================
RestoreStructure

Puts a stored structure's hit points and state back on the instance that
stands on its event zone (never above its maximum). Reports whether a
structure was there. State and HP are independent: the pulley can set
state bits without a fatal hit. A genuinely dead record already has zero HP.
================
*/
func (s *MonsterState) RestoreStructure(divisionID string, gid uint32, hp uint32, state uint16) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	population := s.populationForObject(divisionID, gid)
	row, ok := population.instances.lookup(gid)
	if !ok || !row.Ref.Structure {
		return false
	}
	row.CurrentHP = min(hp, row.EffectiveMaxHP())
	row.StructureState = state
	population.instances.set(gid, row)
	return true
}

/*
================
SetGateState

The pulley changes only the gate's state word, never its HP.
Nonzero requests with no shared bit are ORed into the current word;
zero clears a nonzero word. Other requests leave it unchanged.
Admission and mutation share the population lock with damage and death.
INFERENCE: zero HP also refuses while queued death settlement has not yet
published its destroyed bit; the native object's death transition is synchronous.
Returns the current gate and whether it changed; a zero instance refuses.
================
*/
func (s *MonsterState) SetGateState(division string, gid uint32, state uint16) (monster.Instance, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	population := s.populationForObject(division, gid)
	row, ok := population.instances.lookup(gid)
	if !ok || !gateStructure(row.Ref) || row.CurrentHP == 0 || row.StructureState&structureStateDestroyed != 0 {
		return monster.Instance{}, false
	}
	if state == 0 {
		if row.StructureState == 0 {
			return row, false
		}
		row.StructureState = 0
	} else {
		if row.StructureState&state != 0 {
			return row, false
		}
		row.StructureState |= state
	}
	population.instances.set(gid, row)
	return row, true
}

/*
================
HealStructure

The population remains the only HP owner. A destroyed structure cannot be
revived by a delayed pulse after its target snapshot was taken.
================
*/
func (s *MonsterState) HealStructure(division string, gid uint32, amount uint32) (monster.Instance, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	population := s.populationForObject(division, gid)
	row, ok := population.instances.lookup(gid)
	if !ok || !row.Ref.Structure || row.CurrentHP == 0 || row.StructureState&structureStateDestroyed != 0 {
		return monster.Instance{}, false
	}
	row.CurrentHP += min(amount, row.EffectiveMaxHP()-row.CurrentHP)
	population.instances.set(gid, row)
	return row, true
}
