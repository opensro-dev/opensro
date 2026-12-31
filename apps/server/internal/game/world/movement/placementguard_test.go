/*
===========================================================================

placementguard_test.go - tests for placementguard.go

===========================================================================
*/
package movement

import (
	"testing"

	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	ferryRockRegion       = 0x5B8F
	ferryRockAsset        = 1031
	ferryRockX            = 1880
	ferryRockZ            = 1110
	ferryRecoveryDistance = 10
)

/*
================
TestTransportStandAtTarimFerry

The trade route rock has a closed outline. The adjacent mainland
stand is one metre away and must remain stable on the next query.
================
*/
func TestTransportStandAtTarimFerry(t *testing.T) {
	v := NewAuthorityValidator(gamedatatest.Paths(t).WorldAuthorityDir)
	at := simulation.Spawn{RegionID: ferryRockRegion, X: ferryRockX, Z: ferryRockZ}
	at.Y, _ = v.TerrainHeightAt(at.RegionID, at.X, at.Z)
	if asset, blocked := v.InsideClosedObject(at); !blocked || asset != ferryRockAsset {
		t.Fatal("expected a closed ferry rock", asset, blocked)
	}
	next, ok := v.TransportStand(at)
	if !ok || simulation.WorldDistance2D(at, next) != ferryRecoveryDistance {
		t.Fatalf("no local exit: %+v", next)
	}
	if again, valid := v.TransportStand(next); !valid || again != next {
		t.Fatal("exit was not stable")
	}
	if _, changed, _ := v.RelocateStrandedSpawn(at); changed {
		t.Fatal("cart rescue enabled player rescue")
	}
}

/*
================
TestInsideClosedObjectFindsTheReportedTree

BR-261014-1425-CE1E: the player stood at (1765, 1358) in region 0x5F6A,
inside asset 1160 (a closed tree-trunk pentagon). Its centre is inside;
points just outside each side, and the open ground nearby, are not.
================
*/
func TestInsideClosedObjectFindsTheReportedTree(t *testing.T) {
	v := realAuthorityValidator(t)
	pose := func(x, z float64) simulation.Spawn {
		return simulation.Spawn{RegionID: 0x5F6A, X: x, Y: 4015, Z: z}
	}
	for _, in := range [][2]float64{{1765, 1358}, {1770, 1360}, {1774, 1360}} {
		if asset, inside := v.InsideClosedObject(pose(in[0], in[1])); !inside || asset != 1160 {
			t.Fatalf("(%v, %v): asset %d inside %v, want asset 1160 inside", in[0], in[1], asset, inside)
		}
	}
	for _, out := range [][2]float64{{1764, 1358}, {1776, 1360}, {1770, 1353}, {1770, 1367}, {1750, 1358}} {
		if asset, inside := v.InsideClosedObject(pose(out[0], out[1])); inside {
			t.Fatalf("(%v, %v): reported inside asset %d", out[0], out[1], asset)
		}
	}
}

/*
================
TestClosedMeshNeedsEveryOutlineEdgeBlocking
================
*/
func TestClosedMeshNeedsEveryOutlineEdgeBlocking(t *testing.T) {
	mesh := &objectNavMesh{
		vertices: []float32{0, 0, 0, 10, 0, 0, 0, 0, 10},
		cellA:    []uint16{0}, cellB: []uint16{1}, cellC: []uint16{2},
		outline: objectNavEdges{flags: []byte{0x03, 0x02, 0x01}},
	}
	if !closedMesh(mesh) || !meshCellContains(mesh, 2, 2) {
		t.Fatal("a fully blocking triangle must be closed and contain (2, 2)")
	}
	if meshCellContains(mesh, 8, 8) || meshCellContains(mesh, 5, 0) {
		t.Fatal("outside or on an edge is not inside")
	}
	mesh.outline.flags[1] = 0
	if closedMesh(mesh) {
		t.Fatal("an open outline edge makes the mesh walkable from outside")
	}
}

/*
================
TestRelocateStrandedSpawnLeavesTheReportedTree

The relog rescue for BR-261014-1425-CE1E: a spawn inside asset 1160 at
ground height (the stand the sealed-deck test lets through, as it sits on
the terrain under the object's surface) is stranded and moves to a nearby
point outside every closed object, which is itself not stranded. With
SRO_CLOSED_OBJECT_RESCUE off the pose passes through, as before the rule.
================
*/
func TestRelocateStrandedSpawnLeavesTheReportedTree(t *testing.T) {
	v := realAuthorityValidator(t)
	ground, ok := v.TerrainHeightAt(0x5F6A, 1765, 1358)
	if !ok {
		t.Fatal("no terrain height under the reported tree")
	}
	trunk := simulation.Spawn{RegionID: 0x5F6A, X: 1765, Y: ground, Z: 1358, Angle: 9}
	if _, stranded, _ := v.RelocateStrandedSpawn(trunk); stranded {
		t.Fatal("with the rule off, the trunk pose must pass through")
	}
	v.SetClosedObjectRescue(true)
	rescued, stranded, found := v.RelocateStrandedSpawn(trunk)
	if !stranded || !found {
		t.Fatalf("inside the trunk: stranded=%v found=%v, want both", stranded, found)
	}
	if asset, inside := v.InsideClosedObject(rescued); inside {
		t.Fatalf("rescued into asset %d at %+v", asset, rescued)
	}
	if _, again, _ := v.RelocateStrandedSpawn(rescued); again {
		t.Fatalf("the rescue point is itself stranded: %+v", rescued)
	}
	if dist := simulation.WorldDistance2D(trunk, rescued); dist > 40 {
		t.Fatalf("rescue moved %.1f units, want the nearest tile outside the trunk", dist)
	}
	if rescued.Angle != trunk.Angle {
		t.Fatalf("rescue must keep the facing, got %d", rescued.Angle)
	}
	open := simulation.Spawn{RegionID: 0x5F6A, X: 1750, Y: ground, Z: 1358}
	if _, stranded, _ := v.RelocateStrandedSpawn(open); stranded {
		t.Fatal("open ground beside the tree must pass through")
	}
}

