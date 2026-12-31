/*
===========================================================================

corner-near-miss.test.mjs - outdoor walks a hair beside a mesh corner

Random decks of uneven cells around one corner, with a gap. A walk past the
corner may arrive or rest only where no shut edge lies between it and its
start, and it never leaves the deck. The server's corner_near_miss_test.go
asks the same.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { terrainOwnerPath } = await import( "../../src/engine/foundation/navigation/dungeon-ownership.ts" );
const { navContactDetail } = await import( "../../src/engine/foundation/navigation/object-navigation.ts" );
const { ownedPlacementStart } = await import( "../../src/engine/foundation/navigation/owned-start.ts" );

const SEED = 19; // its decks need every part of corner-crossing.ts
const FULL_CIRCLE = 2 * Math.PI;
const NO_CELL = 0xffff, OUTLINE = 0, INTERNAL = 1, SHUT = 3;
const CELLS = 8;
const WIDE_CELLS = [ 1, 4, 6 ]; // so that no cell takes half the circle
const WIDE = 10; // a wide cell against the others: 1 down to 1e-4
const NARROWEST = 5;
const GAP_MIN = .02, GAP_SPREAD = .6; // radians
const SELDOM_SHUT = 4; // one inner edge in this many is shut
const RADII = [ 20, 3000 ]; // a small deck and one as large as the shipped ones
const WALK_HALF = 10;
const WALKS = 600; // per size of the miss
const MISS_SIZES = 10; // from a tenth of a unit down to 1e-10
const START_MISS = .001; // against the start's distance from the corner
const REST_TOUCH = 1e-3; // units a rest point may lie past an edge: single precision
const NARROWEST_GAP = 4e-8; // units from the corner, where the gap is twice as wide
const ON_THE_EDGE = 2e-9; // units before it, less than the smallest part of a walk
const REST_STEP = .2001; // units from the contact into the cell

/*
================
seeded

Numbers from 0 to 1, the same in every run (mulberry32).
================
*/
function seeded( seed ) {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let n = Math.imul( state ^ (state >>> 15), 1 | state );
		n = (n + Math.imul( n ^ (n >>> 7), 61 | n )) ^ n;
		return ((n ^ (n >>> 14)) >>> 0) / 2 ** 32;
	};
}

/*
================
placed
================
*/
function placed( vertices, cells, edges ) {
	const axis = k => vertices.map( vertex => Math.fround( vertex[k] ) );
	return {
		x: 0,
		y: 0,
		z: 0,
		yaw: 0,
		mesh: {
			vertices: Float32Array.from( vertices.flat() ),
			cells: Uint16Array.from( cells.flat() ),
			edges: Uint32Array.from( edges.flat() ),
			bounds: [
				Math.min( ...axis( 0 ) ),
				0,
				Math.min( ...axis( 2 ) ),
				Math.max( ...axis( 0 ) ),
				0,
				Math.max( ...axis( 2 ) )
			],
			passThrough: false
		}
	};
}

/*
================
fanDeck

Cells around (0, 0) with a gap: cell i lies between the directions sides[i]
and sides[i + 1], and shut[i] is the edge between cells i and i + 1.
================
*/
function fanDeck( random, radius ) {
	const gap = GAP_MIN + random() * GAP_SPREAD, turn = Math.floor( random() * CELLS ), sides = [ 0 ];
	for ( let i = 0; i < CELLS; i++ ) {
		const narrow = 10 ** -Math.floor( random() * NARROWEST );
		sides.push( sides[i] + (WIDE_CELLS.includes( (i + turn) % CELLS ) ? WIDE : narrow) );
	}
	const scale = (FULL_CIRCLE - gap) / sides[CELLS];
	for ( let i = 0; i <= CELLS; i++ ) sides[i] = gap / 2 + sides[i] * scale;
	const shut = Array.from( { length: CELLS - 1 }, () => Math.floor( random() * SELDOM_SHUT ) === 0 ),
		vertices = [ [ 0, 0, 0 ], ...sides.map( side => [ radius * Math.cos( side ), 0, radius * Math.sin( side ) ] ) ],
		cells = Array.from( { length: CELLS }, ( _, i ) => [ i + 1, i + 2, 0 ] ),
		rim = cells.map( ( [a, b], i ) => [ a, b, i, NO_CELL, SHUT, OUTLINE ] ),
		inner = shut.map( ( closed, i ) => [ i + 2, 0, i, i + 1, closed ? SHUT : 0, INTERNAL ] ),
		rails = [ [ 1, 0, 0, NO_CELL, SHUT, OUTLINE ], [ CELLS + 1, 0, CELLS - 1, NO_CELL, SHUT, OUTLINE ] ];
	return { sides, shut, placement: placed( vertices, cells, [ ...rails, ...rim, ...inner ] ) };
}

