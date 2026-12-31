/*
===========================================================================

deck-wall.test.mjs - where a walker on a deck stops, and what it stands on

Small flat worlds with a few placed plates, walked through the game's own
clip. The answers are the server's: a closed object on the deck holds the
walker (objectnav_collision.go closedWallAtStand), who stays on the deck.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { product } from "../helpers/navigation-fixture.mjs";
const { createNavigation } = await import( "../../src/engine/foundation/navigation/clipper.ts" );
const { deckAt } = await import( "../../src/engine/foundation/navigation/deck-wall.ts" );

const REGION = 257;
const NO_CELL = 0xffff, OUTLINE = 0, INTERNAL = 1;
const OPEN = 0, SHUT = 3;
const EVENT_ZONE = 0xc0; // both cells of an event plate carry it
const DECK_Y = 10;
const DECK_X = 200, DECK_Z = 500;
const DECK_HALF = [ 100, 20 ];
const CRATE_X = 250, CRATE_HALF = [ 10, 10 ];
const CRATE_WALL = CRATE_X - CRATE_HALF[0];
const STAND_OFF = 1; // the walker stops this far short of the wall
const TOUCH = .05; // and the step back from the wall is this small
const TILE = 20, TILES = 96;
const BENT_HALF = 40;
const ROUNDED_APART = .005; // between two regions' copies of one object
const CORNER_WALKS = 60;
const EXACT_STEPS = [ [ 16, 4 ], [ 8, 8 ], [ 16, 1 ], [ 4, 16 ] ]; // these walks meet the corner itself
// Off the plates' middle line, where a walk would run along no edge.
const WALK_Z = DECK_Z + 3;

/*
================
plate

A flat rectangle of two cells. sides are the flags of its south, east, north
and west edge.
================
*/
function plate( half, sides, event = false ) {
	const halfX = half[0], halfZ = half[1];
	return {
		vertices: Float32Array.from( [ -halfX, 0, -halfZ, halfX, 0, -halfZ, halfX, 0, halfZ, -halfX, 0, halfZ ] ),
		vertexDirections: Uint8Array.from( [ 0, 0, 0, 0 ] ),
		cells: Uint16Array.from( [ 0, 1, 2, 0, 2, 3 ] ),
		edges: Uint32Array.from( [
			...[ 0, 1, 0, NO_CELL, sides[0], OUTLINE ],
			...[ 1, 2, 0, NO_CELL, sides[1], OUTLINE ],
			...[ 2, 3, 1, NO_CELL, sides[2], OUTLINE ],
			...[ 3, 0, 1, NO_CELL, sides[3], OUTLINE ],
			...[ 0, 2, 0, 1, OPEN, INTERNAL ]
		] ),
		bounds: [ -halfX, 0, -halfZ, halfX, 0, halfZ ],
		passThrough: event,
		...(event ? { cellEvents: Uint8Array.from( [ EVENT_ZONE, EVENT_ZONE ] ) } : {})
	};
}

const CLOSED = [ SHUT, SHUT, SHUT, SHUT ];
const OPEN_EAST = [ SHUT, OPEN, SHUT, SHUT ];
const EVERYWHERE = [ [ 0, 0, TILE * TILES, TILE * TILES ] ];
/*
================
placed
================
*/
const placed = ( mesh, x, y, more = {} ) => ({ x, y, z: DECK_Z, yaw: 0, mesh, terrainCells: EVERYWHERE, ...more });
const deck = ( sides = CLOSED ) => placed( plate( DECK_HALF, sides ), DECK_X, DECK_Y );
const crate = ( y = DECK_Y, sides = CLOSED, more = {} ) => placed( plate( CRATE_HALF, sides ), CRATE_X, y, more );

/*
================
walk

One walk along x, from the surface nearest to height y.
================
*/
function walk( objects, fromX, y, toX, blockedTiles = [] ) {
	return walkTo( objects, [ fromX, WALK_Z ], y, [ toX, WALK_Z ], blockedTiles );
}

/*
================
walkTo
================
*/
function walkTo( objects, from, y, to, blockedTiles = [] ) {
	const world = product( REGION ), blocked = Buffer.alloc( TILES * TILES );
	for ( const [column, row] of blockedTiles ) blocked[row * TILES + column] = 1;
	world.objects = objects;
	world.navmesh.regions[0].blockedTiles = blocked.toString( "base64" );
	const navigation = createNavigation(), output = { slide: false };
	navigation.install( REGION, world );
	const at = point => ({ regionId: REGION, x: point[0], y, z: point[1], angle: 0 });
	const rest = navigation.clip( at( from ), at( to ), output );
	assert.ok( rest, "the walk was refused" );
	return { x: rest.x, y: rest.y, owner: output.owner?.placement };
}

