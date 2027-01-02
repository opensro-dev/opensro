import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import path from "node:path";
import { root } from "../../tools/project.mjs";
import { defined } from "../helpers/defined.mjs";
const compiled = await build( {
	entryPoints: [ path.join( root, "src/engine/runtime/assets/assets.ts" ) ],
	bundle: true,
	platform: "node",
	format: "esm",
	write: false,
	define: { "import.meta.url": JSON.stringify( "https://assets.test/assets.ts" ) }
} );
const { createAssets } = await import(
	"data:text/javascript;base64," + Buffer.from( compiled.outputFiles[0].contents ).toString( "base64" )
);
function fixture( t ) {
	const old = Object.getOwnPropertyDescriptor( globalThis, "Worker" );
	let worker;
	class Worker {
		messages = [];
		constructor() {
			worker = this;
		}
		postMessage( m ) {
			this.messages.push( m );
		}
		terminate() {}
	}
	Object.defineProperty( globalThis, "Worker", { configurable: true, value: Worker } );
	t.after( () => {
		if ( old ) Object.defineProperty( globalThis, "Worker", old );
		else delete globalThis.Worker;
	} );
	const assets = createAssets();
	t.after( () => assets.dispose() );
	return { assets, worker };
}
test("cancelled handles reserve capacity until the worker releases execution", t => {
	const { assets, worker } = fixture( t ),
		ids = Array.from( { length: 4 }, ( _, i ) => assets.request( "https://assets.test/" + i ) );
	assets.cancel( ids[0] );
	assert.equal( assets.available(), 0 );
	assert.throws( () => assets.request( "https://assets.test/replacement" ), /budget/ );
	assert.equal( assets.take( ids[0] ), null );
	defined( worker ).onmessage( { data: { kind: "released", id: ids[0] } } );
	assert.equal( assets.available(), 1 );
	assert.doesNotThrow( () => assets.request( "https://assets.test/replacement" ) );
});
test("duplicate URLs have independent cancellation and completion handles", t => {
	const { assets, worker } = fixture( t ),
		a = assets.request( "https://assets.test/a" ),
		b = assets.request( "https://assets.test/a" );
	assert.notEqual( a, b );
	assets.cancel( a );
	defined( worker ).onmessage( { data: { kind: "bytes", id: b, buffer: new ArrayBuffer( 1 ) } } );
	assert.equal( assets.take( a ), null );
	assert.equal( assets.take( b ).id, b );
	assert.equal( assets.take( b ), null );
	assert.deepEqual( defined( worker ).messages.filter( m => m.kind === "cancel" ).map( m => m.id ), [ a ] );
});
test("image ownership transfers only to the caller taking its handle", t => {
	const { assets, worker } = fixture( t );
	let closedA = 0, closedB = 0;
	const a = assets.request( "https://assets.test/a", 1024, "png" ),
		b = assets.request( "https://assets.test/a", 1024, "png" );
	defined( worker ).onmessage( {
		data: {
			kind: "image",
			id: a,
			image: {
				close() {
					closedA++;
				}
			}
		}
	} );
	defined( worker ).onmessage( {
		data: {
			kind: "image",
			id: b,
			image: {
				close() {
					closedB++;
				}
			}
		}
	} );
	const taken = assets.take( a );
	assets.cancel( b );
	assets.dispose();
	assert.equal( closedA, 0 );
	assert.equal( closedB, 1 );
	taken.image.close();
	assert.equal( closedA, 1 );
});

test("idle worker failure is observable independently of capacity and disposal", t => {
	const { assets, worker } = fixture( t );
	assert.deepEqual( assets.health(), { phase: "running" } );
	defined( worker ).onerror();
	assert.deepEqual( assets.health(), { phase: "failed", error: "Asset worker failed" } );
	assert.equal( assets.available(), 0 );
	assert.throws( () => assets.request( "https://assets.test/a" ), /Asset worker failed/ );
	assets.dispose();
	assert.deepEqual( assets.health(), { phase: "disposed" } );
});
test("worker failure retires owned completions and completes outstanding handles once", t => {
	const { assets, worker } = fixture( t );
	let closed = 0;
	const a = assets.request( "https://assets.test/a" ), b = assets.request( "https://assets.test/b" );
	defined( worker ).onmessage( {
		data: {
			kind: "image",
			id: a,
			image: {
				close() {
					closed++;
				}
			}
		}
	} );
	defined( worker ).onmessageerror();
	defined( worker ).onerror();
	assert.equal( closed, 1 );
	assert.equal( assets.take( a ).kind, "error" );
	assert.equal( assets.take( b ).kind, "error" );
	assert.equal( assets.take( b ), null );
});

