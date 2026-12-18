/*
===========================================================================

objectnav_stand.go - selects the nearest native navigation plane at a point

Also the deck-cell helpers that choice rests on: a cell's plane height at a
point and the sealed-lane verdict.

===========================================================================
*/
package movement

import (
	"math"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

// spawnObjectDeckStand resolves the object cell a seed-frame spawn point
// stands on, mirroring the native nearest-Y arbitration. It searches the
// point sector and adjacent placement anchors so an overhanging deck is
// owned by its mesh rather than the terrain below. The formation goal
// probe resolves a surface point up to fifty times per follow step, so
// the scan first asks each set's and placement's reach (objectnav_reach.go)
// whether the point can touch it at all: a missed reach holds no mesh
// whose bounds contain the point, so skipping it cannot change the
// arbitration.
/*
================
spawnObjectDeckStand
================
*/
func (v *WaterValidator) spawnObjectDeckStand(surface *groundSurface, baseX, baseZ, spawnY, terrainY float64) *objectDeckStand {
	terrainDelta := math.Abs(terrainY - spawnY)
	// Native nearest-Y arbitration replaces terrain only for a strictly
	// smaller distance. Zero is already the best possible result.
	if terrainDelta == 0 {
		return nil
	}
	var best *objectDeckStand
	bestDelta := terrainDelta
	point := worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: surface.seedRegionID, X: baseX, Z: baseZ})
	pointSectorX := worldgeom.SectorX(point.RegionID)
	pointSectorZ := worldgeom.SectorY(point.RegionID)
	gridPoint := worldgeom.ExpandGrid(worldgeom.RegionXZ{RegionID: surface.seedRegionID, X: baseX, Z: baseZ})
	probe := func(candidate *groundSurface, anchorX, anchorZ int) {
		dx := anchorX - simulation.SectorX(candidate.seedRegionID)
		dz := anchorZ - simulation.SectorY(candidate.seedRegionID)
		anchorRegion := worldgeom.RegionIDForSectors(anchorX, anchorZ)
		anchorLocal := worldgeom.LocalFromGrid(anchorRegion, gridPoint)
		localX, localZ := anchorLocal.X, anchorLocal.Z
		set, setReach := v.objectNavSetReach(candidate, dx, dz)
		if setReach.missedBy(localX, localZ, localX, localZ) {
			return
		}

		for i := range set {
			if set[i].reach.missedBy(localX, localZ, localX, localZ) {
				continue
			}
			placement := set[i].placement
			// Inverse of the forward yaw+translate transform: object-local
			// point = R(-yaw) * (region point - origin); Y is untouched.
			cosYaw, sinYaw := set[i].cosYaw, set[i].sinYaw
			objectLocalX := cosYaw*(localX-placement.x) + sinYaw*(localZ-placement.z)
			objectLocalZ := -sinYaw*(localX-placement.x) + cosYaw*(localZ-placement.z)
			objectLocalY := spawnY - placement.y
			for meshIndex, mesh := range set[i].meshes {
				if objectLocalX < mesh.minX || objectLocalX > mesh.maxX ||
					objectLocalZ < mesh.minZ || objectLocalZ > mesh.maxZ {
					continue
				}
				if objectLocalY-mesh.maxY > bestDelta || mesh.minY-objectLocalY > bestDelta {
					continue
				}
				candidates := mesh.deckCandidates(objectLocalX, objectLocalZ, v.scanEveryPlacement)
				for k := 0; k < candidates.count; k++ {
					cell := candidates.cell(k)
					cellPlaneY, inside := objectCellPlaneYAt(mesh, cell, objectLocalX, objectLocalZ)
					if !inside {
						continue
					}
					planeY := cellPlaneY + placement.y
					delta := math.Abs(planeY - spawnY)
					if delta < bestDelta {
						bestDelta = delta
						best = &objectDeckStand{set: set, objectIndex: i, mesh: mesh, cellIndex: cell, planeY: planeY, placement: placement, anchorX: float64(anchorX) * simulation.NativeRegionSize, anchorZ: float64(anchorZ) * simulation.NativeRegionSize,
							surface: candidate, setDX: dx, setDZ: dz, meshIndex: meshIndex}
					}
				}
			}
		}
	}

	// probePair asks the anchor's sets on the point's surface and, when
	// that region resolves another one, on the anchor's own surface. The
	// same surface resolves for both on most anchors, and the point's
	// sector was already probed before the walk, so the pair names each
	// (surface, anchor) once: no set is resolved or walked twice (#4587).
	probePair := func(anchorX, anchorZ int) {
		probe(surface, anchorX, anchorZ)
		if other := v.surfaceForRegion(worldgeom.RegionIDForSectors(anchorX, anchorZ)); other != nil && other != surface {
			probe(other, anchorX, anchorZ)
		}
	}

	// FindNavCell queries the point's region first. Neighboring NVMs can
	// repeat this same mesh with unresolved link placeholders; letting a
	// rounded copy win loses the current region's authored portal table.
	probePair(pointSectorX, pointSectorZ)
	if best != nil {
		return best
	}
	for dz := -objectAnchorSearchRadiusSectors; dz <= objectAnchorSearchRadiusSectors; dz++ {
		for dx := -objectAnchorSearchRadiusSectors; dx <= objectAnchorSearchRadiusSectors; dx++ {
			if dx == 0 && dz == 0 {
				continue // the point's sector ran above
			}
			anchorX, anchorZ := pointSectorX+dx, pointSectorZ+dz
			if anchorX < 0 || anchorZ < 0 || anchorX > 0xff || anchorZ > 0xff {
				continue
			}
			probePair(anchorX, anchorZ)
		}
	}
	return best
}

