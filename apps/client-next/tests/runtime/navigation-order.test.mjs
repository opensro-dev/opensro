/*
===========================================================================

navigation-order.test.mjs - a region's walking data in the server's order

Bordering sectors list the same border object with slightly different
rounding, and a walk keeps the first of two equal candidates. The decoder
(runtime/assets/worker/navigation/navigation.ts) therefore lists the nine
sectors by dz, then dx, as the server does, wherever each one came from.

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

test("the nine sectors come in dz, dx order, not the bundle's own sector first", async () => {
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
	assert.deepEqual( product.navmesh.regions.map( row => `${row.dx},${row.dz}` ), ORDER );
});
