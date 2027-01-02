/*
===========================================================================

unique_pairs.go - a field unique that spawns as its STR and INT copy

Port-only, not native (SRO_STR_INT_UNIQUES=pairs; every other value, and
the original, always spawn the one normal unique). When a field unique is
due, one spawn in uniquePairOneIn is a pair instead: the STR and the INT
copy (monster/strint_uniques.go), each on a spawn point of the species,
uniquePairMinimumDistance apart or more.

The spawn notice is the one the shard always hears: the base's name, once
for the pair. A kill names the copy that fell, in the notice and in the
record, and the tracker says of each copy whether it still lives
(unique_states.go).

On the species' hive the pair counts as one unique: the first kill starts
the respawn timer, as a kill of the normal unique does. A copy still
standing when the next spawn is due leaves without a word, or a pair would
hold the species back for as long as nobody who can hurt that copy finds it.
Only a copy in a fight stays, and the spawn waits for the fight's end.

"pairs" expects SRO_UNIQUE_HOLDS_NEST=on. Without it a stuck copy gives its
place back early, the original's own weakness, and a third one can spawn.

===========================================================================
*/
package simulation

import (
	"math"

	"opensro.online/server/internal/domain"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// uniquePairOneIn is how often a due field unique is a pair: one in two.
	uniquePairOneIn = 2
	// uniquePairMinimumDistance is how far apart the two copies spawn at
	// least, in world units (ten to a meter).
	uniquePairMinimumDistance = 5000
	// uniquePairGIDs is how many object ids a pair takes.
	uniquePairGIDs = 2
	// pairedHiveLimit is the hive a pair can fill: one living unique.
	pairedHiveLimit = 1
)

// uniquePairMember is a living copy of a pair: the other copy's gid and the
// species' normal unique.
type uniquePairMember struct {
	partner uint32
	baseRef uint32
}

// uniquePairPlan is a pair about to spawn: the base, the copy that takes the
// due spawn point, and the other one, already placed on its own.
type uniquePairPlan struct {
	baseRef uint32
	hereRef uint32
	partner nestHatch
}

/*
================
SetUniquePairs

Installs each field unique's STR and INT copy by the base's reference id
(monster.FieldUniquePairs). Wiring calls this before listeners start.
================
*/
func (s *MonsterState) SetUniquePairs(copies map[uint32][2]uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pairCopies = copies
	s.copyBases = make(map[uint32]uint32, len(copies)*uniquePairGIDs)
	for base, pair := range copies {
		for _, copyRef := range pair {
			s.copyBases[copyRef] = base
		}
	}
}

/*
================
UniqueBaseRef

The normal unique a pair's copy stands for, and every other reference
itself: a kill of Tiger Girl (STR) is a kill of Tiger Girl. SetUniquePairs
fills the table before listeners start, so no lock is taken.
================
*/
func (s *MonsterState) UniqueBaseRef(refObjID uint32) uint32 {
	if base, ok := s.copyBases[refObjID]; ok {
		return base
	}
	return refObjID
}

/*
================
planUniquePair

Draws whether the unique due at this nest is a pair, which copy stands here,
and the other's place. False is the normal unique: the draw said so, the
species has no copies, or no distant point can take the second one.
================
*/
func (s *MonsterState) planUniquePair(state *divisionMonsterState, index int, nest monster.NestRow) (uniquePairPlan, bool) {
	copies, ok := s.pairCopies[nest.RefObjID]
	if !ok || nest.HiveMaxCount != pairedHiveLimit || s.counter+uniquePairGIDs > domain.MaxMonsterGIDCounter {
		return uniquePairPlan{}, false
	}
	if int(s.randomWord())%uniquePairOneIn != 0 {
		return uniquePairPlan{}, false
	}
	here := int(s.randomWord()) % len(copies)
	partner, ok := s.placePairPartner(state, index, nest, copies[len(copies)-1-here])
	return uniquePairPlan{baseRef: nest.RefObjID, hereRef: copies[here], partner: partner}, ok
}

