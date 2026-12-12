/*
===========================================================================

actor-placements.test.mjs - the cull shader's persistent matrix slots

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { createActorScene } = await import( "../../src/engine/runtime/renderer/characters/actor-scene.ts" );
const { ACTOR_RECORD, ACTOR_RECORD_VEC4S, ACTOR_JOB, NO_ACTOR_SLOT } = await import(
	"../../src/engine/foundation/rendering/actor-scene-layout.ts"
);

const actor = gid => /** @type {import("../../src/engine/contracts/character").CharacterActor} */ ({ gid });
const matrix = x => new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1 ] );

test("only mapped meshes publish placements, and recycled slots overwrite the old row", () => {
	const scene = createActorScene(), rows = new Map(), world = new Map(), query = new Map();
	scene.sync( rows, world );
	for ( let gid = 1; gid < 200; gid++ ) {
		rows.set( gid, actor( gid ) );
		world.set( gid, matrix( gid ) );
		scene.placed( world, actor( gid ), world.get( gid ), -1 );
	}
	assert.equal( scene.update().count, 0 );
	assert.equal( scene.slotFor( 500, world, -1 ), NO_ACTOR_SLOT );
	assert.equal( scene.slotFor( 1, query, -1 ), NO_ACTOR_SLOT );
	const slot = scene.slotFor( 1, world, -1 );
	assert.equal( slot, 0 );
	const first = scene.update();
	assert.equal( first.count, 1 );
	assert.equal( first.table[12], 1 );
	assert.equal( first.table[ACTOR_JOB], -1 );
	scene.placed( query, actor( 1 ), matrix( 20 ), -1 );
	scene.placed( world, actor( 1 ), matrix( 1 ), -1 );
	assert.equal( scene.update().count, 0 );
	scene.placed( world, actor( 1 ), matrix( 1 ), 3 );
	assert.equal( scene.update().count, 1 );
	scene.placed( world, actor( 1 ), matrix( 100 ), 6 );
	assert.equal( scene.update().count, 0, "the GPU socket owns the matrix" );
	scene.placed( world, actor( 1 ), matrix( 7 ), -1 );
	assert.equal( scene.update().table[12], 7 );
	rows.delete( 1 );
	scene.sync( rows, world );
	assert.equal( scene.slotFor( 2, world, -1 ), slot );
	const replaced = scene.update();
	assert.equal( replaced.count, 1 );
	assert.equal( replaced.table[12], 2 );
});

test("growth and device loss republish placements at the WGSL stride", () => {
	const scene = createActorScene(), rows = new Map(), world = new Map();
	scene.sync( rows, world );
	assert.equal( ACTOR_RECORD, ACTOR_RECORD_VEC4S * 4 );
	const size = scene.stats().capacity + 3;
	for ( let i = 0; i < size; i++ ) {
		rows.set( i, actor( i ) );
		world.set( i, matrix( i ) );
		assert.equal( scene.slotFor( i, world, -1 ), i );
	}
	const update = scene.update();
	assert.equal( update.count, size );
	for ( let i = 0; i < size; i++ ) assert.equal( update.table[i * ACTOR_RECORD + 12], i );
	assert.equal( scene.update().count, 0 );
	scene.invalidate();
	assert.equal( scene.update().count, size );
});
