/*
===========================================================================

open_ground.go - whether a point can be walked to from the country around

A mountain top can hold walkable tiles that no path reaches: every tile
around them is blocked. A tree's closed outline can stand around a point
too, even where its mesh lies too deep under a slope for
InsideClosedObject. Something the players must walk to (a treasure chest,
an Enraged unique) may not stand in either.

Port-only, custom: the placements that ask are the port's own events. The
original places its monsters without asking.

===========================================================================
*/
package movement

import (
	"math"

	"opensro.online/server/internal/game/world/simulation"
)

// openGroundTiles is how many joined walkable tiles make open country.
// Closed mountain tops reach 3669 tiles (region 0x649A); the smallest
// ground with many of the original's nests, a terrace north of Jangan,
// holds 5173. Lord Yarkan's own ground (3299) is refused with the tops.
const openGroundTiles = 4096

// openGroundWalk is how far out the walks towards a point start, and
// openGroundWalks how many directions they come from.
const (
	openGroundWalk  = 150.0
	openGroundWalks = 8
)

/*
================
WaterValidator.OpenGround

Whether the point's walkable tile is joined to open country and a walk
from outside arrives at the point. A point
without walkability data, or on a blocked tile (an object's surface above
it was admitted by the caller), is not judged: true.
================
*/
func (v *WaterValidator) OpenGround(at simulation.Spawn) bool {
	surface := v.surfaceForRegion(at.RegionID)
	if surface == nil {
		return true
	}
	sectorX, sectorY := simulation.SectorX(at.RegionID), simulation.SectorY(at.RegionID)
	grid := surface.blockedByOffset[offsetKey(
		sectorX-simulation.SectorX(surface.seedRegionID), sectorY-simulation.SectorY(surface.seedRegionID))]
	if grid == nil || grid.tileSize <= 0 {
		return true
	}
	tile := globalTile{
		x: sectorX*grid.tilesPerAxis + int(math.Floor(at.X/grid.tileSize)),
		z: sectorY*grid.tilesPerAxis + int(math.Floor(at.Z/grid.tileSize)),
	}
	if walkable, known := v.globalTileWalkable(tile, grid.tilesPerAxis); !known || !walkable {
		return true
	}
	return v.walkArrives(at) && len(v.connectedTiles(tile, grid.tilesPerAxis, openGroundTiles)) >= openGroundTiles
}

/*
================
WaterValidator.walkArrives

Whether a straight walk from any of the directions around reaches the
point. A closed outline around it refuses them all.
================
*/
func (v *WaterValidator) walkArrives(at simulation.Spawn) bool {
	for i := range openGroundWalks {
		sin, cos := math.Sincos(2 * math.Pi * float64(i) / openGroundWalks)
		from := simulation.NormalizeSpawnFrame(simulation.Spawn{
			RegionID: at.RegionID, X: at.X + cos*openGroundWalk, Z: at.Z + sin*openGroundWalk})
		ground, known := v.TerrainHeightAt(from.RegionID, from.X, from.Z)
		if !known {
			continue
		}
		from.Y = ground
		if v.ClipMovementPath(from, at).Outcome != ClipBlocked {
			return true
		}
	}
	return false
}
