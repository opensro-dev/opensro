import { defined } from "../helpers/defined.mjs";
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const { innClip, innLocal } = await import( "../../src/engine/foundation/gameplay/tavern-walk.ts" );
const { tavernCrowd, service, chatter } = await import( "../../src/engine/foundation/gameplay/tavern-crowd.ts" );
const { servings, serveMatrices, placeDish } = await import( "../../src/engine/runtime/renderer/serving.ts" );
const { validateGeometry } = await import( "../../src/engine/foundation/rendering/geometry.ts" );
const anim = (await import( "../../src/engine/foundation/animation/tavern-dining.ts" )).createDining();
const actors = [ 0, 1, 2 ].flatMap( room => tavernCrowd( room, 0 ) );
test("tray hand-off eases from both ends and clears the rim", () => {
	const tray = servings[0].transform.slice(), table = tray.slice();
	table[12] = 10;
	assert.ok( placeDish( tray, table, .05 )[12] < .1 );
	assert.ok( placeDish( tray, table, .95 )[12] > 9.9 );
	assert.ok( placeDish( tray, table, .5 )[13] > .8 );
	assert.deepEqual( placeDish( tray, table, 1 ), table );
	assert.equal( tray[12], 0 );
});
test("two dining parties in the hall and one each upstairs and outside", () => {
	assert.equal( new Set( actors.map( a => a.gid ) ).size, 9 );
	for ( const room of [ 0, 1, 2 ] ) {
		const diners = tavernCrowd( room, 0 ).filter( a => a.clip !== "inn-service" );
		for ( const a of diners ) {
			const { x, z } = innLocal( a.pose );
			const times = Array.from(
				{ length: 32 },
				( _, t ) => defined( tavernCrowd( room, t ).find( row => row.gid === a.gid ) ).time
			);
			assert.ok( times.some( t => t === 2 ) && times.some( t => t === 5 ) );
			assert.ok( times.some( ( _, t ) => chatter( room, t, x, z ).some( ( [gid] ) => gid === a.gid ) ) );
		}
	}
});
test("waitress clears furniture on both deliveries and returns to bar", () => {
	for ( const g of servings ) validateGeometry( g );
	let last = service( 0 ).pose;
	for ( let i = 1; i <= 32 * 30; i++ ) {
		const p = service( i / 30 ).pose, clipped = innClip( last, p );
		assert.ok( clipped && Math.hypot( clipped.x - p.x, clipped.z - p.z ) < .001, "blocked at " + i / 30 );
		last = p;
	}
	for ( const [t, n] of [ [ 5, 2 ], [ 13, 2 ], [ 21, 1 ], [ 25, 1 ], [ 30, 2 ] ] ) {
		const ms = serveMatrices( servings[0].transform, service( t ).pose.regionId, t );
		assert.equal( ms.slice( 1 ).filter( m => m.length ).length, n );
	}
});
test("native guest and waitress skeletons accept full dining and service motion", t => {
	const dir = join( process.env.SRO_GENERATED_ROOT ?? "", "client-public" );
	const bake = join( dir, "assets/black-gull-dining.bin" );
	if ( !existsSync( bake ) ) return t.skip( "Requires the dining bake" );
	anim.loadDining( Uint8Array.from( readFileSync( bake ) ).buffer );
	for ( const a of actors ) {
		const b = readFileSync( join( dir, a.model ) );
		const doc = JSON.parse( b.subarray( 20, 20 + b.readUInt32LE( 12 ) ).toString() );
		const nodes = doc.nodes.map( n => ({ translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], ...n, parent: -1 }) );
		nodes.forEach( ( n, i ) => n.children?.forEach( j => nodes[j].parent = i ) );
		const clip = anim.withDining( { nodes, clips: [], images: [], primitives: [] }, a.clip ).clips[0];
		assert.ok( clip && clip.channels.length >= 14, a.model );
		for ( const c of clip.channels ) assert.ok( c.values.every( Number.isFinite ), a.model );
	}
});