test("failed load submission terminates the channel and retires outstanding results", t => {
	const { assets, worker } = fixture( t );
	let closed = 0, terminated = 0;
	defined( worker ).terminate = () => terminated++;
	const a = assets.request( "https://assets.test/a" ), b = assets.request( "https://assets.test/b" );
	defined( worker ).onmessage( {
		data: {
			kind: "image",
			id: a,
			image: {
				close() {
					closed++;
				}
			}
		}
	} );
	defined( worker ).postMessage = () => {
		throw Error( "channel unavailable" );
	};
	assert.throws( () => assets.request( "https://assets.test/c" ), /channel unavailable/ );
	assert.equal( assets.health().phase, "failed" );
	assert.match( assets.health().error, /submission failed/ );
	assert.equal( terminated, 1 );
	assert.equal( closed, 1 );
	assert.equal( assets.available(), 0 );
	assert.equal( assets.take( a ).kind, "error" );
	assert.equal( assets.take( b ).kind, "error" );
	assert.equal( assets.take( 3 ), null, "failed request never exposes an orphan handle" );
	assert.throws( () => assets.request( "https://assets.test/d" ), /submission failed/ );
});

test("failed cancellation submission fails remaining jobs instead of claiming healthy capacity", t => {
	const { assets, worker } = fixture( t ),
		a = assets.request( "https://assets.test/a" ),
		b = assets.request( "https://assets.test/b" );
	defined( worker ).postMessage = () => {
		throw Error( "cancel send failed" );
	};
	assert.throws( () => assets.cancel( a ), /cancel send failed/ );
	assert.equal( assets.take( a ), null );
	assert.equal( assets.take( b ).kind, "error" );
	assert.equal( assets.health().phase, "failed" );
	assert.equal( assets.available(), 0 );
});

test("progress messages do not complete handles or release download capacity", t => {
	const { assets, worker } = fixture( t ), id = assets.request( "https://assets.test/a" );
	const progress = {
		bytesReceived: 4096,
		bytesPerSecond: 1024,
		filesReady: 3,
		filesActive: 1,
		cacheHits: 2,
		currentFile: "/assets/a"
	};
	defined( worker ).onmessage( { data: { kind: "progress", progress } } );
	assert.deepEqual( assets.progress(), progress );
	assert.equal( assets.available(), 3 );
	assert.equal( assets.take( id ), null );
	defined( worker ).onmessage( { data: { kind: "bytes", id, buffer: new ArrayBuffer( 1 ) } } );
	assert.equal( assets.take( id ).kind, "bytes" );
	assert.equal( assets.available(), 4 );
});