/*
================
walk

How one outdoor walk ends: "arrives", "held" or "leaves", where on the walk,
and the point it rests at.
================
*/
function walk( placement, cell, start, to ) {
	const from = ownedPlacementStart( placement, cell, start ),
		path = terrainOwnerPath( [ placement ], from, to, { placement: 0, cell } ),
		contact = navContactDetail( placement, from, to, [ placement ], [], false, true, path.spans );
	if ( contact && contact.cell === NO_CELL ) return { end: "leaves", at: contact.fraction, rest: null };
	if ( contact ) return { end: "held", at: contact.fraction, rest: contact.point };
	return path.stop < 1 ? { end: "leaves", at: path.stop, rest: null } : { end: "arrives", at: 1, rest: to };
}

/*
================
angleOf
================
*/
const angleOf = ( x, z ) => (Math.atan2( z, x ) + FULL_CIRCLE) % FULL_CIRCLE;

/*
================
reaches

Whether no shut edge lies between a cell and a point. A point beside an edge
counts for the cells on both sides.
================
*/
function reaches( deck, from, [x, , z] ) {
	const angle = angleOf( x, z ), aside = REST_TOUCH / Math.hypot( x, z );
	for ( let to = 0; to < CELLS; to++ ) {
		const holds = angle >= deck.sides[to] - aside && angle <= deck.sides[to + 1] + aside;
		if ( holds && !deck.shut.slice( Math.min( from, to ), Math.max( from, to ) ).includes( true ) ) return true;
	}
	return false;
}

/*
================
direction

Where a walk comes from: anywhere, or every other time so that it goes on
nearly along one of the edges.
================
*/
function direction( random, deck, miss ) {
	if ( random() < .5 ) return FULL_CIRCLE * random();
	const side = deck.sides[Math.floor( random() * deck.sides.length )];
	return side + FULL_CIRCLE / 2 + Math.sqrt( miss ) * (2 * random() - 1);
}

/*
================
assertFanWalks

Walks through random decks, from back units before the corner, past it at up
to the given distance.
================
*/
function assertFanWalks( random, radius, back, miss ) {
	let arrived = 0;
	for ( let n = 0; n < WALKS; n++ ) {
		const deck = fanDeck( random, radius ),
			angle = direction( random, deck, miss ),
			aside = miss * (2 * random() - 1),
			[cos, sin] = [ Math.cos( angle ), Math.sin( angle ) ],
			from = [ back * cos - aside * sin, 0, back * sin + aside * cos ],
			to = [ -WALK_HALF * cos - aside * sin, 0, -WALK_HALF * sin + aside * cos ],
			start = angleOf( from[0], from[2] ),
			cell = deck.sides.filter( side => side <= start ).length - 1;
		if ( cell < 0 || cell >= CELLS ) continue;
		const { end, at, rest } = walk( deck.placement, cell, from, to );
		if ( end === "leaves" || !reaches( deck, cell, rest ) ) {
			assert.fail(
				`${end} at ${at}, ${JSON.stringify( { rest, cell, from, to, sides: deck.sides, shut: deck.shut } )}`
			);
		}
		if ( end === "arrives" ) arrived++;
	}
	assert.ok( arrived > 0, `no walk arrives at all, ${miss} beside the corner` );
}

test("a walk that misses a corner by a hair meets every edge it crosses", () => {
	const random = seeded( SEED );
	for ( let size = 1; size <= MISS_SIZES; size++ ) {
		for ( const radius of RADII ) assertFanWalks( random, radius, WALK_HALF, 10 ** -size );
	}
});

test("a walk that begins a hair from a corner meets every edge it crosses", () => {
	const random = seeded( SEED );
	for ( let size = 1; size <= MISS_SIZES; size++ ) {
		for ( const radius of RADII ) {
			assertFanWalks( random, radius, 0, 10 ** -size * START_MISS );
			assertFanWalks( random, radius, 10 ** -size, 10 ** -size * START_MISS );
		}
	}
});

