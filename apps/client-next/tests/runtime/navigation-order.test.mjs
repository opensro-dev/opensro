/*
===========================================================================

navigation-order.test.mjs - a region's own walking data comes first

Bordering sectors list the same border object, but only its own sector holds
the links to the object it leads to, and a walk keeps the first of two equal
candidates. The decoder (runtime/assets/worker/navigation/navigation.ts)
therefore lists the requested sector before its eight neighbours.
temple-bridge.test.mjs walks such a bridge on the built data.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createNavigationResources } = await import( "@/engine/runtime/assets/worker/navigation/navigation" );

const CENTER_X = 0xa8;
const CENTER_Z = 0x62;
const ORDER = [ "-1,-1", "0,-1", "1,-1", "-1,0", "0,0", "1,0", "-1,1", "0,1", "1,1" ];

/*
================
bytes
================
*/
function bytes( value ) {
	return new TextEncoder().encode( JSON.stringify( value ) );
}

/*
================
sector

A bundle of one sector without objects.
================
*/
function sector( sectorX, sectorY ) {
	return {
		source: { sectorX, sectorY },
		objects: {},
		navmesh: { regions: [ { dx: 0, dz: 0, cells: { count: 0 }, objects: [] } ] }
	};
}

test("the requested sector comes before its neighbours", async () => {
	const regionsById = {}, files = new Map();
	for ( const offset of ORDER ) {
		const [dx, dz] = offset.split( "," ).map( Number ), x = CENTER_X + dx, z = CENTER_Z + dz;
		const path = `/assets/${x}-${z}.json`;
		regionsById[`0x${(x | z << 8).toString( 16 )}`] = [ { area: "outdoor", bundlePublicPath: path } ];
		files.set( path, bytes( sector( x, z ) ) );
	}
	files.set( "/assets/world/world-region-catalog.json", bytes( { regionsById } ) );
	/** @type {any} */
	const product = await createNavigationResources().resolve(
		bytes( sector( CENTER_X, CENTER_Z ) ),
		CENTER_X | CENTER_Z << 8,
		async path => files.get( path )
	);
	const listed = product.navmesh.regions.map( row => `${row.dx},${row.dz}` );
	assert.equal( listed[0], "0,0" );
	assert.deepEqual( new Set( listed ), new Set( ORDER ) );
});
