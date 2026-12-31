/*
===========================================================================

vertex-direction.test.mjs - tests for vertex-direction.ts,
object-navigation.ts, navmeshWireDecode.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CLIENT_SHA256, generatorSha256 } from "../helpers/native-oracle.mjs";

const FIXTURE = "tests/fixtures/native/native-vertex-direction-reference.json";
const GENERATOR = "tools/native/native-vertex-direction-reference.py";
// One byte names a vertex direction: 256 of them, two floats each.
const DIRECTIONS = 256;
const DIRECTION_FLOATS = 2;
// The navigation mesh's "no neighbour" cell index.
const NO_CELL = 65535;
// The walker: 89 accepted 20 ms steps of one unit (50 units per second)
// from x = -90, then one two-unit step onto the outline.
const WALK_START = -90;
const WALK_STEPS = 89;

const { vertexDirection, outsideEdgeStart } = await import(
	sourceFileUrl( "src/engine/foundation/navigation/vertex-direction.ts" ).href
);
const oracle = JSON.parse( fs.readFileSync( FIXTURE, "utf8" ) );

/*
================
oracleDirection

The original's table entry for direction byte i.
================
*/
function oracleDirection( i ) {
	return oracle.table.slice( i * DIRECTION_FLOATS, (i + 1) * DIRECTION_FLOATS );
}

/*
================
all 256 decoded directions match native table initialization

Every direction byte decodes to the original table's entry.
================
*/
test("all 256 decoded directions match native table initialization", () => {
	assert.equal( oracle.generatorSha256, generatorSha256( GENERATOR ) );
	assert.equal( oracle.binarySha256, CLIENT_SHA256 );
	for ( let i = 0; i < DIRECTIONS; i++ ) {
		assert.deepEqual( vertexDirection( i ), oracleDirection( i ), `direction ${i}` );
	}
});

/*
================
outside blocking biases original start and breaks endpoint ties toward vertex 1

Each outside-blocking case starts where the original's did; an endpoint
tie goes to vertex 1, and the start is not pulled back from the hit.
================
*/
test("outside blocking biases original start and breaks endpoint ties toward vertex 1", () => {
	for ( const r of oracle.rows ) {
		assert.deepEqual(
			outsideEdgeStart( r.source, r.hit, [ 0, 0 ], [ 0, 100 ], ...r.directions ),
			r.result,
			JSON.stringify( r )
		);
	}
	assert.notDeepEqual( oracle.rows[2].result, oracle.rows[0].result );
	assert.ok( oracle.rows[3].result[0] < -99 ); // Reject hit-based pullback mutation.
});

/*
================
outside contact uses decoded endpoint directions without acquiring a cell
================
*/
test("outside contact uses decoded endpoint directions without acquiring a cell", async () => {
	const { navContactDetail } = await import(
		sourceFileUrl( "src/engine/foundation/navigation/object-navigation.ts" ).href
	);
	const mesh = {
		vertices: Float32Array.of( 0, 7, 0, 0, 7, 100, 100, 7, 0 ),
		vertexDirections: Uint8Array.of( 0, 64, 0 ),
		cells: Uint16Array.of( 0, 1, 2 ),
		edges: Uint32Array.of( 0, 1, 0, NO_CELL, 1, 0 ),
		bounds: [ 0, 7, 0, 100, 7, 100 ],
		passThrough: false
	};
	const response = navContactDetail( { x: 0, y: 0, z: 0, yaw: 0, mesh }, [ -10, 7, 50 ], [ 10, 7, 50 ] );
	assert.equal( response.cell, NO_CELL );
	assert.equal( response.status, 1 );
	assert.deepEqual( response.point, [ oracle.rows[2].result[0], 7, oracle.rows[2].result[1] ] );

	// Walking underneath a bridge starts on the triangle side in X/Z.
	// A two-sided railing blocks without lifting the walker onto its cell.
	const bridge = {
		x: 0,
		y: 0,
		z: 0,
		yaw: 0,
		terrainCells: [ [ -100, -100, 100, 100 ] ],
		mesh: { ...mesh, edges: Uint32Array.of( 0, 1, 0, NO_CELL, 3, 0 ) }
	};
	const under = navContactDetail( bridge, [ 10, -63, 50 ], [ -10, -63, 50 ] );
	assert.equal( under.cell, NO_CELL );
	assert.equal( under.status, 1 );
	assert.equal( under.point[1], -63 );
});

/*
================
a finite walker meets an outline from its actual final-step source

A walker stepping onto an outline meets it where the original's start
from its last step's source lands, not from a point nearer the hit.
================
*/
test("a finite walker meets an outline from its actual final-step source", async () => {
	const { navContactDetail } = await import(
		sourceFileUrl( "src/engine/foundation/navigation/object-navigation.ts" ).href
	);
	const mesh = {
		vertices: Float32Array.of( 0, 7, 0, 0, 7, 100, 100, 7, 0 ),
		vertexDirections: Uint8Array.of( 0, 64, 0 ),
		cells: Uint16Array.of( 0, 1, 2 ),
		edges: Uint32Array.of( 0, 1, 0, NO_CELL, 1, 0 ),
		bounds: [ 0, 7, 0, 100, 7, 100 ],
		passThrough: false
	};
	const p = { x: 0, y: 0, z: 0, yaw: 0, mesh };
	let current = WALK_START;
	for ( let frame = 0; frame < WALK_STEPS; frame++ ) {
		assert.equal( navContactDetail( p, [ current, 7, 50 ], [ current + 1, 7, 50 ], [], [], false, true ), null );
		current += 1;
	}
	const contact = navContactDetail( p, [ current, 7, 50 ], [ current + 2, 7, 50 ], [], [], false, true );
	assert.ok( contact );
	const expected = outsideEdgeStart( [ -1, 50 ], [ 0, 50 ], [ 0, 0 ], [ 0, 100 ], 0, 64 );
	assert.deepEqual( [ contact.point[0], contact.point[2] ], expected );
	assert.notDeepEqual( expected, outsideEdgeStart( [ -.01, 50 ], [ 0, 50 ], [ 0, 0 ], [ 0, 100 ], 0, 64 ) );
});

/*
================
legacy WIP bridge uses the same native cosine/negative-sine table
================
*/
test("legacy WIP bridge uses the same native cosine/negative-sine table", async () => {
	const { normalizeNavVertRegionLinkTable20c0 } = await import(
		sourceFileUrl( "tests/oracles/legacy/packages/wip-bridge/src/navmesh/navmeshWireDecode.ts" ).href
	);
	const table = normalizeNavVertRegionLinkTable20c0();
	for ( let i = 0; i < DIRECTIONS; i++ ) assert.deepEqual( [ table[i].x0c, table[i].z10 ], oracleDirection( i ) );
});
