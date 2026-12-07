/*
===========================================================================

character-model-missing.test.mjs - a missing character model says so once

A model the NPC manifest names but the pack index does not list - the
three level-0 fortress base models after a partial rebuild (#5882) -
was dropped at actor publish with nothing drawn and nothing reported:
the entity existed for the server and no character actor ever appeared.
The skip stays; what changes is that the resources file one presentation
degradation per missing model, drained with the other presentation
degradations (characters.takePresentationDegradations) into the client's
degraded reports, exactly as a missing effect program is filed (#4823).
A failure that can still succeed (a cut transport) files nothing and
keeps retrying, and a guild crest is never filed: a guild without one
uploaded is an ordinary state, not a mismatched build.

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createCharacterResources } = await import(
	sourceFileUrl( "src/engine/runtime/characters/resources/resources.ts" ).href
);

const HEADQUARTERS = "/assets/npc/headquarters_00.glb";
const TOWER = "/assets/npc/big_defensive_position_00.glb";
const CREST = "/marks/G123_4_5.crb";
const FRAME_SECONDS = 0.1;

/*
================
fixture

Character resources over an asset owner that answers every request with
one error result; `requests` counts what reached the owner.
================
*/
function fixture( verdict ) {
	let serial = 0;
	const results = new Map(), requests = [];
	const assets = {
		available: () => 4,
		request( url ) {
			requests.push( url );
			results.set( ++serial, { kind: "error", id: serial, error: "Asset HTTP 404", ...verdict } );
			return serial;
		},
		take( id ) {
			const result = results.get( id );
			results.delete( id );
			return result;
		},
		cancel( id ) {
			results.delete( id );
		}
	};
	const resources = createCharacterResources(
		assets,
		{ setCharacterModel() {}, setCharacterAnimation() {}, retainCharacterModels() {} },
		"http://fixture.invalid"
	);
	let now = 0;
	return {
		resources,
		requests,
		// Frames over `seconds`, wanting every path in `wanted` on each.
		run( seconds, wanted ) {
			for ( let t = 0; t < seconds; t += FRAME_SECONDS ) {
				resources.begin( now );
				for ( const path of wanted ) resources.ready( path );
				resources.poll();
				resources.retainWanted( [] );
				now += FRAME_SECONDS;
			}
		}
	};
}

for ( const [name, verdict] of [ [ "absent", { absent: true } ], [ "stale", { stale: true } ] ] ) {
	test(`a model answered ${name} files one degradation naming the model`, () => {
		const f = fixture( verdict );
		f.run( 2, [ HEADQUARTERS ] );
		const taken = f.resources.takeDegradations();
		assert.equal( taken.length, 1, "one report for the missing model" );
		assert.equal( taken[0].code, "character-model-missing" );
		assert.equal( taken[0].message, `Missing character model ${HEADQUARTERS}` );
		f.run( 2, [ HEADQUARTERS ] );
		assert.deepEqual( f.resources.takeDegradations(), [], "not again while it stays wanted" );
		f.resources.reset();
		f.run( 2, [ HEADQUARTERS ] );
		assert.equal( f.requests.length, 1, "a new world asks for it no more often (#4114)" );
		assert.deepEqual( f.resources.takeDegradations(), [], "and files it no second time" );
	});
}

test("two missing models file one degradation each", () => {
	const f = fixture( { absent: true } );
	f.run( 2, [ HEADQUARTERS, TOWER ] );
	const taken = f.resources.takeDegradations();
	assert.equal( taken.length, 2 );
	assert.deepEqual(
		taken.map( row => row.message ).sort(),
		[
			`Missing character model ${TOWER}`,
			`Missing character model ${HEADQUARTERS}`
		]
	);
	assert.ok( taken.every( row => row.code === "character-model-missing" ) );
});

test("a failure that may still succeed files nothing and keeps retrying", () => {
	const f = fixture( {} );
	f.run( 10, [ HEADQUARTERS ] );
	assert.deepEqual( f.resources.takeDegradations(), [] );
	assert.ok( f.requests.length >= 4, `retried after each deadline (${f.requests.length} requests in 10 s)` );
	assert.ok( f.requests.length <= 6, `but never every frame (${f.requests.length} requests in 10 s)` );
});

test("a guild crest answered absent files nothing", () => {
	const f = fixture( { absent: true } );
	f.run( 2, [ CREST ] );
	assert.equal( f.resources.failed( CREST ), true, "the crest still reads as failed" );
	assert.deepEqual( f.resources.takeDegradations(), [] );
});