/*
================
TestInsideClosedObjectIgnoresAPoseFarAboveIt

A pose over the trunk's footprint but far above its cells (a bridge or a
deck over it) is not enclosed; one at the trunk's own height is.
================
*/
func TestInsideClosedObjectIgnoresAPoseFarAboveIt(t *testing.T) {
	v := realAuthorityValidator(t)
	ground, ok := v.TerrainHeightAt(0x5F6A, 1765, 1358)
	if !ok {
		t.Fatal("no terrain height under the reported tree")
	}
	at := func(y float64) simulation.Spawn {
		return simulation.Spawn{RegionID: 0x5F6A, X: 1765, Y: y, Z: 1358}
	}
	if _, inside := v.InsideClosedObject(at(ground)); !inside {
		t.Fatal("the trunk's own height must be enclosed")
	}
	for _, y := range []float64{ground + 40, ground - 40} {
		if asset, inside := v.InsideClosedObject(at(y)); inside {
			t.Fatalf("y %.1f (ground %.1f) reported inside asset %d", y, ground, asset)
		}
	}
}

/*
================
TestRelocateStrandedSpawnSkipsAnEnclosedTileCentre

The tile centre (1050, 410) of region 0x5F6A lies inside a closed trunk
(asset 1160), so for a spawn inside that trunk the nearest candidate, its
own tile, is enclosed at terrain height. The rescue must pass over it to a
centre outside every closed object.
================
*/
func TestRelocateStrandedSpawnSkipsAnEnclosedTileCentre(t *testing.T) {
	v := realAuthorityValidator(t)
	v.SetClosedObjectRescue(true)
	ground, ok := v.TerrainHeightAt(0x5F6A, 1050, 410)
	if !ok {
		t.Fatal("no terrain height at the enclosed tile centre")
	}
	trunk := simulation.Spawn{RegionID: 0x5F6A, X: 1050, Y: ground, Z: 410}
	if asset, inside := v.InsideClosedObject(trunk); !inside || asset != 1160 {
		t.Fatalf("the tile centre is not inside asset 1160: asset %d inside %v", asset, inside)
	}
	rescued, stranded, found := v.RelocateStrandedSpawn(trunk)
	if !stranded || !found {
		t.Fatalf("stranded=%v found=%v, want both", stranded, found)
	}
	if asset, inside := v.InsideClosedObject(rescued); inside {
		t.Fatalf("rescued into asset %d at %+v", asset, rescued)
	}
	if _, again, _ := v.RelocateStrandedSpawn(rescued); again {
		t.Fatalf("the rescue point is itself stranded: %+v", rescued)
	}
}

/*
================
TestOpenRoomsOpensTheTrialArenasOnly

The two trial arenas are one walled object each, whose cells are the
floor (the stands are quest.HwanTrialStands). Opened, their stands are
free; a rock elsewhere is still a closed object.
================
*/
func TestOpenRoomsOpensTheTrialArenasOnly(t *testing.T) {
	// The arenas' regions come with the Blue Berserk quests.
	clientdata.RequireGameDataImport(t, "cap110-quest-monsters")
	v := NewAuthorityValidator(gamedatatest.Paths(t).WorldAuthorityDir)
	stands := []simulation.Spawn{
		{RegionID: 22966, X: 1043, Y: 52, Z: 1087},
		{RegionID: 22454, X: 1195, Y: 91, Z: 653},
	}
	for _, stand := range stands {
		if _, inside := v.InsideClosedObject(stand); !inside {
			t.Fatalf("control: the arena stand %+v is not inside its walled object", stand)
		}
	}
	v.OpenRooms(stands)
	for _, stand := range stands {
		if asset, inside := v.InsideClosedObject(stand); inside {
			t.Fatalf("the arena stand %+v still counts as inside asset %d", stand, asset)
		}
	}
	rock := simulation.Spawn{RegionID: ferryRockRegion, X: ferryRockX, Z: ferryRockZ}
	rock.Y, _ = v.TerrainHeightAt(rock.RegionID, rock.X, rock.Z)
	if asset, inside := v.InsideClosedObject(rock); !inside || asset != ferryRockAsset {
		t.Fatalf("the ferry rock opened with the arenas: asset %d inside %t", asset, inside)
	}
}