/*
================
near
================
*/
function near( got, want, slack, what ) {
	assert.ok( Math.abs( got - want ) <= slack, `${what}: ${got}, want ${want}` );
}

test("a closed object on the deck holds the walker, who stays on the deck", () => {
	for ( const height of [ DECK_Y, DECK_Y - 5, DECK_Y + 5 ] ) {
		const rest = walk( [ crate( height ), deck() ], 180, DECK_Y, 280 );
		near( rest.x, CRATE_WALL - STAND_OFF, TOUCH, "stops short of the wall" );
		assert.deepEqual( [ rest.y, rest.owner ], [ DECK_Y, 1 ], "stands on the deck" );
	}
});

test("a walker on the deck passes what does not stand on it or can be entered", () => {
	const passed = {
		"far below the deck": crate( DECK_Y - 30 ),
		"far above the deck": crate( DECK_Y + 30 ),
		"open on one side": crate( DECK_Y, OPEN_EAST ),
		"with link edges": crate( DECK_Y, CLOSED, { linked: true } )
	};
	for ( const [what, object] of Object.entries( passed ) ) {
		const rest = walk( [ object, deck() ], 180, DECK_Y, 280 );
		assert.deepEqual( [ rest.x, rest.y ], [ 280, DECK_Y ], what );
	}
});

test("a fortress's bridge runs through its wall", () => {
	const named = name => placed( { ...plate( CRATE_HALF, CLOSED ), eventNames: [ name ] }, DECK_X, DECK_Y + 300 );
	const past = name => walk( [ crate(), deck(), named( name ) ], 180, DECK_Y, 280 ).x;
	for ( const zone of [ "structure_pos_ht_gate_01_r90", "structure_pos_ja_defensive_01_r0" ] ) {
		assert.equal( past( zone ), 280, zone );
	}
	for ( const zone of [ "pos_structure_god_big_gate_01_r0", "event" ] ) {
		near( past( zone ), CRATE_WALL - STAND_OFF, TOUCH, zone );
	}
});

/*
================
bentDeck

Three squares around a point, the one to the south-east missing.
================
*/
function bentDeck() {
	const n = BENT_HALF,
		ring = [ [ n, 0 ], [ n, n ], [ 0, n ], [ -n, n ], [ -n, 0 ], [ -n, -n ], [ 0, -n ] ],
		cells = ring.slice( 1 ).map( ( _, i ) => [ i + 1, i + 2, 0 ] ),
		rim = cells.map( ( [a, b], i ) => [ a, b, i, NO_CELL, SHUT, OUTLINE ] ),
		inner = cells.slice( 1 ).map( ( [a], i ) => [ a, 0, i, i + 1, OPEN, INTERNAL ] );
	return placed(
		{
			vertices: Float32Array.from( [ [ 0, 0 ], ...ring ].flatMap( ( [x, z] ) => [ x, 0, z ] ) ),
			cells: Uint16Array.from( cells.flat() ),
			edges: Uint32Array.from( [
				...[ 1, 0, 0, NO_CELL, SHUT, OUTLINE ],
				...[ ring.length, 0, cells.length - 1, NO_CELL, SHUT, OUTLINE ],
				...rim.flat(),
				...inner.flat()
			] ),
			bounds: [ -n, 0, -n, n, 0, n ],
			passThrough: false
		},
		DECK_X,
		DECK_Y
	);
}

test("the deck's own copy from the next region is no wall on it", () => {
	// The walk passes the bend by less than the copy is rounded apart.
	const copy = { ...bentDeck(), z: DECK_Z + ROUNDED_APART },
		from = [ DECK_X - 20, DECK_Z - 10 + ROUNDED_APART / 2 ],
		to = [ DECK_X + 20, DECK_Z + 10 + ROUNDED_APART / 2 ];
	assert.equal( walkTo( [ bentDeck() ], from, DECK_Y, to ).x, to[0], "the deck alone" );
	const rest = walkTo( [ bentDeck(), copy ], from, DECK_Y, to );
	assert.deepEqual( [ rest.x, rest.y ], [ to[0], DECK_Y ] );
});

test("a walk out over the corner of an open and a shut side goes on", () => {
	const corner = [ DECK_X + DECK_HALF[0], DECK_Z + DECK_HALF[1] ];
	for ( const step of EXACT_STEPS ) {
		const from = corner.map( ( at, k ) => at - step[k] ), to = corner.map( ( at, k ) => at + step[k] );
		assert.equal( walkTo( [ deck( OPEN_EAST ) ], from, DECK_Y, to ).x, to[0], `step ${step}` );
	}
});