test("a stalled load fails its own handle visibly and the shared owner lives", t => {
	let now = 0;
	t.mock.method( performance, "now", () => now );
	const { assets, worker } = fixture( t );
	const first = assets.request( "https://assets.test/stalled" ),
		second = assets.request( "https://assets.test/other" );
	now = 119999;
	assert.equal( assets.health().phase, "running" );
	assert.equal( assets.take( first ), null );
	now = 120000;
	// Both loads went silent for the whole stall window: each expires as a
	// transient error on its own handle, the owner never fails, and a retry
	// is a fresh request, not a thrown terminal error.
	assert.equal( assets.health().phase, "running" );
	assert.match( assets.take( first ).error, /timed out while loading \/stalled/ );
	assert.equal( assets.take( first ), null );
	const secondResult = assets.take( second );
	assert.match( secondResult.error, /timed out/ );
	assert.equal( secondResult.transient, true );
	// Expired jobs keep their slots until the worker acknowledges each
	// cancel; only then is the capacity really free again.
	assert.equal( assets.available(), 2 );
	defined( worker ).onmessage( { data: { kind: "released", id: first } } );
	defined( worker ).onmessage( { data: { kind: "released", id: second } } );
	assert.equal( assets.available(), 4 );
	assert.doesNotThrow( () => assets.request( "https://assets.test/retry" ) );
});
test("an unacknowledged cancellation is abandoned, keeps its slot and reports once", t => {
	let now = 0;
	t.mock.method( performance, "now", () => now );
	const { assets, worker } = fixture( t );
	const first = assets.request( "https://assets.test/stalled" );
	assets.cancel( first );
	// The acknowledgement window is the decode stall window (60 s): a
	// worker inside a sanctioned decode is silent that long (#2871).
	now = 59999;
	assert.equal( assets.health().phase, "running" );
	assert.deepEqual( assets.takeDegradations(), [] );
	now = 60000;
	assert.equal( assets.health().phase, "running" );
	assert.equal( assets.available(), 3 );
	const reported = assets.takeDegradations();
	assert.equal( reported.length, 1 );
	assert.equal( reported[0].code, "asset-cancel-unacknowledged" );
	assert.match( reported[0].message, /\/stalled/ );
	now = 90000;
	assets.health();
	assert.deepEqual( assets.takeDegradations(), [] );
	defined( worker ).onmessage( { data: { kind: "released", id: first } } );
	assert.equal( assets.available(), 4 );
});
test("every slot held by abandoned cancellations fails the owner with a named reason", t => {
	let now = 0;
	t.mock.method( performance, "now", () => now );
	const { assets } = fixture( t );
	for ( const name of [ "a", "b", "c", "d" ] ) assets.cancel( assets.request( "https://assets.test/" + name ) );
	now = 60000;
	assert.equal( assets.health().phase, "failed" );
	assert.match( assets.health().error, /stopped acknowledging cancellations: \/a, \/b, \/c, \/d/ );
});
test("the interface lane always has a slot, and borrows only free stream slots", t => {
	const { assets, worker } = fixture( t ),
		streams = Array.from( { length: 4 }, ( _, i ) => assets.request( "https://assets.test/s" + i ) );
	assert.equal( assets.available(), 0 );
	assert.throws( () => assets.request( "https://assets.test/s4" ), /budget/ );
	assert.equal( assets.available( "interface" ), 1 );
	const icon = assets.request( "https://assets.test/icon", 1024, "png", { lane: "interface" } );
	assert.equal( defined( worker ).messages.at( -1 ).lane, "interface", "the worker admits by the same lane" );
	assert.equal( defined( worker ).messages[0].lane, undefined );
	assert.equal( assets.available( "interface" ), 0 );
	assert.throws( () => assets.request( "https://assets.test/icon2", 1024, "png", { lane: "interface" } ), /budget/ );
	// A finished stream load frees a slot either lane may take.
	defined( worker ).onmessage( { data: { kind: "bytes", id: streams[0], buffer: new ArrayBuffer( 1 ) } } );
	assets.take( streams[0] );
	assert.equal( assets.available(), 1 );
	assert.equal( assets.available( "interface" ), 1 );
	const borrowed = assets.request( "https://assets.test/icon3", 1024, "png", { lane: "interface" } );
	// Two interface loads now: the streams keep the other three slots only.
	assert.equal( assets.available(), 0 );
	defined( worker ).onmessage( { data: { kind: "bytes", id: icon, buffer: new ArrayBuffer( 1 ) } } );
	assets.take( icon );
	assert.equal( assets.available(), 1, "a slot the interface lane frees goes back to the streams" );
	defined( worker ).onmessage( { data: { kind: "bytes", id: borrowed, buffer: new ArrayBuffer( 1 ) } } );
	assets.take( borrowed );
	assert.equal( assets.available(), 1, "while the interface lane is idle the streams hold four slots" );
	assert.equal( assets.available( "interface" ), 2 );
});
test("a warm-up flood on the interface lane never holds the world's stream loads out", t => {
	const { assets, worker } = fixture( t );
	// Each frame the UI owner takes its finished loads and refills every
	// slot its lane may take, then a world owner asks for one model; the
	// worker finishes every load between frames, as fast local packs do.
	let warm = 0, flood = [], model = null, frames = 0;
	const MAX_FRAMES = 8;
	while ( model === null && frames < MAX_FRAMES ) {
		frames++;
		for ( const id of flood ) assets.take( id );
		flood = [];
		while ( assets.available( "interface" ) > 0 ) {
			flood.push(
				assets.request( "https://assets.test/map_world_" + warm++, 1024, "bytes", { lane: "interface" } )
			);
		}
		if ( assets.available() > 0 ) model = assets.request( "https://assets.test/pulley.glb" );
		for ( const id of flood ) {
			defined( worker ).onmessage( { data: { kind: "bytes", id, buffer: new ArrayBuffer( 1 ) } } );
		}
	}
	assert.notEqual( model, null, "the model load was admitted while the warm-up ran" );
	assert.equal( frames, 1, "the model waited no frame behind the warm-up" );
});
test("a phone's background install waits for the whole-game row", t => {
	const { assets, worker } = fixture( t ), list = "https://assets.test/list.json";
	const installs = () => defined( worker ).messages.filter( m => m.kind === "install" );
	assets.install( list, true );
	assets.wholeGameInstall( false );
	assert.deepEqual( installs(), [] );
	assets.wholeGameInstall( true );
	assets.wholeGameInstall( true );
	assert.deepEqual( installs(), [ { kind: "install", url: list, wholeGame: true } ] );
	assets.install( list, true );
	assert.equal( installs().length, 2 );
});
test("a desktop's background install starts at once", t => {
	const { assets, worker } = fixture( t ), list = "https://assets.test/list.json";
	assets.install( list );
	assert.deepEqual( defined( worker ).messages.filter( m => m.kind === "install" ), [
		{ kind: "install", url: list, wholeGame: false }
	] );
});