/*
================
ObjectDeckUnder

Whether an object deck cell lies under the point, at most depth below
it, whatever the terrain there: the line-of-sight test's target-cell
tie (constrain.go lineOfSightStep3Clear). Only a deck at or under the
point counts: a deck above it is a roof the point stands beneath.
================
*/
func (v *WaterValidator) ObjectDeckUnder(p simulation.Spawn, depth float64) bool {
	p = simulation.NormalizeSpawnFrame(p)
	surface := v.surfaceForRegion(p.RegionID)
	if surface == nil {
		return false
	}
	bx, bz := seedFrame(surface, p)
	// The nearest-height search over (p.Y-depth, p.Y): centred half a depth down.
	half := depth / 2
	return v.spawnObjectDeckStand(surface, bx, bz, p.Y-half, p.Y) != nil
}

/*
================
rebindStandToSector

The native sector rebinding (the position's sector normalization plus
the terrain's object-by-UID lookup): a multi-sector object is
duplicated into each overlapping sector's NVM with the same world transform and
assetID, while each sector's NVM resolves only the LinkEdges whose target object
is also present in that sector. Rebinding the stand to (sectorX, sectorZ)
recovers that sector's placement copy and link table.
================
*/
func (v *WaterValidator) rebindStandToSector(stand *objectDeckStand, sectorX, sectorZ int) *objectDeckStand {
	if v == nil || stand == nil || stand.surface == nil || sectorX < 0 || sectorZ < 0 || sectorX > 0xff || sectorZ > 0xff {
		return nil
	}
	anchorX := float64(sectorX) * simulation.NativeRegionSize
	anchorZ := float64(sectorZ) * simulation.NativeRegionSize
	if anchorX == stand.anchorX && anchorZ == stand.anchorZ {
		return stand
	}
	wx := stand.anchorX + stand.placement.x
	wy := stand.placement.y
	wz := stand.anchorZ + stand.placement.z
	trySurface := func(surface *groundSurface) *objectDeckStand {
		if surface == nil {
			return nil
		}
		dx := sectorX - simulation.SectorX(surface.seedRegionID)
		dz := sectorZ - simulation.SectorY(surface.seedRegionID)
		set := v.objectNavSetForOffset(surface, dx, dz)
		for i := range set {
			p := set[i].placement
			if p.assetID != stand.placement.assetID || stand.meshIndex >= len(set[i].meshes) {
				continue
			}
			if math.Abs((anchorX+p.x)-wx) > 1e-2 || math.Abs(p.y-wy) > 1e-2 || math.Abs((anchorZ+p.z)-wz) > 1e-2 || math.Abs(p.yaw-stand.placement.yaw) > 1e-4 {
				continue
			}
			next := *stand
			next.set = set
			next.objectIndex = i
			next.mesh = set[i].meshes[stand.meshIndex]
			next.placement = p
			next.anchorX = anchorX
			next.anchorZ = anchorZ
			next.surface = surface
			next.setDX = dx
			next.setDZ = dz
			return &next
		}
		return nil
	}
	if next := trySurface(stand.surface); next != nil {
		return next
	}
	return trySurface(v.surfaceForRegion(simulation.RegionIDForSectors(sectorX, sectorZ)))
}