test("a walk into the corner of two shut sides stays on the deck", () => {
	for ( let i = 1; i <= CORNER_WALKS; i++ ) {
		const corner = [ DECK_X + DECK_HALF[0], DECK_Z + DECK_HALF[1] ],
			step = [ 10 + i / 3, 1 + i / 7 ],
			rest = walkTo(
				[ deck() ],
				corner.map( ( at, k ) => at - step[k] ),
				DECK_Y,
				corner.map( ( at, k ) => at + step[k] )
			);
		assert.deepEqual( [ rest.y, rest.owner ], [ DECK_Y, 0 ], `walk ${i}` );
	}
});

test("a walker stopped in a corner stands in the cell it came from", () => {
	// The corner lies a hair past the last cell's part of the walk.
	const end = .3,
		corner = end + 2e-9,
		spans = [
			{ placement: 4, cell: 7, from: 0, to: end },
			{ placement: 4, cell: 7, from: corner, to: corner, corner: [ 0, 6 ] }
		];
	assert.deepEqual( deckAt( spans, corner ), { placement: 4, cell: 7 } );
	assert.equal( deckAt( spans, corner + 1e-6 ), undefined );
});

test("a shut edge inside the deck answers before the object behind it", () => {
	const fenced = deck();
	fenced.mesh.edges[4 * 6 + 4] = SHUT;
	const rest = walk( [ crate(), fenced ], 110, DECK_Y, 280 );
	assert.ok( rest.x < CRATE_WALL - 2 * STAND_OFF, `walked through the inner edge: ${rest.x}` );
	assert.deepEqual( [ rest.y, rest.owner ], [ DECK_Y, 1 ] );
});

test("the deck's own rail answers before an object behind it", () => {
	const rest = walk( [ placed( plate( CRATE_HALF, CLOSED ), 330, DECK_Y ), deck() ], 180, DECK_Y, 400 );
	near( rest.x, DECK_X + DECK_HALF[0], .3, "stops at the rail" );
	assert.deepEqual( [ rest.y, rest.owner ], [ DECK_Y, 1 ] );
});

test("a walker who crossed another object stops where it left that one", () => {
	const ramp = placed( plate( DECK_HALF, [ SHUT, OPEN, SHUT, OPEN ], true ), DECK_X, 0 ),
		wall = placed( plate( CRATE_HALF, CLOSED ), 350, 0 ),
		rest = walk( [ ramp, wall ], 50, 0, 400 );
	near( rest.x, DECK_X + DECK_HALF[0], TOUCH, "stops at the end of the first object" );
});

test("a walker who crossed two objects stops where it left the second", () => {
	const through = [ SHUT, OPEN, SHUT, OPEN ],
		first = placed( plate( DECK_HALF, through ), DECK_X, 0 ),
		second = placed( plate( [ 50, 20 ], through ), 420, 0 ),
		wall = placed( plate( CRATE_HALF, CLOSED ), 560, 0 ),
		rest = walk( [ wall, first, second ], 50, 0, 600 );
	near( rest.x, 470, .3, "stops at the end of the second object" );
});

test("a wall behind an event plate stops the walk that began on the plate", () => {
	const plateBelow = placed( plate( DECK_HALF, [ OPEN, OPEN, OPEN, OPEN ], true ), DECK_X, .25 ),
		wall = placed( plate( CRATE_HALF, CLOSED ), 350, 0 );
	for ( const objects of [ [ plateBelow, wall ], [ wall, plateBelow ] ] ) {
		const rest = walk( objects, 180, .25, 400 );
		assert.ok( rest.x <= 340, `walked into the wall: ${rest.x}` );
	}
});

test("an open deck edge over blocked ground holds the walker on the deck", () => {
	const edge = DECK_X + DECK_HALF[0], row = Math.floor( WALK_Z / TILE );
	const open = walk( [ deck( OPEN_EAST ) ], 180, DECK_Y, 400 );
	assert.deepEqual( [ open.x, open.y ], [ 400, 0 ], "goes on over open ground" );
	const held = walk( [ deck( OPEN_EAST ) ], 180, DECK_Y, 400, [ [ edge / TILE, row ] ] );
	near( held.x, edge, .3, "stops at the edge" );
	assert.deepEqual( [ held.y, held.owner ], [ DECK_Y, 0 ], "stands on the deck" );
});

test("the open edge of a deck overhead does not touch a walker on the ground", () => {
	const above = placed( plate( DECK_HALF, OPEN_EAST ), DECK_X, 50 );
	// More of them than one walk may have legs.
	const decks = Array.from( { length: 8 }, ( _, i ) => ({ ...above, x: DECK_X + 10 * i }) );
	const rest = walk( decks, 280, 0, 400 );
	assert.deepEqual( [ rest.x, rest.y ], [ 400, 0 ] );
});
