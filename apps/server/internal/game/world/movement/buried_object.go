/*
===========================================================================

buried_object.go - an object that lies as a whole deep under the ground

Port-only, not native: such an object walls no walker on the terrain above
it (#3667). The client's twin is buried-object.ts.

===========================================================================
*/
package movement

import (
	"math"

	"opensro.online/server/internal/game/world/simulation"
)

// buriedOutlineDepthUnits is how far below the ground an object's whole
// outline must lie before its walls no longer meet a terrain walker
// (outlineBuried). Port-only, not native. Trees and rocks on a slope reach
// tens of units into it and still stand in view: of the 2,088 shipped
// placements whose outline is wholly 10 to 100 under the ground, 2,059 rise
// out of it. The buried tree of #3667 lies 127 under its road.
const buriedOutlineDepthUnits = 100.0

/*
================
outlineBuried

Whether the object's whole outline lies more than buriedOutlineDepthUnits
under the ground: no part of it can meet a walker on the terrain. One vertex
nearer the surface, or one without known ground, keeps every wall.
================
*/
func outlineBuried(mesh *objectNavMesh, terrainYAt func(x, z float64) (float64, bool)) bool {
	buried := func(vertex uint16) bool {
		at := int(vertex) * 3
		x, y, z := float64(mesh.vertices[at]), float64(mesh.vertices[at+1]), float64(mesh.vertices[at+2])
		groundY, ok := terrainYAt(x, z)
		return ok && groundY-y > buriedOutlineDepthUnits
	}
	edges := &mesh.outline
	for i := range edges.vertA {
		if !buried(edges.vertA[i]) || !buried(edges.vertB[i]) {
			return false
		}
	}
	return len(edges.vertA) > 0
}

/*
================
groundUnder

The terrain height at a world point. A surface knows only its own region's
ground, so an object that reaches over the border is asked for in the
region it reaches into.
================
*/
func (v *WaterValidator) groundUnder(surface *groundSurface, worldX, worldZ float64) (float64, bool) {
	if groundY, ok := surface.terrainHeightAt(surfaceBaseAt(surface, worldX, worldZ)); ok {
		return groundY, true
	}
	sectorX := math.Floor(worldX / simulation.NativeRegionSize)
	sectorZ := math.Floor(worldZ / simulation.NativeRegionSize)
	if sectorX < 0 || sectorX > 0xff || sectorZ < 0 || sectorZ > 0x7f {
		return 0, false
	}
	region := simulation.RegionIDForSectors(int(sectorX), int(sectorZ))
	return v.TerrainHeightAt(region, worldX-sectorX*simulation.NativeRegionSize, worldZ-sectorZ*simulation.NativeRegionSize)
}
