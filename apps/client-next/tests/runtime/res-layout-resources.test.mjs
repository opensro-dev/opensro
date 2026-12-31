/*
===========================================================================
res-layout-resources.test.mjs - sticky res-ui resource admission
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createResLayoutResources } = await import( "../../src/engine/runtime/ui/res-layout/res-layout-resources.ts" );
const { RES_LAYOUT_V1696_IMAGE_ROOT } = await import( "../../src/engine/foundation/ui/res-layout.ts" );
const fixture = JSON.parse(
	readFileSync( new URL( "../fixtures/res-ui-v1696/nifundermenubar_title.json", import.meta.url ), "utf8" )
);
test("admission preserves seed order and isolates optional failures", () => {
	const requested = [], pending = new Map();
	const assets = /** @type {any} */ ({
		available: () => 100,
		request: url => {
			requested.push( new URL( url ).pathname );
			return requested.length;
		},
		take: id => {
			const value = pending.get( id );
			pending.delete( id );
			return value;
		},
		cancel: () => {}
	});
	const owner = createResLayoutResources( assets, "https://example.test" );
	owner.step();
	// The seeded four live in the v1.696 set: the VSRO-only res-ui set has no
	// producer on a shard that does not run the VSRO import (#5148).
	assert.deepEqual( requested, [
		"/assets/data/res-ui-v1696/questlist.json",
		"/assets/data/res-ui-v1696/questminilist.json"
	] );
	owner.step( false, true );
	assert.deepEqual( requested.slice( 2 ), [
		"/assets/data/res-ui-v1696/nifcollectionwnd.json",
		"/assets/data/res-ui-v1696/nifcollectionitemstory.json"
	] );
	assert.throws( () => owner.request( "res-ui-v1696", "../bad" ) );
	owner.request( "res-ui-v1696", "nifundermenubar_title" );
	owner.step( false );
	assert.equal( requested[4], "/assets/data/res-ui-v1696/nifundermenubar_title.json" );
	pending.set( 5, { kind: "bytes", buffer: new TextEncoder().encode( JSON.stringify( fixture ) ) } );
	owner.step( false );
	assert.equal( owner.take( "res-ui-v1696", "nifundermenubar_title" )?.images?.root, RES_LAYOUT_V1696_IMAGE_ROOT );
	owner.request( "res-ui-v1696", "missing" );
	owner.step( false );
	pending.set( 6, { kind: "error" } );
	owner.step( false );
	assert.equal( owner.error(), null );
});

test("a quest layout the build never published is no error, and any other failure is", () => {
	for ( const absent of [ true, undefined ] ) {
		let id = 0;
		const assets = /** @type {any} */ ({
			available: () => 100,
			request: () => ++id,
			take: () => ({ kind: "error", error: "failed", absent }),
			cancel: () => {}
		});
		const owner = createResLayoutResources( assets, "https://example.test" );
		owner.step();
		assert.equal( owner.questsUnavailable(), false, "still on its way" );
		owner.step();
		assert.equal( owner.questsUnavailable(), true );
		assert.equal( owner.error() === null, absent === true );
	}
});

test("duplicate named requests and seeded quest requests reuse their entries", () => {
	const requested = [], pending = new Map();
	const assets = /** @type {any} */ ({
		available: () => 100,
		request: url => {
			requested.push( new URL( url ).pathname );
			return requested.length;
		},
		take: id => {
			const value = pending.get( id );
			pending.delete( id );
			return value;
		},
		cancel: () => {}
	});
	const owner = createResLayoutResources( assets, "https://example.test" );
	owner.request( "res-ui-v1696", "nifundermenubar_title" );
	owner.request( "res-ui-v1696", "nifundermenubar_title" );
	owner.request( "res-ui-v1696", "questlist" );
	assert.equal( owner.take( "res-ui-v1696", "nifundermenubar_title" ), null );
	assert.equal( owner.take( "res-ui-v1696", "questlist" ), null );
	owner.step();
	assert.equal(
		requested.filter( path => path === "/assets/data/res-ui-v1696/nifundermenubar_title.json" ).length,
		1
	);
	// The named quest request lands on the seeded entry, not a second ask.
	assert.equal( requested.filter( path => path === "/assets/data/res-ui-v1696/questlist.json" ).length, 1 );
	pending.set( 1, { kind: "bytes", buffer: new TextEncoder().encode( JSON.stringify( fixture ) ) } );
	owner.step();
	assert.equal( owner.take( "res-ui-v1696", "questlist" )?.images?.root, RES_LAYOUT_V1696_IMAGE_ROOT );
	assert.equal( requested.filter( path => path === "/assets/data/res-ui-v1696/questlist.json" ).length, 1 );
});
