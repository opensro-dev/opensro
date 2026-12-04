/*
===========================================================================

cave_floor_points.go - every walkable cell centre of one cave floor

A read-only view of a cave floor's walkable meshes for offline tools: the
Jangan cave generator (cmd/tools/jangan-cave-nests) places the extra
Ch'in Tomb nests (port-only, not native) among these points, so every
anchor stands on a cell the movers can walk.

===========================================================================
*/
package movement

/*
================
WaterValidator.CaveFloorPoints

The world centre (x, y, z) of every walkable cell of the floor regionID
projects onto, or nil when the floor has no loaded surface.
================
*/
func (v *WaterValidator) CaveFloorPoints(regionID uint16) [][3]float64 {
	surface := v.caveSurface(regionID)
	if surface == nil {
		return nil
	}
	var points [][3]float64
	for b := range surface.blocks {
		for m, mesh := range surface.blocks[b].meshes {
			for c := range mesh.cellA {
				x, y, z := surface.cellCentroid(caveCell{block: b, mesh: m, cell: c})
				points = append(points, [3]float64{x, y, z})
			}
		}
	}
	return points
}
