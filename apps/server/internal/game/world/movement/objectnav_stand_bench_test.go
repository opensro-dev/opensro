/*
===========================================================================

objectnav_stand_bench_test.go - what one deck-stand probe costs

spawnObjectDeckStand resolves the object deck under a point over the
point's sector and its eight neighbours, on the point's surface and on
each anchor region's own surface. The live tick calls it for every
movement goal probe (the caravan formation up to fifty times per follow
step), so this measures one probe over a fixed grid of Jangan standing
points, each asking for a deck half a unit above the terrain.

===========================================================================
*/
package movement

import (
	"math"
	"slices"
	"testing"

	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
benchStandRequests

A fixed grid of Jangan standing points as (surface, baseX, baseZ, y):
each spawns half a unit over the terrain, so every probe walks its
anchor neighbourhood (a zero delta returns at once).
================
*/
func benchStandRequests(b testing.TB, v *WaterValidator) (*groundSurface, [][4]float64) {
	surface := v.surfaceForRegion(benchRouteRegion)
	if surface == nil {
		b.Fatal("Jangan has no surface")
	}
	offsetX := float64(simulation.SectorX(benchRouteRegion)-simulation.SectorX(surface.seedRegionID)) * surface.regionSize
	offsetZ := float64(simulation.SectorY(benchRouteRegion)-simulation.SectorY(surface.seedRegionID)) * surface.regionSize
	var requests [][4]float64
	for z := 60.0; z < 1920; z += 120 {
		for x := 60.0; x < 1920; x += 120 {
			y, ok := v.TerrainHeightAt(benchRouteRegion, x, z)
			if !ok {
				continue
			}
			requests = append(requests, [4]float64{x + offsetX, z + offsetZ, y, y + 0.5})
		}
	}
	if len(requests) == 0 {
		b.Fatal("no Jangan standing points")
	}
	return surface, requests
}

/*
================
BenchmarkObjectDeckStandProbe
================
*/
func BenchmarkObjectDeckStandProbe(b *testing.B) {
	v := realAuthorityValidator(b)
	surface, requests := benchStandRequests(b, v)
	for _, r := range requests {
		v.spawnObjectDeckStand(surface, r[0], r[1], r[3], r[2]) // warm every set
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		r := requests[i%len(requests)]
		v.spawnObjectDeckStand(surface, r[0], r[1], r[3], r[2])
	}
}

/*
================
TestObjectDeckStandMatchesTheNeighbourhoodScan

Every Jangan probe resolves the same deck as a scan that asks every
(surface, anchor) pair directly, duplicates included.
================
*/
func TestObjectDeckStandMatchesTheNeighbourhoodScan(t *testing.T) {
	v := realAuthorityValidator(t)
	surface, requests := benchStandRequests(t, v)
	for _, r := range requests {
		got := v.spawnObjectDeckStand(surface, r[0], r[1], r[3], r[2])
		want := legacyDeckStandScan(v, surface, r[0], r[1], r[3], r[2])
		if (got == nil) != (want == nil) {
			t.Fatalf("point %v: got %v, want %v", r, got, want)
		}
		if got == nil {
			continue
		}
		if got.objectIndex != want.objectIndex || got.meshIndex != want.meshIndex || got.cellIndex != want.cellIndex ||
			math.Float64bits(got.planeY) != math.Float64bits(want.planeY) {
			t.Fatalf("point %v: got %+v, want %+v", r, got, want)
		}
	}
}

/*
================
legacyDeckStandScan

spawnObjectDeckStand as it walked before the duplicate probes were
skipped: every anchor asks the point's surface and the anchor region's
own surface, with a checked list to drop the repeated pairs. The parity
reference for TestObjectDeckStandMatchesTheNeighbourhoodScan.
================
*/
func legacyDeckStandScan(v *WaterValidator, surface *groundSurface, baseX, baseZ, spawnY, terrainY float64) *objectDeckStand {
	terrainDelta := math.Abs(terrainY - spawnY)
	if terrainDelta == 0 {
		return nil
	}
	var best *objectDeckStand
	bestDelta := terrainDelta
	point := worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: surface.seedRegionID, X: baseX, Z: baseZ})
	pointSectorX, pointSectorZ := worldgeom.SectorX(point.RegionID), worldgeom.SectorY(point.RegionID)
	gridPoint := worldgeom.ExpandGrid(worldgeom.RegionXZ{RegionID: surface.seedRegionID, X: baseX, Z: baseZ})
	var checkedBuf [18]objectNavSetKey
	checked := checkedBuf[:0]

	probe := func(candidate *groundSurface, anchorX, anchorZ int) {
		if candidate == nil {
			return
		}
		dx := anchorX - simulation.SectorX(candidate.seedRegionID)
		dz := anchorZ - simulation.SectorY(candidate.seedRegionID)
		key := objectNavSetKey{surface: candidate, offset: offsetKey(dx, dz)}
		if slices.Contains(checked, key) {
			return
		}
		checked = append(checked, key)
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
						best = &objectDeckStand{set: set, objectIndex: i, mesh: mesh, cellIndex: cell, planeY: planeY, placement: placement,
							anchorX: float64(anchorX) * simulation.NativeRegionSize, anchorZ: float64(anchorZ) * simulation.NativeRegionSize,
							surface: candidate, setDX: dx, setDZ: dz, meshIndex: meshIndex}
					}
				}
			}
		}
	}

	probe(surface, pointSectorX, pointSectorZ)
	probe(v.surfaceForRegion(point.RegionID), pointSectorX, pointSectorZ)
	if best != nil {
		return best
	}
	for dz := -objectAnchorSearchRadiusSectors; dz <= objectAnchorSearchRadiusSectors; dz++ {
		for dx := -objectAnchorSearchRadiusSectors; dx <= objectAnchorSearchRadiusSectors; dx++ {
			anchorX, anchorZ := pointSectorX+dx, pointSectorZ+dz
			if anchorX < 0 || anchorZ < 0 || anchorX > 0xff || anchorZ > 0xff {
				continue
			}
			probe(surface, anchorX, anchorZ)
			probe(v.surfaceForRegion(simulation.RegionIDForSectors(anchorX, anchorZ)), anchorX, anchorZ)
		}
	}
	return best
}
