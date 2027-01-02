/*
===========================================================================

open_ground.go - whether a point can be walked to from the country around

A mountain top can hold walkable tiles that no path reaches: every tile
around them is blocked. Something the players must walk to (a treasure
chest, an Enraged unique) may not stand there.

Port-only, custom: the placements that ask are the port's own events. The
original places its monsters without asking.

===========================================================================
*/
package movement

import (
	"math"

	"opensro.online/server/internal/game/world/simulation"
)

// openGroundTiles is how many joined walkable tiles make open country. The
// closed hilltops the live Treasure Rush of 2 January 2027 placed chests on
// hold 91 and 891. The smallest ground where the original's field uniques
// live, Lord Yarkan's in the Niya Remains, holds 3299 and must pass.
const openGroundTiles = 2048

/*
================
WaterValidator.OpenGround

Whether the point's walkable tile is joined to open country. A point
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
	return len(v.connectedTiles(tile, grid.tilesPerAxis, openGroundTiles)) >= openGroundTiles
}
