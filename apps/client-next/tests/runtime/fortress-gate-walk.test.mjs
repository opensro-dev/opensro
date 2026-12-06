/*
===========================================================================

fortress-gate-walk.test.mjs - a walk through a fortress gate's doorway
goes on, the wall beside it still stops

Jangan's first gate (STRUCTURE_POS_JA_GATE_01, region 0x4447 at x 961.6,
z 1916.0) is a flat two-cell nav quad whose cells carry the generic EVENT
zone (byte 0xC0) inside a 0x80 outline. The v1.150 client hands each
crossing to the cell's event dispatcher (428300), which never stops a walk,
so the client walks through the doorway either way; the server's gate rule
is what stops a mover at a shut gate.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { packManifestFile, readPublishedAssetBytesSync as bytes } from "../../../../scripts/lib/publishedAsset.mjs";
const { createNavigationResources } = await import( "../../src/engine/runtime/assets/worker/navigation/navigation.ts" );
const { createNavigation } = await import( "../../src/engine/foundation/navigation/clipper.ts" );

const REGION = 0x4447;
const NORTH = 0x4547;
const GATE_X = 961;
// Terrain south of the gate in 0x4447, and north of it across the seam.
const SOUTH_Z = 1880;
const NORTH_Z = 30;
// The wall west of the gate's quad (x 915 to 1008).
const WALL_X = 900;

// The region navmesh comes from the published tree, which a source-only
// checkout (CI) does not have.
const PUBLISHED = existsSync( packManifestFile() );
const SKIP = { skip: !PUBLISHED && "no published game data" };

const product = PUBLISHED && await createNavigationResources().resolve(
	bytes( `/assets/world/outdoor/regions/region-${REGION.toString( 16 )}.json` ),
	REGION,
	async p => bytes( p )
);

/*
================
walk
================
*/
function walk( from, to ) {
	const navigation = createNavigation();
	navigation.install( REGION, product );
	const rest = navigation.clip( from, to, { slide: false, sourceTerrainRetained: false, status: 0 } );
	navigation.clear();
	assert.ok( rest );
	return rest;
}

test( "a walk through the gate's doorway reaches the other side, both ways", SKIP, () => {
	const south = { regionId: REGION, x: GATE_X, y: 0, z: SOUTH_Z, angle: 0 };
	const north = { regionId: NORTH, x: GATE_X, y: 0, z: NORTH_Z, angle: 0 };
	const out = walk( south, north );
	assert.deepEqual(
		[ out.regionId, out.x, out.z ],
		[ NORTH, GATE_X, NORTH_Z ],
		`inward walk stopped at ${JSON.stringify( out )}`
	);
	const back = walk( north, south );
	assert.deepEqual(
		[ back.regionId, back.x, back.z ],
		[ REGION, GATE_X, SOUTH_Z ],
		`outward walk stopped at ${JSON.stringify( back )}`
	);
} );

test( "the wall beside the gate still stops the walk", SKIP, () => {
	const from = { regionId: REGION, x: WALL_X, y: 0, z: SOUTH_Z, angle: 0 };
	const rest = walk( from, { regionId: NORTH, x: WALL_X, y: 0, z: NORTH_Z, angle: 0 } );
	assert.equal( rest.regionId, REGION, `the wall let the walk through: ${JSON.stringify( rest )}` );
} );
