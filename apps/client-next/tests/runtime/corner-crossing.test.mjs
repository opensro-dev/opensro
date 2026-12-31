/*
===========================================================================

corner-crossing.test.mjs - an outdoor walk exactly over a mesh corner

The reference is the same walk a hundredth of a unit to either side of the
corner, where every crossed edge has a span and the ordinary contact test
answers. The server's corner_crossing_test.go asks the same.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { dungeonOwnerPath, terrainOwnerPath } = await import(
	"../../src/engine/foundation/navigation/dungeon-ownership.ts"
);
const { navContactDetail } = await import( "../../src/engine/foundation/navigation/object-navigation.ts" );
const { createNavigationIndex } = await import( "../../src/engine/foundation/navigation/spatial-index.ts" );

const WALK_HALF = 10; // the walk goes this far before and past the corner
const ASIDE = 0.01; // the reference walks' distance from the corner
const ALL_FLAGS = 4 ** 4; // open, closed from the one side, the other, both; on four edges
const NO_CELL = 0xffff, OUTLINE = 0, INTERNAL = 1, SHUT = 3;
// A square of 40 units with its corner in the middle, vertex 4.
const VERTICES = Float32Array.of( -20, 0, -20, 20, 0, -20, 20, 0, 20, -20, 0, 20, 0, 0, 0 );

/*
================
square
================
*/
function square( cells, edges ) {
	return {
		x: 0,
		y: 0,
		z: 0,
		yaw: 0,
		mesh: {
			vertices: VERTICES,
			cells: Uint16Array.from( cells.flat() ),
			edges: Uint32Array.from( edges.flat() ),
			bounds: [ -20, 0, -20, 20, 0, 20 ],
			passThrough: false
		}
	};
}

/*
================
walk

How one outdoor walk over the square ends: "arrives", "held" or "leaves",
and where.
================
*/
function walk( placement, cell, from, to ) {
	const objects = [ placement ],
		index = createNavigationIndex( objects ),
		path = terrainOwnerPath( objects, from, to, { placement: 0, cell }, index ),
		contact = navContactDetail( placement, from, to, objects, [], false, true, path.spans, index );
	if ( contact?.status === 1 ) return { end: "held", at: contact.fraction };
	return path.stop < 1 ? { end: "leaves", at: path.stop } : { end: "arrives", at: 1 };
}

/*
================
besideWalks

The walk over the corner in this direction and the two beside it.
================
*/
function besideWalks( placement, cell, x, z, aside = ASIDE ) {
	const at = offset =>
		walk( placement, cell, [ x * WALK_HALF + z * offset, 0, z * WALK_HALF + x * offset ], [
			-x * WALK_HALF + z * offset,
			0,
			-z * WALK_HALF + x * offset
		] );
	return [ at( 0 ), at( aside ), at( -aside ) ];
}

test("a walk over a corner between four cells meets the edges it crosses there", () => {
	const cells = [ [ 0, 1, 4 ], [ 1, 2, 4 ], [ 2, 3, 4 ], [ 3, 0, 4 ] ],
		sides = [ [ 0, -1 ], [ 1, 0 ], [ 0, 1 ], [ -1, 0 ] ],
		rim = cells.map( ( [a, b], cell ) => [ a, b, cell, NO_CELL, SHUT, OUTLINE ] );
	for ( let flags = 0; flags < ALL_FLAGS; flags++ ) {
		const inner = cells.map( ( [, b], cell ) => [ b, 4, cell, (cell + 1) % 4, flags >> (2 * cell) & 3, INTERNAL ] ),
			placement = square( cells, [ ...rim, ...inner ] );
		for ( const [cell, side] of sides.entries() ) {
			const [over, left, right] = besideWalks( placement, cell, side[0], side[1] ),
				name = `flags ${flags}, cell ${cell}`;
			const open = [ left.end, right.end ].includes( "arrives" );
			assert.equal( over.end, open ? "arrives" : "held", name );
			assert.ok( over.end !== "held" || Math.abs( over.at - .5 ) < 1e-6, `${name} held at ${over.at}` );
		}
	}
});

test("a walk that misses a corner by a hair still meets the rails there", () => {
	const cells = [ [ 0, 1, 4 ], [ 1, 2, 4 ], [ 2, 3, 4 ], [ 3, 0, 4 ] ],
		rim = cells.map( ( [a, b], cell ) => [ a, b, cell, NO_CELL, SHUT, OUTLINE ] ),
		flags = 100,
		inner = cells.map( ( [, b], cell ) => [ b, 4, cell, (cell + 1) % 4, flags >> (2 * cell) & 3, INTERNAL ] ),
		placement = square( cells, [ ...rim, ...inner ] );
	const [, left, right] = besideWalks( placement, 1, 1, 0 );
	assert.equal( left.end, "held", "the walk a hundredth beside the corner is held" );
	assert.equal( right.end, "held", "and the one on its other side" );
	for ( const miss of [ 1e-4, 3e-5, 1e-5, 3e-6, 1e-6, 3e-7 ] ) {
		const over = besideWalks( placement, 1, 1, 0, miss )[1];
		assert.equal( over.end, "held", `a miss of ${miss} still meets the rail` );
	}
});

test("a walk over a corner on the outline meets the rails and exits there", () => {
	const cells = [ [ 0, 1, 4 ], [ 2, 3, 4 ], [ 3, 0, 4 ] ],
		rim = cells.map( ( [a, b], cell ) => [ a, b, cell, NO_CELL, SHUT, OUTLINE ] );
	for ( let flags = 0; flags < ALL_FLAGS; flags++ ) {
		const kind = edge => flags >> (2 * edge) & 3;
		const placement = square( cells, [
			...rim,
			[ 1, 4, 0, NO_CELL, kind( 0 ), OUTLINE ],
			[ 2, 4, 1, NO_CELL, kind( 1 ), OUTLINE ],
			[ 3, 4, 1, 2, kind( 2 ), INTERNAL ],
			[ 0, 4, 2, 0, kind( 3 ), INTERNAL ]
		] );
		const [over, left, right] = besideWalks( placement, 2, -1, 0 );
		assert.ok( [ left.end, right.end ].includes( over.end ), `flags ${flags}: ${over.end}` );
	}
});

test("a dungeon walk that finds no next cell still stops on its floor", () => {
	const cells = [ [ 0, 1, 4 ], [ 1, 2, 4 ], [ 2, 3, 4 ], [ 3, 0, 4 ] ], placement = square( cells, [] );
	const path = dungeonOwnerPath( [ placement ], [ -WALK_HALF, 0, 0 ], [ WALK_HALF, 0, 0 ], {
		placement: 0,
		cell: 3
	} );
	assert.equal( path.stop, .5 );
	assert.equal( path.owner?.cell, 3 );
	assert.ok( path.spans.every( span => span.corner === undefined ) );
});
