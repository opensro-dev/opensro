/*
===========================================================================

region-move.test.mjs - tests for region-move.ts, navigation.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { defined } from "../helpers/defined.mjs";
import { CLIENT_SHA256, generatorSha256 } from "../helpers/native-oracle.mjs";

const FIXTURE = "tests/fixtures/native/native-region-move-reference.json";
const GENERATOR = "tools/native/native-region-move-reference.py";
// The region manager's move statuses: arrived, contact, reflected, and
// the hard rejection.
const STATUS_ARRIVED = 0;
const STATUS_CONTACT = 1;
const STATUS_REFLECTED = 16;
const STATUS_REJECTED = 0x10000000;
// The sixth continuation of one move is refused.
const MAX_CONTINUATIONS = 6;
const REGION = 257;
const NEXT_REGION = 258;
// A region: 1920 units, 96 tiles of 20 a side, 97 heights a side.
const REGION_SIZE = 1920;
const TILE_SIZE = 20;
const TILES_PER_AXIS = 96;
const HEIGHTS_PER_AXIS = TILES_PER_AXIS + 1;
// The navigation mesh's "no neighbour" cell index, and the outline flags:
// a marker outline exits to terrain, a rail stops.
const NO_CELL = 65535;
const FLAG_RAIL = 2;
const FLAG_MARKER = 0x80;
const { regionMoveAllowed, regionMoveDestination, regionMoveContinuation } = await import(
	"../../src/engine/foundation/navigation/region-move.ts"
);
const { createNavigation } = await import(
	"../../src/engine/foundation/navigation/clipper.ts"
);
const pose = ( x, z = 10, regionId = REGION ) => ({ x, y: 0, z, regionId, angle: 0 });
/*
================
continueRegionMove
================
*/
function continueRegionMove( from, to, step ) {
	if ( from.regionId === to.regionId && from.x === to.x && from.y === to.y && from.z === to.z ) {
		return { point: { ...from }, status: STATUS_ARRIVED };
	}
	if ( !regionMoveAllowed( from, to ) ) return { point: null, status: STATUS_REJECTED };
	for ( let calls = 1;; calls++ ) {
		const target = regionMoveDestination( to, from.regionId ), result = step( from, target );
		const decision = regionMoveContinuation( from, target, result, calls );
		if ( decision === "stop" ) return result;
		if ( decision === "reject" ) return { point: null, status: STATUS_REJECTED };
		from = result.point;
	}
}

/*
================
region-manager protocol agrees with the unmodified original caller interval

Every recorded move, its steps fed from the original's run, ends where
and after as many calls as the original's caller.
================
*/
test("region-manager protocol agrees with the unmodified original caller interval", () => {
	const reference = JSON.parse(
		fs.readFileSync( FIXTURE, "utf8" )
	);
	assert.equal( reference.binarySha256, CLIENT_SHA256 );
	assert.equal( reference.generatorSha256, generatorSha256( GENERATOR ) );
	const stored = p => ({ ...p, x: Math.fround( p.x ), y: Math.fround( p.y ), z: Math.fround( p.z ) });
	for ( const row of reference.rows ) {
		let calls = 0;
		const actual = continueRegionMove( stored( row.start ), stored( row.target ), () => {
			const [status, p] = row.steps[calls++];
			return { status, point: stored( p ) };
		} );
		assert.deepEqual( actual, { status: row.status, point: row.point }, row.name );
		assert.equal( calls, row.calls, row.name );
	}
});

/*
================
reflection resumes the original destination and preserves terminal contact
================
*/
test("reflection resumes the original destination and preserves terminal contact", () => {
	const calls = [];
	const result = continueRegionMove( pose( 10 ), pose( 100 ), ( from, to ) => {
		calls.push( [ from.x, to.x ] );
		return calls.length === 1 ?
			{ point: pose( 50.2 ), status: STATUS_REFLECTED } :
			{ point: pose( 75 ), status: STATUS_CONTACT };
	} );
	assert.deepEqual( calls, [ [ 10, 100 ], [ 50.2, 100 ] ] );
	assert.equal( result.point.x, 75 );
	assert.equal( result.status, STATUS_CONTACT );
});

/*
================
continuation distance tests its start and the sixth continuation rejects
================
*/
test("continuation distance tests its start and the sixth continuation rejects", () => {
	let calls = 0;
	const run = ( x, status ) =>
		continueRegionMove( pose( 10 ), pose( x ), () => {
			calls++;
			return { point: pose( x - .1 ), status };
		} );
	run( 14.99, STATUS_REFLECTED );
	assert.equal( calls, 1 );
	calls = 0;
	assert.equal( run( 15, STATUS_REFLECTED ).status, STATUS_REFLECTED );
	assert.equal( calls, 2 );
	calls = 0;
	const r = continueRegionMove( pose( 10 ), pose( 100 ), () => {
		calls++;
		return { point: pose( 10 ), status: 4 };
	} );
	assert.equal( calls, MAX_CONTINUATIONS );
	assert.equal( r.status, STATUS_REJECTED );
	assert.equal( r.point, null );
	calls = 0;
	const last = continueRegionMove(
		pose( 10 ),
		pose( 100 ),
		() => ({ point: pose( 10 ), status: ++calls === MAX_CONTINUATIONS ? STATUS_CONTACT : STATUS_REFLECTED })
	);
	assert.equal( last.status, STATUS_CONTACT );
	assert.equal( calls, MAX_CONTINUATIONS );
});

