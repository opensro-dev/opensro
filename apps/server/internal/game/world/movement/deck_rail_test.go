/*
===========================================================================

deck_rail_test.go - a closed deck rail holds the walker who stands on the deck

The Shipwreck's decks stand 900 above the sea floor, some a few units apart
and many stored once per region they reach. Walks that aimed past a closed
rail ended on the sea floor.

===========================================================================
*/
package movement

import (
	"encoding/base64"
	"fmt"
	"math"
	"testing"

	"opensro.online/server/internal/game/world/simulation"
)

const (
	railDeckY    = 10.0 // the decks' height; the ground is at 0
	railDeckHalf = 20.0 // half a deck's side (deckPayload)
	railRegion   = 0x6B4F
	railEast     = 0x6B50
)

/*
================
railDeckWorld

Two flat regions side by side, each with its placements of one 40x40 deck.
================
*/
func railDeckWorld(t *testing.T, deck []byte, west, east string) *WaterValidator {
	t.Helper()
	root := t.TempDir()
	const axis = 96
	ground := fmt.Sprintf(`"heightMap": %q, "blockedTiles": %q, "tileCellIds": %q, "cells": {"count": 1}`,
		encodeHeightMap(make([]float32, 97*97)),
		base64.StdEncoding.EncodeToString(make([]byte, axis*axis)),
		base64.StdEncoding.EncodeToString(make([]byte, axis*axis*4)))
	catalog, regions := "", ""
	for i, objects := range []string{west, east} {
		id := fmt.Sprintf("0x%04x", railRegion+i)
		bundle := fmt.Sprintf("/assets/world/outdoor/regions/region-%04x.json", railRegion+i)
		if i > 0 {
			catalog, regions = catalog+",", regions+","
		}
		catalog += fmt.Sprintf(`%q: [{"id": %q, "seedRegionId": %q, "worldRegionsPublicPath": "/assets/world/outdoor/world-regions.json", "bundlePublicPath": %q}]`, id, id, id, bundle)
		regions += fmt.Sprintf(`{"id": %q, "bundlePublicPath": %q}`, id, bundle)
		writeTestAsset(t, root, bundle[1:], fmt.Sprintf(`{
			"source": {"sectorId": %q, "sectorX": %d, "sectorY": 107},
			"terrain": {"sectors": [{"sectorX": %d, "sectorY": 107, "blocks": []}]},
			"objects": {"resourceIndexPublicPath": "/assets/world/outdoor/object-resources.json"},
			"navmesh": {"regionSize": 1920, "tileSize": 20, "tilesPerAxis": 96, "heightMapAxisVertices": 97, "regions": [
				{"dx": 0, "dz": 0, "regionId": %d, %s, "objects": [%s]}
			]}
		}`, id, 79+i, 79+i, railRegion+i, ground, objects))
	}
	writeTestAsset(t, root, "assets/world/world-region-catalog.json", fmt.Sprintf(`{"regionsById": {%s}}`, catalog))
	writeTestAsset(t, root, "assets/world/outdoor/world-regions.json", fmt.Sprintf(`{"regionSize": 1920, "seedRegionId": "0x0000", "regions": [%s]}`, regions))
	writeTestAsset(t, root, "assets/world/outdoor/object-resources.json", `{
		"bsr": [{"objectId": 700, "renderMeshSection": {"paths": ["prim/mesh/test/rail_deck.bms"]}}],
		"meshFiles": [{"sourcePath": "prim/mesh/test/rail_deck.bms", "publicPath": "/assets/world/outdoor/object-meshes/rail_deck.json"}]
	}`)
	writeTestAsset(t, root, "assets/world/outdoor/object-meshes/rail_deck.json", meshJSON(deck))
	return NewWaterValidator(root)
}

/*
================
railDeckAt

Linkable, like the Shipwreck's decks: an unlinked closed object is a wall
even to a walker on another deck (closedWallAtStand).
================
*/
func railDeckAt(x float64) string {
	return fmt.Sprintf(`{"assetId": 700, "x": %v, "y": %v, "z": 500, "yaw": 0, "linkEdgeCount": 1}`, x, railDeckY)
}

/*
================
assertHeldByRail

A walk from the deck toward to stops on the deck, just short of its east
rail (railX, in the west region's frame).
================
*/
func assertHeldByRail(t *testing.T, v *WaterValidator, from, to simulation.Spawn, railX float64) {
	t.Helper()
	owner, y, ok := v.ResolveNavOwner(from, simulation.NavOwner{})
	if !ok || owner.Kind != simulation.NavOwnerObject {
		t.Fatalf("the walk must start on the deck, got owner %+v", owner)
	}
	from.Y = y
	report := v.ClipMovementPathFromGated(from, owner, to, simulation.GateRule{})
	rest := report.Rest
	x := rest.X + float64(simulation.SectorX(rest.RegionID)-simulation.SectorX(from.RegionID))*simulation.NativeRegionSize
	if report.Outcome != ClipBlocked || report.RestOwner.Kind != simulation.NavOwnerObject || math.Abs(rest.Y-railDeckY) > 0.01 {
		t.Fatalf("the rail must hold the walker on the deck: %s at x %.2f y %.2f, owner %+v", report.Outcome, x, rest.Y, report.RestOwner)
	}
	if x > railX || x < railX-1 {
		t.Fatalf("rest x %.3f, want just inside the rail at %.3f", x, railX)
	}
}

