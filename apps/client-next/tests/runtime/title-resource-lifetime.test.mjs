/*
===========================================================================

title-resource-lifetime.test.mjs - title completions survive world entry

Controls the worker boundary while using the real four-slot asset owner.
The UI integration collects hidden title work without another title render.

===========================================================================
*/
import { nativeTextureBytes } from "../helpers/native-texture-bytes.mjs";
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createAssets } = await import( "../../src/engine/runtime/assets/assets.ts" );
const { createTitleResources } = await import( "../../src/engine/runtime/ui/title/resources.ts" );
const { createUi } = await import( "../../src/engine/runtime/ui/ui.ts" );
const { createUiText } = await import( "../../src/engine/runtime/ui/text/text.ts" );
const ORIGIN = "https://fixture.invalid";
const CREATION_PATHS = [
	"/assets/cif/layouts/pscharactercreate_europe.json",
	"/assets/cif/layouts/pscharactercreatechina.json"
];
const FONT = {
	image: "/assets/fonts/fixture.png",
	atlasWidth: 1,
	atlasHeight: 1,
	fonts: {
		"0": {
			recordHeight: 1,
			ascent: 1,
			descent: 0,
			glyphs: {
				"63": { x: 0, y: 0, width: 1, height: 1, originX: 0, originY: 0, advanceX: 1 }
			}
		}
	}
};
/*
================
fixture
================
*/
function fixture( t ) {
	const messages = [];
	let worker;
	/*
	================
	ControlledWorker
	================
	*/
	class ControlledWorker {
		onmessage = null;
		/* ================ constructor ================ */
		constructor() {
			worker = this;
		}
		/* ================ postMessage ================ */
		postMessage( message ) {
			// The texture variant and pack mirror are control messages, not loads.
			if ( ![ "texture-variant", "pack-mirror" ].includes( message.kind ) ) messages.push( message );
		}
		/* ================ terminate ================ */
		terminate() {}
	}
	const original = Object.getOwnPropertyDescriptor( globalThis, "Worker" );
	Object.defineProperty( globalThis, "Worker", { configurable: true, value: ControlledWorker } );
	const assets = createAssets();
	t.after( () => {
		assets.dispose();
		if ( original ) Object.defineProperty( globalThis, "Worker", original );
		else Reflect.deleteProperty( globalThis, "Worker" );
	} );
	return {
		assets,
		messages,
		/* ================ complete ================ */
		reject( request, flags ) {
			worker.onmessage( { data: { kind: "error", id: request.id, error: "worker timed out", ...flags } } );
		},
		complete( request, failed = false ) {
			const path = new URL( request.url ).pathname;
			const value = path.includes( "font-atlas" ) ? FONT : { controlsByName: {}, sections: [], entries: {} };
			worker.onmessage( {
				data: failed ? { kind: "error", id: request.id, error: "fixture failure" } : request.decode === "png" ?
					{
						kind: "image",
						id: request.id,
						image: { width: 1, height: 1, close() {} }
					} :
					{
						kind: "bytes",
						id: request.id,
						buffer: path.endsWith( ".texture" ) ?
							nativeTextureBytes( 1, 1 ) :
							new TextEncoder().encode( JSON.stringify( value ) ).buffer
					}
			} );
		}
	};
}

for ( const failed of [ false, true ] ) {
	test(`hidden title drains late creation layouts, failed=${failed}`, t => {
		const { assets, messages, complete } = fixture( t );
		const owner = createTitleResources( assets, ORIGIN );
		t.after( () => owner.dispose() );
		assert.equal( owner.step( false ), false );
		assert.equal( messages.length, 0 );
		owner.step();
		for ( const request of messages.slice() ) complete( request );
		owner.step();
		assert.ok( owner.data(), "title becomes usable before creation layouts settle" );
		const creation = messages.slice( 4 );
		assert.deepEqual( creation.map( request => new URL( request.url ).pathname ), CREATION_PATHS );
		assert.equal( assets.available(), 2 );
		assert.equal( owner.step( false ), false );
		for ( const request of creation ) complete( request, failed );
		assert.equal( owner.step( false ), true );
		assert.equal( assets.available(), 4 );
		assert.equal( messages.length, 6, "hidden collection does not admit new work" );
		assert.equal( !!owner.error(), failed );
		if ( !failed ) {
			const data = owner.data();
			assert.ok( data );
			assert.ok( data.creation.every( Boolean ) );
			owner.step();
			assert.equal( messages.length, 6, "returning reuses collected layouts" );
		}
	});
}

test("hidden title does not admit remaining layouts when the first four finish", t => {
	const { assets, messages, complete } = fixture( t );
	const owner = createTitleResources( assets, ORIGIN );
	t.after( () => owner.dispose() );
	owner.step();
	for ( const request of messages.slice() ) complete( request );
	owner.step( false );
	assert.equal( assets.available(), 4 );
	assert.equal( messages.length, 4 );
	assert.ok( owner.data() );
	owner.step();
	assert.equal( messages.length, 6 );
});