/*
================
placePairPartner

A place for the second copy: a draw among the species' spawn points that
are far enough from this one, the next of them when one takes no monster.
================
*/
func (s *MonsterState) placePairPartner(state *divisionMonsterState, index int, nest monster.NestRow, refID uint32) (nestHatch, bool) {
	ref, ok := s.template.Refs[refID]
	far := s.distantHiveMembers(state, index, nest)
	if !ok || len(far) == 0 {
		return nestHatch{}, false
	}
	first := int(s.randomWord()) % len(far)
	for offset := range far {
		member := far[(first+offset)%len(far)]
		there := s.template.Nests[member]
		there.RefObjID = refID
		roll := monster.RollNativeSpawn(ref, there, false, s.randomWord)
		spawn, placement := s.placeNativeSpawn(there, ref, roll.Grade())
		if placement == spawnPlaced {
			return nestHatch{index: member, nest: there, ref: ref, roll: roll, spawn: spawn, baseRef: nest.RefObjID, partner: true}, true
		}
	}
	return nestHatch{}, false
}

/*
================
distantHiveMembers

The nests of this nest's hive that are uniquePairMinimumDistance away or
more, in authored order.
================
*/
func (s *MonsterState) distantHiveMembers(state *divisionMonsterState, index int, nest monster.NestRow) []int {
	var far []int
	here := gridOf(nest.SpawnPoint)
	for _, member := range s.template.HiveNestIndexes(nest.HiveKey) {
		there := gridOf(s.template.Nests[member].SpawnPoint)
		if member != index && state.nests[member] != nil && math.Hypot(there.X-here.X, there.Z-here.Z) >= uniquePairMinimumDistance {
			far = append(far, member)
		}
	}
	return far
}

/*
================
gridOf

A spawn point on the one grid every outdoor region shares.
================
*/
func gridOf(point monster.SpawnPoint) worldgeom.GridXZ {
	return worldgeom.ExpandGrid(worldgeom.RegionXZ{RegionID: point.RegionID, X: point.X, Z: point.Z})
}

/*
================
hatchPairPartner

The second copy enters the world without a notice of its own, and the two
know each other. The hive counts the first alone: the pair is one unique there.
================
*/
func (s *MonsterState) hatchPairPartner(state *divisionMonsterState, pair uniquePairPlan, first uint32, nowMs int64) {
	second := s.hatchNest(state, pair.partner, nowMs)
	if state.uniquePairs == nil {
		state.uniquePairs = map[uint32]uniquePairMember{}
	}
	state.uniquePairs[first] = uniquePairMember{partner: second, baseRef: pair.baseRef}
	state.uniquePairs[second] = uniquePairMember{partner: first, baseRef: pair.baseRef}
}

/*
================
freePairPartnerNest

One of a pair falls: the other copy stops counting on its nest, so the
species' next spawn may take any of its points, that one too. Its own death
then finds nothing left to book. Runs before the fallen copy's own nest
death, which schedules that spawn.
================
*/
func (state *divisionMonsterState) freePairPartnerNest(gid uint32) {
	member, paired := state.uniquePairs[gid]
	if !paired || !state.pairWhole(member) {
		return
	}
	index, attached := state.gidNests[member.partner]
	if !attached {
		index, attached = state.heldNestOf(member.partner)
	}
	if attached && state.nests[index].live > 0 {
		state.nests[index].live--
	}
}

/*
================
pairWhole

Whether the other copy of this one still lives.
================
*/
func (state *divisionMonsterState) pairWhole(member uniquePairMember) bool {
	_, living := state.uniquePairs[member.partner]
	return living
}

/*
================
clearLeftoverCopy

The unique at this nest is due while a copy of its last pair may still
stand. Reports whether the spawn may go on: the copy leaves, with its
minions, unless it is being fought.
================
*/
func (s *MonsterState) clearLeftoverCopy(state *divisionMonsterState, nest monster.NestRow) bool {
	gid, ok := state.leftoverCopy(nest.RefObjID)
	if !ok {
		return true
	}
	row, ok := state.instances.lookup(gid)
	if !ok {
		delete(state.uniquePairs, gid)
		return true
	}
	// A monster keeps its opponents while it has a target; one without
	// health waits for its kill to be settled.
	if row.CurrentHP == 0 || row.Opponents != ([2]monster.Opponent{}) {
		return false
	}
	s.removeSilentlyLocked(state, gid, row)
	return true
}

/*
================
leftoverCopy

The living copy of this base whose other half is gone.
================
*/
func (state *divisionMonsterState) leftoverCopy(baseRef uint32) (uint32, bool) {
	for gid, member := range state.uniquePairs {
		if member.baseRef == baseRef && !state.pairWhole(member) {
			return gid, true
		}
	}
	return 0, false
}
