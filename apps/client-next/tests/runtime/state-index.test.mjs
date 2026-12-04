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
const { createCharacterStateIndex, createRowMemo } = await import(
	"../../src/engine/runtime/characters/state-index.ts"
);

const FIRST_GID = 7;
const SECOND_GID = 9;
const CAST_TOKEN = 41;
const FULL_HP = 120;

/*
================
gameplayOf
================
*/
function gameplayOf( casts, vitals ) {
	return { casts, vitals };
}

test("a frozen batch that arrives again keeps its indices", () => {
	const index = createCharacterStateIndex();
	const entities = Object.freeze( [ { gid: FIRST_GID }, { gid: SECOND_GID } ] );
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
	const entities = [ { gid: FIRST_GID } ];
	index.update( entities, null );
	const replaced = { gid: FIRST_GID, moving: true };
	entities[0] = replaced;
	assert.equal( index.update( entities, null ).entitiesByGid.get( FIRST_GID ), replaced );
	entities.push( { gid: SECOND_GID } );
	assert.equal( index.update( entities, null ).entitiesByGid.size, 2 );
});

test("a row memo derives once per frozen array and every time otherwise", () => {
	let derived = 0;
	const memo = createRowMemo( rows => {
		derived++;
		return rows.length;
	} );
	const frozen = Object.freeze( [ FIRST_GID ] );
	memo.of( frozen );
	memo.of( frozen );
	assert.equal( derived, 1 );
	const open = [ FIRST_GID ];
	memo.of( open );
	open.push( SECOND_GID );
	assert.equal( memo.of( open ), 2 );
	assert.equal( derived, 3 );
});
