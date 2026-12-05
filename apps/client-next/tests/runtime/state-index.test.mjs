/*
===========================================================================

state-index.test.mjs - per-batch indices rebuild only when their rows change

A frozen array that arrives again proves its rows unchanged without being
read; an array edited in place is still noticed and indexed again.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
const { createCharacterStateIndex } = await import( "../../src/engine/runtime/characters/state-index.ts" );

const FIRST_GID = 7;
const SECOND_GID = 9;
const CAST_TOKEN = 41;
const FULL_HP = 120;
const PREDICTED_TOKEN = 40;

/*
================
entityOf

A test row as the entity state the index reads: it reads gid and kind only.
================
*/
/** @returns {import("../../src/engine/contracts/world").EntityState} */
function entityOf( row ) {
	return /** @type {any} */ (row);
}

/*
================
gameplayOf
================
*/
/** @returns {import("../../src/engine/contracts/gameplay").GameplayState} */
function gameplayOf( casts, vitals ) {
	return /** @type {any} */ ({ casts, vitals });
}

test("a frozen batch that arrives again keeps its indices", () => {
	const index = createCharacterStateIndex();
	const entities = Object.freeze( [ entityOf( { gid: FIRST_GID } ), entityOf( { gid: SECOND_GID } ) ] );
	const casts = Object.freeze( [ { caster: FIRST_GID, token: CAST_TOKEN } ] );
	const vitals = Object.freeze( [ { gid: FIRST_GID, hp: FULL_HP } ] );
	const first = index.update( entities, gameplayOf( casts, vitals ) );
	const { entitiesByGid, castByActor, vitalsByGid, castTokens } = first;
	const again = index.update( entities, gameplayOf( casts, vitals ) );
	assert.equal( again.entitiesByGid, entitiesByGid );
	assert.equal( again.castByActor, castByActor );
	assert.equal( again.vitalsByGid, vitalsByGid );
	assert.equal( again.castTokens, castTokens );
	assert.equal( again.castByActor.get( FIRST_GID ), casts[0] );
});

test("an array edited in place is indexed again", () => {
	const index = createCharacterStateIndex();
	const entities = [ entityOf( { gid: FIRST_GID } ) ];
	index.update( entities, null );
	const replaced = entityOf( { gid: FIRST_GID, moving: true } );
	entities[0] = replaced;
	assert.equal( index.update( entities, null ).entitiesByGid.get( FIRST_GID ), replaced );
	entities.push( entityOf( { gid: SECOND_GID } ) );
	assert.equal( index.update( entities, null ).entitiesByGid.size, 2 );
});

test("the per-batch sets follow their rows", () => {
	const index = createCharacterStateIndex();
	const structure = entityOf( { gid: SECOND_GID, kind: "structure" } );
	const entities = Object.freeze( [ entityOf( { gid: FIRST_GID, kind: "player" } ), structure ] );
	const casts = Object.freeze( [ { caster: FIRST_GID, token: CAST_TOKEN, predictedToken: PREDICTED_TOKEN } ] );
	const vitals = Object.freeze( [ { gid: FIRST_GID, hp: 0 }, { gid: SECOND_GID, hp: FULL_HP } ] );
	const sets = index.update( entities, gameplayOf( casts, vitals ) );
	assert.deepEqual( sets.structures, [ structure ] );
	assert.ok( sets.adoptingTokens.has( PREDICTED_TOKEN ) );
	assert.deepEqual( [ ...sets.deadGids ], [ FIRST_GID ] );
	const revived = Object.freeze( [ { gid: FIRST_GID, hp: FULL_HP } ] );
	assert.equal( index.update( entities, gameplayOf( casts, revived ) ).deadGids.size, 0 );
});
