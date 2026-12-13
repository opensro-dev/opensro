/*
===========================================================================

character-working-set.test.mjs - retained actor data across changing frames

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

const { stableSlots } = await import(
	pathToFileURL( "src/engine/runtime/renderer/characters/character-rows.ts" ).href
);
const { createCharacterQueries } = await import(
	pathToFileURL( "src/engine/runtime/renderer/characters/character-queries.ts" ).href
);
const { createCharacterHierarchy } = await import(
	pathToFileURL( "src/engine/foundation/animation/character-hierarchy.ts" ).href
);
const { createLabelPoints } = await import( pathToFileURL( "src/engine/foundation/ui/world-labels.ts" ).href );
const { placementInto } = await import( pathToFileURL( "src/engine/foundation/rendering/world-math.ts" ).href );

test("slot churn matches the map algorithm across hash collisions, shrinking and growth", () => {
	const gids = fc.uniqueArray(
		fc.oneof( fc.integer(), fc.integer( { min: -50, max: 50 } ).map( i => i * 256 ), fc.nat( 0xffffffff ) ),
		{ maxLength: 90 }
	);
	fc.assert(
		fc.property( gids, gids, ( previous, incoming ) => {
			const rows = incoming.map( gid => ({ gid }) );
			const pool = new Map( rows.map( row => [ row.gid, row ] ) );
			const expected = previous.map( id => {
				const row = pool.get( id );
				pool.delete( id );
				return row;
			} );
			const arrivals = [ ...pool.values() ].sort( ( a, b ) => a.gid - b.gid );
			for ( let i = 0; i < expected.length; i++ ) {
				if ( expected[i] ) continue;
				if ( arrivals.length ) {
					expected[i] = arrivals.shift();
					continue;
				}
				while ( expected.length > i && !expected[expected.length - 1] ) expected.pop();
				if ( expected.length > i ) expected[i] = expected.pop();
			}
			expected.push( ...arrivals );
			stableSlots( previous, rows );
			assert.deepEqual( rows, expected );
		} ),
		{ seed: 241206, numRuns: 1200 }
	);
});

test("an unrelated attachment keeps the root chain and a missing mount differs from a missing parent", () => {
	const owner = createCharacterHierarchy(), root = { gid: 1 }, rider = { gid: 2, mountedOn: 9 };
	const first = owner.update( [ root, rider ] ).chains.get( 1 );
	const other = { gid: 3, attachment: { gid: 1 } };
	const next = owner.update( [ root, rider, other ] );
	assert.equal( next.chains.get( 1 ), first );
	assert.deepEqual( next.chains.get( 2 ), [ rider ] );
	assert.deepEqual( owner.update( [ root, { gid: 2, attachment: { gid: 9 } }, other ] ).chains.get( 2 ), [] );
	const last = owner.update( [ root ] );
	assert.equal( last.byGid.size, 1 );
	assert.equal( last.chains.size, 1 );
});

test("label translation matches the float matrix for drops, roots and riders without composing a matrix", () => {
	const rows = new Map(), points = createLabelPoints();
	let composed = 0;
	const queries = createCharacterQueries(
		{ snapshots: { index: rows } },
		{
			get: () => ({ model: 1 }),
			bindBoundsOf: () => [ 0, 0, 0, 0, 5 ]
		},
		{},
		{
			transformFor() {
				composed++;
				return new Float32Array( 16 );
			}
		}
	);
	const expected = [];
	for ( let i = 0; i < 128; i++ ) {
		const regionId = 25000 + i, x = i / 7, y = i / 9 + 7.0000003, z = -i / 11;
		const pose = { regionId, x, y, z, yaw: i };
		rows.set( i, { gid: i, pose, scale: 1.75, groundItem: i % 2 === 0 } );
		const matrix = placementInto( new Float32Array( 16 ), [ 0, 0 ], regionId, 25000, x, y, z, i );
		expected.push( matrix[12], matrix[13] + (i % 2 === 0 ? 5 : 10.75), matrix[14] );
		if ( i === 1 ) {
			rows.set( 999, { gid: 999, pose, scale: 1, mountedOn: i } );
			expected.push( matrix[12], matrix[13] + 15.75, matrix[14] );
		}
	}
	queries.labelPoints( 25000, new Set( rows.keys() ), points );
	assert.equal( points.count, rows.size );
	assert.deepEqual( points.xyz.slice( 0, points.count * 3 ), new Float32Array( expected ) );
	assert.equal( composed, 0 );
	rows.set( 1000, { gid: 1000, scale: 1, mountedOn: 1001 } );
	queries.labelPoints( 25000, new Set( [ 1000 ] ), points );
	assert.equal( composed, 1 );
});

test( "crowd storage respects device memory and keeps local cloth independent", async () => {
	const { crowdRenderBudget, CHARACTER_RENDER_BYTES } = await import(
		pathToFileURL( "src/engine/foundation/animation/character-budget.ts" ).href
	);
	const { sharedCloth } = await import(
		pathToFileURL( "src/engine/runtime/renderer/characters/cloth-lod.ts" ).href
	);
	for ( const memory of [ undefined, 0, 4 ] ) assert.equal( crowdRenderBudget( memory ), CHARACTER_RENDER_BYTES );
	assert.equal( crowdRenderBudget( 8 ), 96 * 1024 * 1024 );
	const plan = { cloth: true, skinnable: true };
	const remote = { animationLod: { crowded: true, local: false } };
	assert.equal( sharedCloth( plan, remote ), true );
	assert.equal( sharedCloth( { ...plan, skinnable: false }, remote ), false );
	assert.equal( sharedCloth( plan, { animationLod: { crowded: true, local: true } } ), false );
	assert.equal( sharedCloth( plan, {} ), false );
} );
