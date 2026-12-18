/*
===========================================================================

world_return.go - live region tracking for saved return locations

Updates each admitted player's bound region on periodic ticks and movement
segment transitions, saving outdoor layer-1 return locations under the
character store door.

===========================================================================
*/

package action

import (
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
advanceResidentRegions

advanceResidentRegions is the population owner's live-region update, not
an AOI query. Sample the interpolated position under the character store
door. Neither a future goal nor a presentation snapshot can save a
return location. Natively the movement step makes that call after assigning the live pose.
================
*/
func (rt *Runtime) advanceResidentRegions(nowMs int64) {
	var keys []string
	rt.characterAdmissions.Range(func(key, _ any) bool {
		keys = append(keys, key.(string))
		return true
	})
	sort.Strings(keys)
	for _, key := range keys {
		value, exists := rt.characterAdmissions.Load(key)
		if !exists {
			continue
		}
		owner := value.(populationAdmission)
		if rt.residentRegionSettled(key, owner, nowMs) {
			continue
		}
		rt.bindResidentRegionInDivision(owner.division, key, nowMs)
	}
}

/*
================
residentRegionSettled

Whether the periodic bind has nothing to do for this admission: the
player already has a bound region and its published world stands in that
region at the tick's time. The full bind would read the same pose under
the division and character doors and return at the same test (#4587).
A world the store does not hold yet is never settled: the bind seeds it
from the character record.
================
*/
func (rt *Runtime) residentRegionSettled(key string, owner populationAdmission, nowMs int64) bool {
	if !owner.regionBound {
		return false
	}
	pose, ok := rt.Worlds.LivePoseAt(key, nowMs)
	return ok && pose.RegionID == owner.region
}

/*
================
bindResidentRegionInDivision
================
*/
func (rt *Runtime) bindResidentRegionInDivision(division, key string, nowMs int64) {
	unlock := rt.lockDivision(division)
	defer unlock()
	// The tick step is this function's only caller, so its write joins
	// the tick's batched commit (#1820).
	rt.bindResidentRegionDeferred(key, nowMs)
}

/*
================
AdvanceResidentRegion

AdvanceResidentRegion settles the old segment's region before a movement
command replaces that segment. A crossing and resteer between two periodic
updates must not erase the region-admission event.
================
*/
func (rt *Runtime) AdvanceResidentRegion(division, name string, nowMs int64) {
	unlock := rt.lockDivision(division)
	defer unlock()
	rt.bindResidentRegion(simulation.WorldKey(division, name), nowMs)
}

/*
================
bindResidentRegion

Caller holds the division operation door. Revalidation prevents a departed
actor from updating a recycled layer's return state.
================
*/
func (rt *Runtime) bindResidentRegion(key string, nowMs int64) {
	rt.bindResidentRegionVia(key, nowMs, rt.deps.Update)
}

/*
================
bindResidentRegionDeferred

bindResidentRegion for tick-only callers (the resident-region step and
the return-scroll completion): its commit joins the tick's batched
commit, instead of a synchronous transaction per region change inside
the tick (#1820). Handler callers keep the immediate door above, so an
answer still follows its commit.
================
*/
func (rt *Runtime) bindResidentRegionDeferred(key string, nowMs int64) {
	rt.bindResidentRegionVia(key, nowMs, rt.deps.UpdateDeferred)
}

/*
================
bindResidentRegionVia

The region binding behind both doors; only the commit timing differs.
================
*/
func (rt *Runtime) bindResidentRegionVia(key string, nowMs int64, door func(*enterworld.Character, string, func() bool) bool) {
	value, exists := rt.characterAdmissions.Load(key)
	if !exists {
		return
	}
	owner := value.(populationAdmission)
	lease, live := rt.CharacterPopulationLease(owner.division, owner.name, owner.session)
	if !live || lease != owner.lease {
		return
	}
	c := rt.findCharacter(owner.division, owner.name)
	if c == nil {
		return
	}
	var pose simulation.Spawn
	var inWorld bool
	rt.deps.Read(owner.division, func() {
		inWorld = instance.ID(domain.CharacterWorldInstance(c)) == lease.ID
		if inWorld {
			// The tick's own time: prepare already stepped the walk.
			pose = rt.Worlds.SnapshotAt(key, func() simulation.WorldState {
				return simulation.SeedWorldState(c)
			}, nowMs).LiveSpawnAt(nowMs)
		}
	})
	if !inWorld {
		return
	}
	if owner.regionBound && owner.region == pose.RegionID {
		return
	}
	definition, exists := instance.Lookup(lease.ID.Definition())
	if !exists {
		return
	}
	if definition.NativeType == 0 && lease.ID.Layer() == 1 {
		saved := domain.SavedReturnLocation{Definition: uint16(definition.ID), RegionID: pose.RegionID,
			X: float32(pose.X), Y: float32(pose.Y), Z: float32(pose.Z)}
		if !door(c, "region-return-location", func() bool {
			if instance.ID(domain.CharacterWorldInstance(c)) != lease.ID {
				return false
			}
			if c.World == nil {
				c.World = &domain.CharacterWorld{}
			}
			c.World.SavedReturn = &saved
			return true
		}) {
			return
		}
	}
	// A crossing (not the first bind of an entry or a world transfer,
	// whose game-ready answer carries the weather) tells the player its
	// new region's weather (weather.go).
	crossed := owner.regionBound
	owner.region, owner.regionBound = pose.RegionID, true
	rt.characterAdmissions.Store(key, owner)
	if crossed {
		rt.noteWeatherCrossing(owner.division, owner.name, pose.RegionID)
	}
}