test("a walk held where two rails meet rests at their corner", () => {
	// Nearly along the first rail, whose line meets the walk only 0.8 units on.
	const deck = placed( [ [ 0, 0, 0 ], [ -40, 0, -.002 ], [ -20, 0, 40 ] ], [ [ 0, 1, 2 ] ], [
			[ 0, 1, 0, NO_CELL, SHUT, OUTLINE ],
			[ 0, 2, 0, NO_CELL, SHUT, OUTLINE ],
			[ 1, 2, 0, NO_CELL, SHUT, OUTLINE ]
		] ),
		{ end, rest } = walk( deck, 0, [ -WALK_HALF, 0, 4e-5 ], [ WALK_HALF, 0, 4e-5 ] );
	assert.equal( end, "held" );
	assert.ok( Math.hypot( rest[0], rest[2] ) <= REST_STEP, `rests at ${rest}` );
});

test("a walk nearly along a shut rail rests on the deck where it meets it", () => {
	const deck = placed( [ [ 100, 0, 0 ], [ -100, 0, 0 ], [ 0, 0, 100 ] ], [ [ 0, 1, 2 ] ], [
		[ 0, 1, 0, NO_CELL, SHUT, OUTLINE ],
		[ 0, 2, 0, NO_CELL, SHUT, OUTLINE ],
		[ 1, 2, 0, NO_CELL, SHUT, OUTLINE ]
	] );
	for ( let size = 1; size <= MISS_SIZES; size++ ) {
		const miss = 10 ** -size, { end, at, rest } = walk( deck, 0, [ -WALK_HALF, 0, miss ], [ WALK_HALF, 0, -miss ] );
		assert.equal( end, "held", `miss ${miss}` );
		const off = Math.hypot( rest[0] - WALK_HALF * (2 * at - 1), rest[2] );
		assert.ok( off <= REST_STEP, `miss ${miss}: rests at ${rest}` );
	}
});

test("a walk through a gap between two rails is held at the first", () => {
	const deck = placed( [ [ -20, 0, -20 ], [ 20, 0, -20 ], [ 20, 0, 20 ], [ -20, 0, 20 ], [ 0, 0, 0 ] ], [
		[ 0, 1, 4 ],
		[
			2,
			3,
			4
		],
		[ 3, 0, 4 ]
	], [
		[ 1, 4, 0, NO_CELL, SHUT, OUTLINE ],
		[ 2, 4, 1, NO_CELL, SHUT, OUTLINE ],
		[ 3, 4, 1, 2, 0, INTERNAL ],
		[ 0, 4, 2, 0, 0, INTERNAL ]
	] );
	// Down to a gap of a few billionths of the walk, in which both rails still lie apart.
	for ( const miss of [ 1, 1e-2, 1e-4, 1e-6, 1e-7, NARROWEST_GAP ] ) {
		const { end, at } = walk( deck, 0, [ miss, 0, -WALK_HALF ], [ miss, 0, WALK_HALF ] );
		assert.equal( end, "held", `${miss} from the corner` );
		assert.ok( at < .5, `${miss} from the corner: held at ${at}` );
	}
});

test("a walk that begins on a shut edge is held there", () => {
	const deck = placed( [ [ 0, 0, -20 ], [ 0, 0, 20 ], [ -20, 0, 0 ], [ 20, 0, 0 ] ], [ [ 0, 1, 2 ], [ 0, 1, 3 ] ], [
		[ 0, 2, 0, NO_CELL, SHUT, OUTLINE ],
		[ 1, 2, 0, NO_CELL, SHUT, OUTLINE ],
		[ 0, 3, 1, NO_CELL, SHUT, OUTLINE ],
		[ 1, 3, 1, NO_CELL, SHUT, OUTLINE ],
		[ 0, 1, 0, 1, SHUT, INTERNAL ]
	] );
	const { end, rest } = walk( deck, 0, [ -ON_THE_EDGE, 0, 0 ], [ WALK_HALF, 0, 0 ] );
	assert.equal( end, "held" );
	assert.ok( rest[0] <= 0, `rests at ${rest}` );
});
