/*
===========================================================================

buried-object.test.mjs - an object deep under the ground walls no walker

One closed plate under flat ground at height 0, crossed by a walk on the
ground through the game's own clip. Server twin: hillside_rock_test.go and
buried_object_test.go.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { product } from "../helpers/navigation-fixture.mjs";
const { createNavigation } = await import( "../../src/engine/foundation/navigation/clipper.ts" );

const REGION = 257;
const NO_CELL = 0xffff, OUTLINE = 0, INTERNAL = 1, OPEN = 0, SHUT = 3;
const HALF = 60;
const PLATE = { x: 300, z: 510 };
const WEST_EDGE = PLATE.x - HALF;
const FROM = 100, TO = 500, WALK_Z = 513;
const LIMIT = 100; // the depth from which an object no longer walls
const HEIGHTS = 97, HEIGHT_STEP = 20;
const EVERYWHERE = [ [ -1920, -1920, 1920, 1920 ] ];

/*
================
plate

A closed square of two cells. west and east are the heights of its sides.
================
*/
const plate = ( west, east ) => ({
	vertices: Float32Array.from( [ -HALF, west, -HALF, HALF, east, -HALF, HALF, east, HALF, -HALF, west, HALF ] ),
	vertexDirections: Uint8Array.from( [ 0, 0, 0, 0 ] ),
	cells: Uint16Array.from( [ 0, 1, 2, 0, 2, 3 ] ),
	edges: Uint32Array.from( [
		...[ 0, 1, 0, NO_CELL, SHUT, OUTLINE ],
		...[ 1, 2, 0, NO_CELL, SHUT, OUTLINE ],
		...[ 2, 3, 1, NO_CELL, SHUT, OUTLINE ],
		...[ 3, 0, 1, NO_CELL, SHUT, OUTLINE ],
		...[ 0, 2, 0, 1, OPEN, INTERNAL ]
	] ),
	bounds: [ -HALF, Math.min( west, east ), -HALF, HALF, Math.max( west, east ), HALF ],
	passThrough: false
});

/*
================
walk

Where a walk along x on the ground ends. dips are ground points lowered to
the given height.
================
*/
function walk(
	mesh,
	{ x = PLATE.x, y = 0, yaw = 0, from = FROM, to = TO, dips = /** @type {number[][]} */ ([]), westRegion = false } =
		{}
) {
	const world = product( REGION ), ground = Buffer.alloc( HEIGHTS * HEIGHTS * 4 );
	for ( const [column, row, height] of dips ) ground.writeFloatLE( height, (row * HEIGHTS + column) * 4 );
	const [region] = world.navmesh.regions;
	region.heightMap = ground.toString( "base64" );
	if ( westRegion ) world.navmesh.regions.push( { ...region, dx: -1 } );
	world.objects = [ { x, y, z: PLATE.z, yaw, mesh, terrainCells: EVERYWHERE } ];
	const navigation = createNavigation();
	navigation.install( REGION, world );
	const at = px => ({ regionId: REGION, x: px, y: 0, z: WALK_Z, angle: 0 });
	const rest = navigation.clip( at( from ), at( to ), { slide: false } );
	assert.ok( rest, "the walk was refused" );
	return rest.x;
}
const flat = depth => plate( -depth, -depth );

test("a walk passes over an object that lies wholly deep under the ground", () => {
	assert.equal( walk( flat( LIMIT + 1 ) ), TO );
	assert.equal( walk( flat( 1 ), { y: -LIMIT } ), TO, "the depth counts the object's own height" );
});

test("an object nearer the surface stays a wall", () => {
	assert.ok( walk( flat( LIMIT - 1 ) ) <= WEST_EDGE );
	assert.ok( walk( flat( 0 ) ) <= WEST_EDGE );
});

test("one side near the surface keeps the wall on the deep side too", () => {
	assert.ok( walk( plate( -LIMIT * 2, -LIMIT / 2 ) ) <= WEST_EDGE );
});

test("a dip in the ground over the edge keeps the wall there", () => {
	const column = WEST_EDGE / HEIGHT_STEP, dips = [ [ column, 25, -LIMIT / 2 ], [ column, 26, -LIMIT / 2 ] ];
	assert.ok( walk( flat( LIMIT + 1 ), { dips } ) <= WEST_EDGE );
});

test("a turned object is looked for where it lies", () => {
	// A plate that reaches from its own place to one side only: to the east,
	// and to the north once turned.
	const mesh = flat( LIMIT * 1.5 ), reach = HALF * 2;
	mesh.vertices = mesh.vertices.map( ( v, i ) => i % 3 === 0 && v < 0 ? 0 : i % 3 === 0 ? reach : v );
	mesh.bounds = [ 0, ...mesh.bounds.slice( 1, 3 ), reach, ...mesh.bounds.slice( 4 ) ];
	// Hollows over the east corners, and over the south where it never lies.
	const hollow = ( column, rows ) => rows.map( row => [ column, row, -LIMIT ] );
	const dips = [
		...hollow( 21, [ 22, 23, 28, 29 ] ),
		...hollow( 12, [ 19, 20 ] ),
		...hollow( 18, [ 19, 20 ] )
	];
	assert.equal( walk( mesh, { yaw: Math.PI / 2, dips } ), TO );
	assert.ok( walk( mesh, { dips } ) <= PLATE.x );
});

test("ground the client does not know keeps the wall", () => {
	const overTheBorder = { x: 0, from: 200, to: 10 };
	assert.ok( walk( flat( LIMIT + 1 ), overTheBorder ) >= HALF );
	assert.equal( walk( flat( LIMIT + 1 ), { ...overTheBorder, westRegion: true } ), 10 );
});