test("world UI frames collect title layouts without rendering the title", t => {
	const { assets, messages, complete } = fixture( t );
	const ui = createUi( {
		assets,
		commands: () => {},
		publish: () => {},
		texture: () => {},
		base: ORIGIN,
		apiBase: ORIGIN
	} );
	t.after( () => ui.dispose() );
	/** @type {import('../../src/engine/contracts/ui.ts').UiView} */
	const view = {
		session: null,
		gameplay: null,
		entities: [],
		width: 1024,
		height: 768,
		worldReady: false,
		frontend: { phase: "intro", generation: 1, elapsed: 0, alpha: 1, logoAlpha: 0, error: null }
	};
	const completed = new Set();
	let creation = [];
	for ( let frame = 0; frame < 20 && creation.length < 2; frame++ ) {
		ui.step( view, frame );
		for ( const request of messages ) {
			if ( request.kind !== "load" || completed.has( request.id ) ) continue;
			if ( CREATION_PATHS.includes( new URL( request.url ).pathname ) ) continue;
			complete( request );
			completed.add( request.id );
		}
		creation = messages.filter( request =>
			request.kind === "load" && CREATION_PATHS.includes( new URL( request.url ).pathname )
		);
	}
	assert.equal( creation.length, 2, "title admitted both optional layouts" );
	assert.equal( messages.filter( m => m.url?.endsWith( "/native-ui-font-atlas.json" ) ).length, 1 );
	assert.ok( view.frontend );
	const world = { ...view, frontend: { ...view.frontend, phase: /** @type {const} */ ("world") } };
	ui.step( world, 100 );
	for ( const request of creation ) complete( request );
	ui.step( world, 101 );
	for ( const request of creation ) {
		assert.equal( assets.take( request.id ), null, "world frame already collected the hidden title result" );
	}
	assert.equal(
		messages.filter( request =>
			request.kind === "load" && CREATION_PATHS.includes( new URL( request.url ).pathname )
		).length,
		2
	);
});

test("one interrupted font request recovers for title and HUD together", t => {
	const { assets, messages, reject, complete } = fixture( t );
	const text = createUiText( assets, ORIGIN );
	const title = createTitleResources( assets, ORIGIN, text.font );
	t.after( () => {
		title.dispose();
		text.dispose();
	} );
	text.step( 0 );
	title.step();
	reject( messages[0], { transient: true } );
	for ( const job of messages.slice( 1 ) ) complete( job );
	text.step( 1 );
	title.step();
	for ( const job of messages.slice( 4 ) ) complete( job );
	title.step();
	assert.equal( text.error(), null );
	assert.equal( title.data(), null );
	assert.equal( assets.available(), 4 );
	text.step( 500 );
	assert.equal( messages.length, 6 );
	text.step( 501 );
	assert.equal( messages[6].url, messages[0].url );
	complete( messages[6] );
	assert.equal( text.step( 502 ), true );
	assert.equal( title.step(), true );
	assert.equal( title.data()?.font, text.font.value );
	assert.equal( text.height(), 1 );
	assert.equal( text.font.failure, null );
	assert.equal( assets.available(), 4 );
});

test("persistent font timeouts stop and preserve the original diagnostic", t => {
	const { assets, messages, reject } = fixture( t );
	const text = createUiText( assets, ORIGIN );
	t.after( () => text.dispose() );
	for ( const now of [ 0, 501, 2002 ] ) {
		text.step( now );
		reject( messages.at( -1 ), { transient: true } );
		text.step( now + 1 );
	}
	text.step( 9999 );
	assert.equal( messages.length, 3 );
	assert.deepEqual( text.font.failure, {
		path: "/assets/fonts/native-ui-font-atlas.json",
		message: "Unable to load the game font: worker timed out",
		transient: true,
		attempts: 3
	} );
	assert.equal( assets.available(), 4 );
});

for ( const flags of [ {}, { absent: true, transient: true }, { stale: true, transient: true } ] ) {
	test(`permanent font failure never loops ${JSON.stringify( flags )}`, t => {
		const { assets, messages, reject } = fixture( t );
		const text = createUiText( assets, ORIGIN );
		t.after( () => text.dispose() );
		text.step( 0 );
		reject( messages[0], flags );
		text.step( 1 );
		text.step( 9999 );
		assert.equal( messages.length, 1 );
		assert.equal( text.font.failure?.transient, false );
		assert.equal( assets.available(), 4 );
	});
}

test("font disposal cancels a scheduled retry and malformed bytes fail closed", t => {
	const { assets, messages, reject, complete } = fixture( t );
	const text = createUiText( assets, ORIGIN );
	text.step( 0 );
	reject( messages[0], { transient: true } );
	text.step( 1 );
	text.dispose();
	text.step( 9999 );
	assert.equal( messages.length, 1 );
	const next = createUiText( assets, ORIGIN );
	next.step( 0 );
	complete( { ...messages[1], url: ORIGIN + "/wrong.json" } );
	next.step( 1 );
	next.step( 9999 );
	assert.equal( messages.length, 2 );
	assert.equal( next.font.failure?.transient, false );
	assert.equal( next.font.value, null );
	next.dispose();
});
