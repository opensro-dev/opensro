/*
===========================================================================

ground-rings.test.mjs - a reference's coloured ground ring, from catalog
row to the decal under its wearer

Port-only, custom: a reference row may name a ground ring (a native
selection ring texture, a tint and a width) its entities stand on while
they live. These tests hold the row's validation, the owner that
publishes each ring at its wearer's drawn pose, and the decal geometry
the wider ring is cut from.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { referenceGroundRing } = await import( "../../src/engine/foundation/gameplay/entity-ground-ring.ts" );
const { createGroundRings } = await import( "../../src/engine/runtime/characters/ground-rings.ts" );
const { SELECTION_DECAL_SIZE, selectionDecalGeometry, terrainCellKey } = await import(
	"../../src/engine/foundation/rendering/terrain-interaction.ts"
);

// An STR unique's ring: the native orange selection ring, pushed red.
/** @type {{ slot: 3, tint: [number, number, number], size: number }} */
const STR_RING = { slot: 3, tint: [ 1, 0.3, 0.25 ], size: 30 };
const WEARER = 7;

test("a catalog ring is a native slot, a unit RGB and a bounded width", () => {
	assert.equal( referenceGroundRing( undefined ), undefined );
	assert.deepEqual( referenceGroundRing( STR_RING ), STR_RING );
	assert.deepEqual( referenceGroundRing( { tint: [ 1, 1, 1 ], size: 12 } ), {
		slot: 0,
		tint: [ 1, 1, 1 ],
		size: 12
	} );
	for (
		const bad of [
			null,
			{ ...STR_RING, slot: 4 },
			{ ...STR_RING, slot: 1.5 },
			{ ...STR_RING, tint: [ 1, 0 ] },
			{ ...STR_RING, tint: [ 1, 0, 2 ] },
			{ ...STR_RING, size: 0 },
			// A width this small overflows the decal's float32 projection.
			{ ...STR_RING, size: 1e-50 },
			{ ...STR_RING, size: 0.5 },
			{ ...STR_RING, size: 201 },
			{ ...STR_RING, size: Number.NaN }
		]
	) assert.throws( () => referenceGroundRing( bad ), /Invalid entity reference ground ring/, JSON.stringify( bad ) );
});

test("a living wearer's ring is published at its drawn pose, every frame it moves, and dropped dead", () => {
	/** @type {import("../../src/engine/contracts/ground-ring.ts").GroundRing[][]} */
	const published = [];
	const rings = createGroundRings( { setGroundRings: value => published.push( [ ...value ] ) } );
	/** @type {any[]} */
	const entities = [ { gid: WEARER, regionId: 1, x: 0, y: 0, z: 0, groundRing: STR_RING }, {
		gid: 8,
		regionId: 1,
		x: 5,
		y: 0,
		z: 5
	} ];
	/** @type {Map<number, any>} */
	const drawn = new Map( [ [ WEARER, { regionId: 1, x: 10, y: 2, z: 20, angle: 1 } ] ] );
	const states = new Map();
	rings.step( entities, drawn, states );
	assert.deepEqual( published.at( -1 ), [ {
		gid: WEARER,
		pose: { regionId: 1, x: 10, y: 2, z: 20 },
		slot: 3,
		tint: STR_RING.tint,
		size: 30
	} ], "at the drawn pose, not the entity row's" );
	drawn.set( WEARER, { regionId: 1, x: 11, y: 2, z: 21, angle: 1 } );
	rings.step( entities, drawn, states );
	assert.equal( published.at( -1 )?.[0]?.pose.x, 11, "the ring follows the wearer the same frame" );
	states.set( WEARER, { dead: true } );
	rings.step( entities, drawn, states );
	assert.deepEqual( published.at( -1 ), [], "a dead wearer's ring is dropped" );
	const count = published.length;
	rings.step( entities, drawn, states );
	rings.clear();
	assert.equal( published.length, count, "nothing is published while no ring is shown" );
});

/*
================
flatCells

One flat terrain cell (320 units square at the origin), at height 0.
================
*/
function flatCells() {
	return new Map( [ [ terrainCellKey( 0, 0 ), { cell: [ 0, 0 ], heights: new Float32Array( 289 ) } ] ] );
}

test("the native ring width is unchanged and a wider ring is cut from more terrain", () => {
	const cells = /** @type {any} */ (flatCells()), point = /** @type {[number, number, number]} */ ([ 160, 0, 160 ]);
	const native = selectionDecalGeometry( cells, point );
	assert.ok( native, "the flat test terrain yields the native decal" );
	assert.deepEqual( selectionDecalGeometry( cells, point, SELECTION_DECAL_SIZE ), native );
	const wide = selectionDecalGeometry( cells, point, 60 );
	assert.ok( wide && wide.positions.length > native.positions.length );
});