// ---- the sealed-deck verdict ----

// objectDeckStand is the winning nearest-Y candidate: the object cell the
// spawn stands on, when one beats the terrain plane.
/*
================
objectDeckStand
================
*/
type objectDeckStand struct {
	set              []resolvedObjectNav
	objectIndex      int
	mesh             *objectNavMesh
	cellIndex        int
	planeY           float64
	placement        objectNavPlacement
	anchorX, anchorZ float64 // world-grid origin of the placement's region
	// surface/setDX/setDZ/meshIndex address the stand as a value
	// simulation.NavObjectCell (navowner.go): the cached set is
	// objectNavSetForOffset(surface, setDX, setDZ).
	surface      *groundSurface
	setDX, setDZ int
	meshIndex    int
}

// objectCellPlaneYAt reports whether the object-LOCAL point (lx, lz) lies
// inside cell's XZ triangle and, when it does, the cell plane's
// barycentric Y there. The small negative tolerance absorbs edge-exact
// spawns (the native containment is inclusive at cell borders).
/*
================
objectCellPlaneYAt
================
*/
func objectCellPlaneYAt(mesh *objectNavMesh, cell int, lx, lz float64) (float64, bool) {
	const eps = -1e-4
	a := mesh.cellA[cell]
	b := mesh.cellB[cell]
	cc := mesh.cellC[cell]
	ax, ay, az := float64(mesh.vertices[a*3]), float64(mesh.vertices[a*3+1]), float64(mesh.vertices[a*3+2])
	bx, by, bz := float64(mesh.vertices[b*3]), float64(mesh.vertices[b*3+1]), float64(mesh.vertices[b*3+2])
	cx, cy, cz := float64(mesh.vertices[cc*3]), float64(mesh.vertices[cc*3+1]), float64(mesh.vertices[cc*3+2])
	den := (bz-cz)*(ax-cx) + (cx-bx)*(az-cz)
	if math.Abs(den) < 1e-9 {
		return 0, false
	}
	l0 := ((bz-cz)*(lx-cx) + (cx-bx)*(lz-cz)) / den
	l1 := ((cz-az)*(lx-cx) + (ax-cx)*(lz-cz)) / den
	l2 := 1 - l0 - l1
	if l0 < eps || l1 < eps || l2 < eps {
		return 0, false
	}
	return l0*ay + l1*by + l2*cy, true
}

// objectLaneSealed runs the sealed-lane BFS from startCell: crossing an
// internal edge from its srcCell is blocked by flag 0x2, from its dstCell
// by 0x1 (client CRTNavMeshObj_WalkOwnedCells's side-block bits). The lane is sealed when no OPEN
// outline edge (flags 0x0) belongs to a reachable cell - the only edge
// kind whose reflect path lets the native walk exit the object
// (client CRTNavMeshTerrain_StepPlacedObject's exitObjectToTerrain tail).
/*
================
objectLaneSealed
================
*/
func objectLaneSealed(mesh *objectNavMesh, startCell int) bool {
	return objectLinkedLaneSealed([]resolvedObjectNav{{meshes: []*objectNavMesh{mesh}}}, 0, mesh, startCell)
}
