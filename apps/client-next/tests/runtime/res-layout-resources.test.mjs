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
	assert.deepEqual( requested, [ "/assets/data/res-ui/questlist.json", "/assets/data/res-ui/questminilist.json" ] );
	owner.step( false, true );
	assert.deepEqual( requested.slice( 2 ), [
		"/assets/data/res-ui/nifcollectionwnd.json",
		"/assets/data/res-ui/nifcollectionitemstory.json"
	] );
	assert.throws( () => owner.request( "res-ui-v1696", "../bad" ) );
	owner.request( "res-ui-v1696", "nifundermenubar_title" );
	owner.step( false );
	assert.equal( requested[4], "/assets/data/res-ui-v1696/nifundermenubar_title.json" );
	pending.set( 5, { kind: "bytes", buffer: new TextEncoder().encode( JSON.stringify( fixture ) ) } );
	owner.step( false );
	assert.equal( owner.take( "res-ui-v1696", "nifundermenubar_title" )?.imageRoot, RES_LAYOUT_V1696_IMAGE_ROOT );
	owner.request( "res-ui-v1696", "missing" );
	owner.step( false );
	pending.set( 6, { kind: "error" } );
	owner.step( false );
	assert.equal( owner.error(), null );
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
	owner.request( "res-ui", "questlist" );
	assert.equal( owner.take( "res-ui-v1696", "nifundermenubar_title" ), null );
	assert.equal( owner.take( "res-ui", "questlist" ), null );
	owner.step();
	assert.equal(
		requested.filter( path => path === "/assets/data/res-ui-v1696/nifundermenubar_title.json" ).length,
		1
	);
	assert.equal( requested.filter( path => path === "/assets/data/res-ui/questlist.json" ).length, 1 );
	pending.set( 1, { kind: "bytes", buffer: new TextEncoder().encode( JSON.stringify( fixture ) ) } );
	owner.step();
	assert.equal( owner.take( "res-ui", "questlist" )?.imageRoot, "/assets/images/Media_extracted/" );
	assert.equal( requested.filter( path => path === "/assets/data/res-ui/questlist.json" ).length, 1 );
});
