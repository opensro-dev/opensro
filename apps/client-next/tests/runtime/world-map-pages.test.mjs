/*
===========================================================================

world-map-pages.test.mjs - the map page tables are shared, not rebuilt

The world map's follow check and window present run every frame, so the
shipped town and fortress pages are one readonly table the page list and
the position probe read, not literals rebuilt per call (#5022). These
tests pin the sharing and the probe's pick order (towns first, then the
layout's extra pages; a fortress page is never picked by position).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";
async function load( file ) {
	return import( sourceFileUrl( path.join( root, "src/engine", file + ".ts" ) ).href );
}
const { worldMapPageAt, worldMapPages, nativeLayout } = await load( "foundation/ui/world-map" );

// A layout whose one extra page (id 12) holds the overview pose below.
const EXTRA_LAYOUT = {
	overview: { left: 66, top: 113, columns: 28, rows: 8 },
	extra: [
		{
			id: 12,
			name: "ALEXANDRIA",
			image: "alexandria",
			size: [ 1024, 1024 ],
			texture: [ 1024, 1024 ],
			picture: [ 1024, 1024 ],
			bounds: [ 40, 95, 55, 85, 0, 0, 0, 0 ]
		}
	]
};
const OVERVIEW_POSE = { regionId: 90 * 256 + 48, x: 960, y: 0, z: 960, angle: 0 };
const TOWN_POSE = { regionId: 105 * 256 + 79, x: 1000, y: 0, z: 1000, angle: 0 };

test("the page list shares the shipped page objects between calls", () => {
	const first = worldMapPages(), second = worldMapPages();
	assert.notEqual( first, second );
	assert.deepEqual( first.map( page => page.id ), [ 1, 2, 3, 4, 5, 1001, 1002, 1003 ] );
	for ( let i = 0; i < first.length; i++ ) assert.equal( first[i], second[i] );
	// A layout's extra pages slot between the same shared towns and
	// fortresses, not copies of them.
	const withExtra = worldMapPages( EXTRA_LAYOUT );
	assert.deepEqual( withExtra.map( page => page.id ), [ 1, 2, 3, 4, 5, 12, 1001, 1002, 1003 ] );
	assert.equal( withExtra[0], first[0] );
	assert.equal( withExtra[7], first[6] );
});

test("the position probe picks towns, then extra pages, never a fortress", () => {
	assert.equal( worldMapPageAt( TOWN_POSE ), 5 );
	assert.equal( worldMapPageAt( TOWN_POSE, nativeLayout() ), 5 );
	assert.equal( worldMapPageAt( OVERVIEW_POSE ), 0 );
	assert.equal( worldMapPageAt( OVERVIEW_POSE, EXTRA_LAYOUT ), 12 );
	assert.equal( worldMapPageAt( { ...TOWN_POSE, regionId: 0x8001 } ), 0 );
});
