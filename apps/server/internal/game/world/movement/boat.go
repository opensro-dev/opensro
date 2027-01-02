/*
===========================================================================
boat.go - authoritative water routes (port-only, not native)
===========================================================================
*/
package movement

import (
	"math"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
BoatSurface

A water block may cover dry land. Require a submerged bed beneath it.
================
*/
func (v *WaterValidator) BoatSurface(p simulation.Spawn) (float64, bool) {
	if p.RegionID&0x8000 != 0 {
		return 0, false
	}
	s := v.surfaceForRegion(p.RegionID)
	if s == nil {
		return 0, false
	}
	local := simulation.RegionLocalToSeedLocal(s.seedRegionID, p.RegionID, simulation.Vec3{X: p.X, Z: p.Z}, s.regionSize)
	h, wet := s.waterSurfaceHeightAt(local.X, local.Z)
	bed, known := s.terrainHeightAt(local.X, local.Z)
	if !wet || !known || !(h-bed >= 8) {
		return 0, false
	}
	p.Y = h
	_, inside := v.InsideClosedObject(p)
	// Open pier decks have links to land and are excluded by InsideClosedObject.
	// Check the space from just under the waterline through the rigging.
	p.Y = h + 240
	return h, !inside && !v.ObjectDeckUnder(p, 244)
}

/*
================
sail

Bound work per click and stop short of shore. Ignore the supplied Y.
The ship pivots around its centre. Sample the waterline in the new
heading before accepting a turn, then sweep its leading edge. The shorter
outer tracks follow the taper of the bow.
================
*/
func (rt *Runtime) sail(from, to simulation.Spawn) (simulation.Spawn, simulation.NavWalk, *simulation.MoveError) {
	refusal := &simulation.MoveError{NativeErrorCode: simulation.NativeErrorInvalidRequest, Reason: "boatRoute"}
	distance := simulation.WorldDistance2D(from, to)
	if !(distance >= 1 && distance <= 1000) || to.RegionID&0x8000 != 0 {
		return from, simulation.NavWalk{}, refusal
	}
	dest := simulation.RegionLocalToSeedLocal(from.RegionID, to.RegionID, simulation.Vec3{X: to.X, Z: to.Z}, simulation.NativeRegionSize)
	dx, dz := (dest.X-from.X)/distance, (dest.Z-from.Z)/distance
	last := from
	steps := int(math.Ceil(distance / 10))
	wet := func(p simulation.Spawn, ahead, side float64) bool {
		p.X += dx*ahead - dz*side
		p.Z += dz*ahead + dx*side
		x, z := innLocal(p)
		if (z < 112 && onPier(x, z)) || simulation.Quay(x, z) {
			return false
		}
		h, ok := rt.BoatSurface(simulation.NormalizeSpawnFrame(p))
		return ok && math.Abs(h-from.Y) <= 1
	}
	// Check the forward half before a turn. A stern already over shallow
	// water must be able to pull away. Each new strip is checked at the bow.
	tracks := [...]struct{ side, reach float64 }{{0, 230}, {24, 210}, {48, 200}, {68, 165}, {80, 110}, {89, 46}}
	clearStrip := func(side, reach float64) bool {
		for z := 0.0; z <= reach; z += 10 {
			if !wet(from, z, side) || (side != 0 && !wet(from, z, -side)) {
				return false
			}
		}
		return true
	}
	for _, track := range tracks {
		if !clearStrip(track.side, track.reach) {
			return from, simulation.NavWalk{}, refusal
		}
	}
	clearBow := func(p simulation.Spawn) bool {
		for _, track := range tracks {
			if !wet(p, track.reach, track.side) || (track.side != 0 && !wet(p, track.reach, -track.side)) {
				return false
			}
		}
		return true
	}
	for i := 1; i <= steps; i++ {
		p := from
		p.X += dx * distance * float64(i) / float64(steps)
		p.Z += dz * distance * float64(i) / float64(steps)
		if !clearBow(p) {
			break
		}
		p = simulation.NormalizeSpawnFrame(p)
		h, ok := rt.BoatSurface(p)
		if !ok || math.Abs(h-from.Y) > 1 {
			break
		}
		p.Y = h
		last = p
	}
	if last == from {
		return from, simulation.NavWalk{}, refusal
	}
	return last, simulation.NavWalk{}, nil
}
