/*
===========================================================================

effect-program-missing.test.mjs - a missing effect program says so once

An effect whose per-effect program (asset schema 5, #3951) this release
does not serve - the file answers 404, so the asset owner calls it absent
or stale - was skipped silently: every combat effect on a stale asset
tree vanished, the server accepted every cast and the client reported
nothing (#4823). The skip stays; what changes is that the resources file
one presentation degradation per missing program, drained with the other
presentation degradations (characters.takePresentationDegradations) into
the client's degraded reports. A failure that can still succeed (a cut
transport) files nothing and keeps retrying; a missing character model
never files an effect program's report - it files one character-model
report of its own (#5882, character-model-missing.test.mjs).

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
const { effectProgramModel } = await import(
	sourceFileUrl( "src/engine/foundation/assets/effect-programs.ts" ).href
);

const FIRE = effectProgramModel( "skill/europe/eu_wizard_firea.efp" );
const ICE = effectProgramModel( "skill/europe/eu_wizard_colda.efp" );
const BODY = "/assets/char/europe/eu_man.glb";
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
	test(`a program answered ${name} files one degradation naming the program`, () => {
		const f = fixture( verdict );
		f.run( 2, [ FIRE ] );
		const taken = f.resources.takeDegradations();
		assert.equal( taken.length, 1, "one report for the missing program" );
		assert.equal( taken[0].code, "effect-program-missing" );
		assert.ok(
			taken[0].message.includes( "eu_wizard_firea.efp" ),
			`the report names the program (${taken[0].message})`
		);
		f.run( 2, [ FIRE ] );
		assert.deepEqual( f.resources.takeDegradations(), [], "not again while it stays wanted" );
		f.resources.reset();
		f.run( 2, [ FIRE ] );
		assert.equal( f.requests.length, 1, "a new world asks for it no more often (#4114)" );
		assert.deepEqual( f.resources.takeDegradations(), [], "and files it no second time" );
	});
}

test("two missing programs file one degradation each", () => {
	const f = fixture( { absent: true } );
	f.run( 2, [ FIRE, ICE ] );
	const taken = f.resources.takeDegradations();
	assert.equal( taken.length, 2 );
	assert.deepEqual(
		taken.map( row => row.message ).sort(),
		[
			"Missing effect program skill/europe/eu_wizard_colda.efp",
			"Missing effect program skill/europe/eu_wizard_firea.efp"
		]
	);
	assert.ok( taken.every( row => row.code === "effect-program-missing" ) );
});

test("a failure that may still succeed files nothing and keeps retrying", () => {
	const f = fixture( {} );
	f.run( 10, [ FIRE ] );
	assert.deepEqual( f.resources.takeDegradations(), [] );
	assert.ok( f.requests.length >= 4, `retried after each deadline (${f.requests.length} requests in 10 s)` );
	assert.ok( f.requests.length <= 6, `but never every frame (${f.requests.length} requests in 10 s)` );
});

test("a missing character model files no effect program report", () => {
	const f = fixture( { absent: true } );
	f.run( 2, [ BODY ] );
	assert.equal( f.resources.failed( BODY ), true, "the model still reads as failed" );
	const taken = f.resources.takeDegradations();
	assert.equal( taken.length, 1, "it files its own character model report instead (#5882)" );
	assert.equal( taken[0].code, "character-model-missing" );
	assert.ok( taken[0].message.includes( BODY ), `the report names the model (${taken[0].message})` );
});