/*
================
region continuation re-expresses the destination after a sector exit
================
*/
test("region continuation re-expresses the destination after a sector exit", () => {
	const calls = [];
	const r = continueRegionMove( pose( 1900 ), pose( 50, 10, NEXT_REGION ), ( from, to ) => {
		calls.push( [ from.regionId, to.regionId, to.x ] );
		return calls.length === 1 ?
			{ point: pose( .1, 10, NEXT_REGION ), status: STATUS_REFLECTED } :
			{ point: to, status: STATUS_ARRIVED };
	} );
	assert.deepEqual( calls, [ [ REGION, REGION, REGION_SIZE + 50 ], [ NEXT_REGION, NEXT_REGION, 50 ] ] );
	assert.equal( r.point.regionId, NEXT_REGION );
	assert.equal(
		continueRegionMove( pose( 0 ), pose( REGION_SIZE + 1 ), () => {
			throw Error( "must not dispatch" );
		} ).status,
		STATUS_REJECTED
	);
});
/*
================
navigation
================
*/
function navigation( flags = 0 ) {
	const nav = createNavigation();
	const b = values => Buffer.from( values.buffer ).toString( "base64" );
	nav.install( REGION, {
		regionId: REGION,
		complete: true,
		objects: [ {
			x: 0,
			y: 0,
			z: 0,
			yaw: 0,
			mesh: {
				vertices: Float32Array.of( 0, 0, 0, 0, 0, 100, 100, 0, 0 ),
				cells: Uint16Array.of( 0, 1, 2 ),
				edges: Uint32Array.of( 1, 2, 0, NO_CELL, flags, 0 ),
				bounds: [ 0, 0, 0, 100, 0, 100 ],
				passThrough: false
			}
		} ],
		navmesh: {
			regionSize: REGION_SIZE,
			tileSize: TILE_SIZE,
			tilesPerAxis: TILES_PER_AXIS,
			regions: [ {
				dx: 0,
				dz: 0,
				blockedTiles: b( new Uint8Array( TILES_PER_AXIS * TILES_PER_AXIS ) ),
				tileCellIds: b( new Uint32Array( TILES_PER_AXIS * TILES_PER_AXIS ) ),
				heightMap: b( new Float32Array( HEIGHTS_PER_AXIS * HEIGHTS_PER_AXIS ) ),
				cells: { count: 1 }
			} ]
		}
	} );
	return nav;
}

/*
================
onPlate

A walker standing on the plate. One on the ground level with it meets no
open edge to leave by.
================
*/
const onPlate = () => ({ slide: false, sourceOwner: { placement: 0, cell: 0 } });

/*
================
live navigation distinguishes a hard region rejection from missing coverage
================
*/
test("live navigation distinguishes a hard region rejection from missing coverage", () => {
	const nav = navigation();
	const rejected = { slide: false, status: 0 };
	assert.equal( nav.clip( pose( 0 ), pose( REGION_SIZE + 1 ), rejected ), null );
	assert.equal( rejected.status, STATUS_REJECTED );
	const unavailable = { slide: false, status: 0 };
	assert.equal( nav.clip( pose( 10, 10, NEXT_REGION ), pose( 20, 10, NEXT_REGION ), unavailable ), null );
	assert.equal( unavailable.status, 0 );
	nav.clear();
});

/*
================
live outdoor open and marker outlines exit to terrain, rails still stop
================
*/
test("live outdoor open and marker outlines exit to terrain, rails still stop", () => {
	for ( const flag of [ 0, FLAG_MARKER ] ) {
		const nav = navigation( flag );
		const result = nav.clip( pose( 10, 10 ), pose( 80, 80 ), onPlate() );
		assert.equal( defined( result ).x, 80 );
		assert.equal( defined( result ).z, 80 );
		nav.clear();
	}
	const rail = navigation( FLAG_RAIL ).clip( pose( 10, 10 ), pose( 80, 80 ) );
	assert.ok( defined( rail ).x < 50 );
	assert.ok( defined( rail ).z < 50 );
	const entry = navigation().clip( pose( 80, 80 ), pose( 10, 10 ) );
	assert.equal( defined( entry ).x, 10 );
});

/*
================
open exit close to the original start returns the native reflected point
================
*/
test("open exit close to the original start returns the native reflected point", () => {
	const result = navigation().clip( pose( 49, 49 ), pose( 51, 51 ), onPlate() );
	assert.equal( defined( result ).x, Math.fround( 100 - Math.fround( 49.858577728271484 ) ) );
	assert.equal( defined( result ).z, defined( result ).x );
});

/*
================
retained object owner is retired when outline reflection continues on terrain
================
*/
test("retained object owner is retired when outline reflection continues on terrain", () => {
	for ( const flag of [ 0, FLAG_MARKER ] ) {
		const nav = navigation( flag ), output = { slide: false, sourceOwner: { placement: 0, cell: 0 } };
		const result = nav.clip( pose( 10, 10 ), pose( 80, 80 ), output );
		assert.equal( defined( result ).x, 80 );
		assert.equal( defined( result ).z, 80 );
		assert.equal( output.owner, undefined );
	}
});