/*
================
TestDeckRailHoldsWalkerBesideAnotherDeck

The next deck stands four units past the rail. Its own rail is only met
from the terrain, so it must not answer before the walker's deck does.
================
*/
func TestDeckRailHoldsWalkerBesideAnotherDeck(t *testing.T) {
	const deckX, gap = 500.0, 4.0
	v := railDeckWorld(t, deckPayload(false), railDeckAt(deckX+2*railDeckHalf+gap)+","+railDeckAt(deckX), "")
	from := simulation.Spawn{RegionID: railRegion, X: deckX, Y: railDeckY, Z: 503}
	for _, reach := range []float64{railDeckHalf + gap/2, 2*railDeckHalf + gap, 200} {
		to := from
		to.X += reach
		assertHeldByRail(t, v, from, to, deckX+railDeckHalf)
	}
}

/*
================
TestDeckRailHoldsWalkerAcrossRegions

One deck over a region border, placed once in each region and rounded
apart there. The walk changes to the second copy on the way to the rail.
================
*/
func TestDeckRailHoldsWalkerAcrossRegions(t *testing.T) {
	const deckX = 1915.0
	for _, apart := range []float64{-0.005, 0, 0.005} {
		v := railDeckWorld(t, deckPayload(false), railDeckAt(deckX), railDeckAt(deckX-simulation.NativeRegionSize+apart))
		from := simulation.Spawn{RegionID: railRegion, X: 1900, Y: railDeckY, Z: 503}
		to := simulation.Spawn{RegionID: railEast, X: 60, Y: railDeckY, Z: 508}
		assertHeldByRail(t, v, from, to, deckX+railDeckHalf+math.Abs(apart))
	}
}

/*
================
TestDeckWalkAcrossCornerStaysOnDeck

Four cells meet in the deck's middle. A walk straight over that corner goes
from the west cell to the east one, which share no edge. Native 428930 looks
for the edge the step crosses and keeps the cell when there is none; it never
leaves the deck there.
================
*/
func TestDeckWalkAcrossCornerStaysOnDeck(t *testing.T) {
	const deckX = 500.0
	vertices := [][3]float32{{-20, 0, -20}, {20, 0, -20}, {20, 0, 20}, {-20, 0, 20}, {0, 0, 0}}
	cells := [][3]uint16{{0, 1, 4}, {1, 2, 4}, {2, 3, 4}, {3, 0, 4}}
	outline := []testNavEdge{{0, 1, 0, 0xffff, 0x3}, {1, 2, 1, 0xffff, 0x3}, {2, 3, 2, 0xffff, 0x3}, {3, 0, 3, 0xffff, 0x3}}
	world := func(east byte) *WaterValidator {
		internal := []testNavEdge{{1, 4, 0, 1, east}, {2, 4, 1, 2, east}, {3, 4, 2, 3, 0}, {0, 4, 3, 0, 0}}
		return railDeckWorld(t, encodeObjectNavPayload(vertices, cells, outline, internal), railDeckAt(deckX), "")
	}
	v := world(0)
	from := simulation.Spawn{RegionID: railRegion, X: deckX - 10, Y: railDeckY, Z: 500}
	to := from
	to.X += 20
	owner, _, _ := v.ResolveNavOwner(from, simulation.NavOwner{})
	report := v.ClipMovementPathFromGated(from, owner, to, simulation.GateRule{})
	if report.Outcome != ClipArrived || report.RestOwner.Kind != simulation.NavOwnerObject || math.Abs(report.Rest.Y-railDeckY) > 0.01 {
		t.Fatalf("the walk must arrive on the deck: %s at %+v, owner %+v", report.Outcome, report.Rest, report.RestOwner)
	}
	to.X = deckX + 60
	assertHeldByRail(t, v, from, to, deckX+railDeckHalf)
	// The east cell closed off: the corner holds the walker, on the deck.
	assertHeldByRail(t, world(0x3), from, to, deckX)
}

/*
================
TestClosedObjectOnADeckLeavesTheWalkerOnTheDeck

An unlinked closed object half a unit higher than the deck stands on it. Its
wall holds the walker (closedWallAtStand), who rests on the deck and not on
the ground below.
================
*/
func TestClosedObjectOnADeckLeavesTheWalkerOnTheDeck(t *testing.T) {
	const deckX, closedX = 500.0, 535.0
	closed := fmt.Sprintf(`{"assetId": 700, "x": %v, "y": %v, "z": 500, "yaw": 0}`, closedX, railDeckY+0.5)
	v := railDeckWorld(t, deckPayload(false), closed+","+railDeckAt(deckX), "")
	from := simulation.Spawn{RegionID: railRegion, X: deckX - 5, Y: railDeckY, Z: 503}
	to := from
	to.X = closedX
	owner, _, _ := v.ResolveNavOwner(from, simulation.NavOwner{})
	report := v.ClipMovementPathFrom(from, owner, to)
	wall := closedX - railDeckHalf
	if report.Outcome != ClipBlocked || report.Rest.X > wall || report.Rest.X < wall-2 {
		t.Fatalf("the wall at %.0f must hold the walker: %s at x %.2f", wall, report.Outcome, report.Rest.X)
	}
	if report.RestOwner.Kind != owner.Kind || report.RestOwner.Object.Object != owner.Object.Object || math.Abs(report.Rest.Y-railDeckY) > 0.01 {
		t.Fatalf("the walker must stay on its deck: y %.2f, owner %+v", report.Rest.Y, report.RestOwner)
	}
}
