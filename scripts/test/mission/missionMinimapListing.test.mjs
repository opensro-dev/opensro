/*
===========================================================================

missionMinimapListing.test.mjs - the mission minimap tile listing reads
the game tree synchronously

listConvertedMinimapImages walks the game tree's Media/minimap folder.
tree.files() returns an array: awaiting it or catching on it threw, and
the throw stopped the full asset build in the minimapTiles step (#5375;
the synchronous use is fixed on main by #5376, this test keeps it from
coming back). The listing runs here through an overlay-only game tree
laid by the world fixture, so the wiring stays pinned without game data.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";

import { listConvertedMinimapImages } from "../../build/world/assets/copyMissionMinimapTileImages.mjs";
import { withGameTree } from "../world/gameFiles.mjs";

test("the listing names each ddj tile of the tree's minimap folder", async () => {
	await withGameTree( {
		"Media/minimap/123x45.ddj": "ddj",
		"Media/minimap/notes.txt": "not a tile"
	}, async () => {
		const tiles = await listConvertedMinimapImages( "minimap" );

		assert.equal( tiles.length, 1 );
		assert.equal( tiles[0].gamePath, "Media/minimap/123x45.ddj" );
		assert.equal( tiles[0].fileName, "123x45.texture" );
		assert.equal( tiles[0].publicPath, "/assets/images/Media_extracted/minimap/123x45.texture" );
		assert.equal( tiles[0].sectorX, 123 );
		assert.equal( tiles[0].sectorY, 45 );
	} );
});

test("an empty minimap folder fails instead of publishing nothing", async () => {
	await withGameTree( {}, async () => {
		await assert.rejects(
			listConvertedMinimapImages( "minimap" ),
			/The archives hold no minimap images under Media\/minimap/
		);
	} );
});
