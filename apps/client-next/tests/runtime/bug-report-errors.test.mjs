/*
===========================================================================

bug-report-errors.test.mjs - uncaught failures reach the report timeline

A stall with no exception anywhere in the report used to end the
investigation: the journal recorded a bare message for runtime failures
the game caught itself, and an uncaught throw (a RangeError inside a
frame loop, a rejected promise) left no stack to read. The journal now
records uncaught errors and rejections with their stacks, sanitised. The
first throw of each failure is kept for the page's life with a repeat
count, so a storm that began before the window still names its stack
(#3425), and a throwing loop cannot evict the player's input history.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readZipEntries } from "../helpers/zip-reader.mjs";
const { createJournal, JOURNAL_WINDOW_MS, timelineEvents } = await import(
	"../../src/engine/runtime/bug-report/journal.ts"
);
const { createDiagnosticUpload } = await import( "../../src/engine/runtime/bug-report/archive.ts" );

const ORIGIN = "http://127.0.0.1:5174";
// The paths the fake page loaded code from.
const PAGE_SCRIPTS = new Set( [
	"/src/stall.ts",
	"/src/frame.ts",
	"/src/chat.ts",
	"/src/f.ts",
	"/assets/index-abc.js",
	"/assets/index.js"
] );

/*
================
installPage

A fake page: an event-target window, the origin stacks are built from and
the scripts it loaded (PAGE_SCRIPTS, or the default lookup over a given
document's script elements).
================
*/
/**
 * @param {import("node:test").TestContext} t
 * @param {{ document?: { scripts: { src: string }[] }, scripts?: Set<string>, recentError?: (message: string) => void, firstError?: (failure: import("../../src/engine/runtime/bug-report/journal.ts").UncaughtFailure) => void }} [page]
 */
function installPage( t, { document, scripts = PAGE_SCRIPTS, firstError, recentError } = {} ) {
	let now = 0;
	t.mock.method( performance, "now", () => now );
	const saved = new Map(
		[ "window", "location", "document" ].map( key => [ key, Object.getOwnPropertyDescriptor( globalThis, key ) ] )
	);
	t.after( () => {
		for ( const [key, descriptor] of saved ) {
			if ( descriptor ) Object.defineProperty( globalThis, key, descriptor );
			else Reflect.deleteProperty( globalThis, key );
		}
	} );
	const window = new EventTarget();
	Object.defineProperty( globalThis, "window", { value: window, configurable: true } );
	Object.defineProperty( globalThis, "location", { value: { origin: ORIGIN }, configurable: true } );
	if ( document ) Object.defineProperty( globalThis, "document", { value: document, configurable: true } );
	const journal = createJournal(
		/** @type {HTMLCanvasElement} */ ({}),
		document ? { firstError, recentError } : { scriptPaths: () => scripts, firstError, recentError }
	);
	t.after( () => journal.dispose() );
	return {
		window,
		journal,
		advance( ms ) {
			now += ms;
		},
		errors() {
			return journal.since( 0 ).filter( event => event.kind === "error" );
		}
	};
}

/*
================
failWith

An uncaught error whose stack names the page origin, like a real throw.
================
*/
function failWith( message ) {
	const error = new RangeError( message );
	error.stack =
		`RangeError: ${message}\n    at stallBuy (${ORIGIN}/src/stall.ts:10:5)\n    at frame (${ORIGIN}/src/frame.ts:20:3)`;
	return error;
}

test("an uncaught error is recorded with its stack, origin stripped", t => {
	const page = installPage( t );
	const event = new Event( "error" );
	Object.assign( event, {
		error: failWith( "Maximum call stack size exceeded" ),
		message: "Maximum call stack size exceeded"
	} );
	page.window.dispatchEvent( event );
	const [record] = page.errors();
	assert.equal( record?.message, "Maximum call stack size exceeded" );
	assert.match( String( record?.stack ), /RangeError: Maximum call stack size exceeded/ );
	assert.match( String( record?.stack ), /at stallBuy \(\/src\/stall\.ts:10:5\)/ );
	assert.ok( !String( record?.stack ).includes( ORIGIN ), "the page origin stays behind" );
});

test("an unhandled rejection is recorded with its stack", t => {
	const page = installPage( t );
	const event = new Event( "unhandledrejection" );
	Object.assign( event, { reason: failWith( "async boom" ) } );
	page.window.dispatchEvent( event );
	const [record] = page.errors();
	assert.equal( record?.message, "async boom" );
	assert.match( String( record?.stack ), /at stallBuy/ );
});

test("a thrown non-error keeps its message and gains no stack", t => {
	const page = installPage( t );
	const event = new Event( "unhandledrejection" );
	Object.assign( event, { reason: "plain string failure" } );
	page.window.dispatchEvent( event );
	const [record] = page.errors();
	assert.equal( record?.message, "Unhandled rejection: plain string failure" );
	assert.equal( record?.stack, undefined );
});

/*
================
throwNow

Dispatches one uncaught error on the fake page.
================
*/
function throwNow( page, error ) {
	const event = new Event( "error" );
	Object.assign( event, { error, message: error.message } );
	page.window.dispatchEvent( event );
}

test("repeats of one failure are one event with a count", t => {
	const page = installPage( t );
	const failure = failWith( "same throw every frame" );
	for ( let i = 0; i < 5; i++ ) {
		throwNow( page, failure );
		page.advance( 16 );
	}
	const [record, ...rest] = page.errors();
	assert.equal( rest.length, 0, "the same failure is one event" );
	assert.equal( record.count, 5 );
	assert.equal( record.atMs, 0, "the event is the first throw" );
	assert.equal( record.lastAtMs, 64, "and remembers the last" );
});

test("a storm of distinct failures keeps eight, then the ring rate-limits the rest", t => {
	const page = installPage( t );
	for ( let i = 0; i < 30; i++ ) throwNow( page, failWith( `distinct failure ${i}` ) );
	// Eight kept for the page's life, then ten in the ring per minute.
	assert.equal( page.errors().length, 18, "the storm stops at the bound and the rate limit" );
	page.advance( 61000 );
	throwNow( page, failWith( "after the window" ) );
	assert.equal( page.errors().length, 19, "failures record again once the rate window passes" );
});

test("a 1 Hz storm whose first throw is older than the window still reports its stack", t => {
	// #3425: one RangeError, then bursts of the same throw minutes later.
	// The first throw left the two-minute ring and every repeat was
	// dropped as a repeat, so the report carried no stack at all.
	const page = installPage( t );
	const failure = failWith( "Maximum call stack size exceeded" );
	throwNow( page, failure );
	page.advance( 180000 );
	for ( let i = 0; i < 30; i++ ) {
		throwNow( page, failure );
		page.advance( 1000 );
	}
	const errors = page.journal.since( performance.now() - JOURNAL_WINDOW_MS ).filter( e => e.kind === "error" );
	assert.equal( errors.length, 1 );
	assert.match( String( errors[0].stack ), /at stallBuy \(\/src\/stall\.ts:10:5\)/ );
	assert.equal( errors[0].count, 31 );
	assert.equal( errors[0].atMs, 0, "the first throw, from before the window" );
	assert.equal( errors[0].lastAtMs, 209000 );
});

test("the timeline places a kept failure's last throw on the clock of its first", t => {
	// #3462: lastAtMs went out in raw performance.now() milliseconds beside
	// t in replay seconds, so the storm's end could not be placed on t's axis.
	const page = installPage( t );
	const failure = failWith( "Maximum call stack size exceeded" );
	throwNow( page, failure );
	page.advance( 180000 );
	for ( let i = 0; i < 30; i++ ) {
		throwNow( page, failure );
		page.advance( 1000 );
	}
	const zeroMs = 200000;
	const events = timelineEvents( page.journal.since( performance.now() - JOURNAL_WINDOW_MS ), zeroMs );
	const [error] = events.filter( e => e.kind === "error" );
	assert.equal( error.t, -200, "the first throw, in seconds before the replay's first frame" );
	assert.equal( error.lastT, 9, "the last throw, on the same zero and units" );
	assert.equal( error.lastT - error.t, 209 );
	assert.equal( "atMs" in error || "lastAtMs" in error, false, "no raw clock leaves the page" );
});

test("an ungrouped event carries no lastT", t => {
	const page = installPage( t );
	page.advance( 1500 );
	page.journal.record( "ui", { control: "slot", index: 3 } );
	const [event] = timelineEvents( page.journal.since( 0 ), 1000 );
	assert.equal( event.t, 0.5 );
	assert.equal( "lastT" in event, false );
});

test("the shared report keeps a kept failure's count and last time", async () => {
	const input = {
		"timeline.json": JSON.stringify( {
			events: [ {
				kind: "error",
				t: -180,
				stack: "RangeError: Maximum call stack size exceeded\n    at loop (/src/loop.ts:1:1)",
				frames: [ "    at /src/loop.ts:1:1" ],
				count: 31,
				lastT: 9
			} ]
		} )
	};
	const blob = await createDiagnosticUpload( input, { id: "BR-TEST", clip: null, maxBytes: 2 * 1024 * 1024 } );
	const entries = readZipEntries( await blob.arrayBuffer() );
	const [event] = JSON.parse( entries.get( "timeline.json" ).data.toString() ).events;
	assert.equal( event.count, 31 );
	assert.equal( event.lastT, 9 );
	assert.equal( event.stack, "RangeError\n    at /src/loop.ts:1:1" );
	assert.equal( event.frames, undefined, "the frames travel only inside the rebuilt stack" );
});

/*
================
sharedErrors

The error events of a shared report built from the given timeline events.
================
*/
async function sharedErrors( events ) {
	const input = { "timeline.json": JSON.stringify( { events } ) };
	const blob = await createDiagnosticUpload( input, { id: "BR-TEST", clip: null, maxBytes: 2 * 1024 * 1024 } );
	const entries = readZipEntries( await blob.arrayBuffer() );
	return JSON.parse( entries.get( "timeline.json" ).data.toString() ).events;
}

/*
================
sharedThrow

Throws value on a fake page that loaded PAGE_SCRIPTS and returns the
journal's record and its shared copy.
================
*/
async function sharedThrow( t, value, message ) {
	const page = installPage( t );
	const event = new Event( "error" );
	Object.assign( event, { error: value, message } );
	page.window.dispatchEvent( event );
	const [record] = page.errors();
	const [shared] = await sharedErrors( [ { ...record, t: 1 } ] );
	return { record, shared };
}

/*
================
withStack

An error of the given class and message carrying stack, as an engine
would have written it.
================
*/
function withStack( ErrorClass, message, stack ) {
	const error = new ErrorClass( message );
	error.stack = stack;
	return error;
}

test("the shared report keeps a stack's frames but never the thrown free text", async t => {
	const error = withStack(
		RangeError,
		"private wording",
		`RangeError: private wording\n    at stallBuy (${ORIGIN}/src/stall.ts:10:5)`
	);
	const { shared } = await sharedThrow( t, error, error.message );
	assert.equal( shared.stack, "RangeError\n    at /src/stall.ts:10:5" );
	assert.equal( shared.errorClass, "RangeError" );
	assert.equal( shared.message, undefined, "the free-text message stays on the player's machine" );
});

test("a frame keeps only its path, line and column; other origins and blobs stay behind", async t => {
	const error = withStack(
		RangeError,
		"Maximum call stack size exceeded",
		"RangeError: Maximum call stack size exceeded\n" +
			`    at walk (${ORIGIN}/assets/index-abc.js?v=7:1:2345)\n` +
			`    at step (blob:${ORIGIN}/0f3c-11aa:9:8)\n` +
			"    at lure (https://elsewhere.example/assets/index-abc.js:5:6)\n" +
			"    at async Promise.all (index 0)\n" +
			`    at run (${ORIGIN}/assets/index.js#top:3:4)`
	);
	const { shared } = await sharedThrow( t, error, error.message );
	assert.equal( shared.errorClass, "RangeError" );
	assert.equal( shared.message, "Maximum call stack size exceeded", "an engine text names the failure" );
	assert.equal(
		shared.stack,
		"RangeError: Maximum call stack size exceeded\n    at /assets/index-abc.js:1:2345\n    at /assets/index.js:3:4"
	);
});

test("a deep stack keeps its first twelve frames", async t => {
	const lines = Array.from( { length: 40 }, ( _, i ) => `    at f${i} (${ORIGIN}/src/f.ts:${i + 1}:1)` );
	const error = withStack( RangeError, "x", [ "RangeError: x", ...lines ].join( "\n" ) );
	const { shared } = await sharedThrow( t, error, error.message );
	const kept = shared.stack.split( "\n" );
	assert.equal( kept.length, 13 );
	assert.equal( kept[1], "    at /src/f.ts:1:1" );
	assert.equal( kept[12], "    at /src/f.ts:12:1" );
});

test("a multi-line message never ships a line as a frame, even one with an @", async t => {
	const message = "chat said hi\nmeet me at a@b.c\nfoo@bar.baz";
	const error = withStack( TypeError, message, `TypeError: ${message}\n    at send (${ORIGIN}/src/chat.ts:4:2)` );
	const { shared } = await sharedThrow( t, error, message );
	assert.equal( shared.stack, "TypeError\n    at /src/chat.ts:4:2" );
});

test("a headerless Firefox stack keeps its frames, and only its frames", async t => {
	const error = withStack(
		Error,
		"too much recursion",
		`walk@${ORIGIN}/assets/index.js?v=3:1:200\nstep@${ORIGIN}/assets/index.js:9:8\nmeet me at a@b.c\n`
	);
	const { shared } = await sharedThrow( t, error, error.message );
	assert.equal( shared.errorClass, undefined, "Firefox names no class in its stack" );
	assert.equal(
		shared.stack,
		"Error: too much recursion\n    at /assets/index.js:1:200\n    at /assets/index.js:9:8"
	);
});

test("a local file frame is no page script and stays behind", async t => {
	const error = withStack(
		RangeError,
		"x",
		"RangeError: x\n    at walk (file:///C:/Users/someone/game/index.js:1:2)"
	);
	const { shared } = await sharedThrow( t, error, error.message );
	assert.equal( shared.stack, undefined );
});

// opensro-web2-claude's review probes on #3702, kept as written.
test("review probe: a message line shaped like a V8 frame never ships", async t => {
	const message = "parse failed\n    at PLAYER TEXT HERE:1:2";
	const error = withStack( TypeError, message, `TypeError: ${message}\n    at send (${ORIGIN}/src/chat.ts:4:2)` );
	const { shared } = await sharedThrow( t, error, message );
	assert.equal( shared.stack, "TypeError\n    at /src/chat.ts:4:2" );
});

test("review probe: a message cut at a newline after the throw never ships its frame-shaped tail", async t => {
	const message = "parse failed\n    at PLAYER TEXT HERE:1:2\n    at MORE PLAYER TEXT:3:4";
	const error = withStack( TypeError, message, `TypeError: ${message}\n    at send (${ORIGIN}/src/chat.ts:4:2)` );
	error.message = "parse failed";
	const { shared } = await sharedThrow( t, error, error.message );
	assert.equal( shared.stack, "TypeError\n    at /src/chat.ts:4:2" );
});

test("a message line naming a page script ships its location, never its words", async t => {
	const message = `hi\n    at PLAYER WORDS (${ORIGIN}/src/chat.ts:7:8)`;
	const error = withStack( TypeError, message, `TypeError: ${message}\n    at send (${ORIGIN}/src/chat.ts:4:2)` );
	const { shared } = await sharedThrow( t, error, message );
	assert.ok( !/PLAYER|WORDS|hi/.test( shared.stack ), shared.stack );
	assert.ok(
		shared.stack.split( "\n" ).slice( 1 ).every( line => /^ {4}at \/src\/chat\.ts:\d+:\d+$/.test( line ) ),
		shared.stack
	);
});

test("a plain object carrying a stack ships only page-script locations", async t => {
	const value = { stack: `Error: x\n    at PLAYER TEXT HERE:1:2\n    at send (${ORIGIN}/src/chat.ts:4:2)` };
	const { record, shared } = await sharedThrow( t, value, "x" );
	assert.match( String( record?.stack ), /PLAYER TEXT/, "the local journal keeps it whole" );
	assert.equal( shared.stack, "Error\n    at /src/chat.ts:4:2" );
});

test("an error renamed with a newline never ships the name's second line", async t => {
	const error = withStack(
		TypeError,
		"boom",
		`TypeError\n    at PLAYER TEXT HERE:1:2: boom\n    at send (${ORIGIN}/src/chat.ts:4:2)`
	);
	error.name = "TypeError\n    at PLAYER TEXT HERE:1:2";
	const { shared } = await sharedThrow( t, error, "boom" );
	assert.equal( shared.stack, "TypeError\n    at /src/chat.ts:4:2" );
});

test("the shared copy never parses a stack: an event without the journal's frames ships none", async () => {
	const [event] = await sharedErrors( [ {
		kind: "error",
		t: 7,
		stack: "TypeError: x\n    at send (/src/chat.ts:4:2)"
	} ] );
	assert.equal( event.stack, undefined );
	assert.equal( event.errorClass, "TypeError" );
});

test("the shared copy drops a frame that is not the journal's shape", async () => {
	const [event] = await sharedErrors( [ {
		kind: "error",
		t: 8,
		stack: "TypeError: x",
		frames: [ "    at PLAYER TEXT HERE:1:2", "    at send (/src/chat.ts:4:2)", "    at /src/chat.ts:4:2" ]
	} ] );
	assert.equal( event.stack, "TypeError\n    at /src/chat.ts:4:2" );
});

test("by default the page's own script elements name its scripts", t => {
	const page = installPage( t, { document: { scripts: [ { src: `${ORIGIN}/assets/index-abc.js` }, { src: "" } ] } } );
	throwNow(
		page,
		withStack(
			RangeError,
			"x",
			`RangeError: x\n    at a (${ORIGIN}/assets/index-abc.js:1:2)\n    at b (${ORIGIN}/assets/other.js:3:4)`
		)
	);
	const [record] = page.errors();
	assert.deepEqual( record?.frames, [ "    at /assets/index-abc.js:1:2" ] );
});

test("a thrown non-error shares neither a class nor a message", async () => {
	const [event] = await sharedErrors( [ { kind: "error", t: 4, message: "a player wrote this" } ] );
	assert.equal( event.errorClass, undefined );
	assert.equal( event.message, undefined );
	assert.equal( event.stack, undefined );
	assert.equal( event.kind, "error" );
});

test("dispose disconnects the error capture", t => {
	const page = installPage( t );
	page.journal.dispose();
	const event = new Event( "error" );
	Object.assign( event, { error: failWith( "too late" ), message: "too late" } );
	page.window.dispatchEvent( event );
	assert.equal( page.errors().length, 0 );
});

// ============================================================================
// The automatic incident (#3684): the first throw of each failure, redacted
// ============================================================================

/*
================
incidentPage

A fake page whose journal hands its first throws to `filed`.
================
*/
function incidentPage( t ) {
	const filed = [];
	const page = installPage( t, { firstError: failure => filed.push( failure ) } );
	return { page, filed };
}

test("the first stack overflow files one incident with its frames, repeats file none", t => {
	const { page, filed } = incidentPage( t );
	for ( let i = 0; i < 5; i++ ) {
		throwNow( page, failWith( "Maximum call stack size exceeded" ) );
		page.advance( 1000 );
	}
	assert.deepEqual( filed, [ {
		message: "RangeError: Maximum call stack size exceeded",
		frames: [ "    at /src/stall.ts:10:5", "    at /src/frame.ts:20:3" ],
		foreign: false
	} ] );
});

test("an error our code builds files its class name, never its text", t => {
	const { page, filed } = incidentPage( t );
	const error = new Error( "Trade with PlayerName failed" );
	error.stack = `Error: Trade with PlayerName failed
    at stallBuy (${ORIGIN}/src/stall.ts:10:5)`;
	throwNow( page, error );
	// A subclass of an engine class is still our code's text.
	class StallError extends RangeError {}
	const sub = new StallError( "PlayerName's stall" );
	sub.stack = `RangeError: PlayerName's stall
    at chat (${ORIGIN}/src/chat.ts:3:1)`;
	throwNow( page, sub );
	// A renamed error's name is text as well. Its stack names only the
	// harness, never a page script, so it files nothing at all.
	const renamed = new TypeError( "x" );
	renamed.name = "TypeError PlayerName";
	throwNow( page, renamed );
	assert.deepEqual( filed.map( failure => failure.message ), [ "Error", "Error" ] );
	assert.ok( !JSON.stringify( filed ).includes( "PlayerName" ), "no thrown free text leaves the page" );
	assert.deepEqual( filed[0]?.frames, [ "    at /src/stall.ts:10:5" ] );
});

test("an overflow that ran only outside code files nothing and keeps nothing", t => {
	// 2026-11-25: seven live stack overflows arrived with no page frame
	// at all and once filed with their frames' location classes. Proven
	// foreign, they file nothing now.
	const { page, filed } = incidentPage( t );
	const deep = Array.from( { length: 6 }, () => "    at secretWalk (chrome-extension://abcdef/inject.js:3:9)" );
	const error = new RangeError( "Maximum call stack size exceeded" );
	error.stack = [
		"RangeError: Maximum call stack size exceeded",
		...deep,
		"    at evalPlayerName (<anonymous>:1:168)",
		"    at Array.map (<anonymous>)",
		`    at step (blob:${ORIGIN}/0f3c-11aa:9:8)`,
		"    at lure (https://elsewhere.example/assets/index-abc.js:5:6)"
	].join( "\n" );
	throwNow( page, error );
	assert.deepEqual( filed, [] );
	assert.deepEqual( page.errors(), [] );
	const text = JSON.stringify( page.journal.since( 0 ) );
	for ( const secret of [ "secretWalk", "abcdef", "evalPlayerName", "elsewhere", "0f3c" ] ) {
		assert.ok( !text.includes( secret ), `the journal carried ${secret}` );
	}
});

test("an overflow with a page frame files only the page frames", t => {
	const { page, filed } = incidentPage( t );
	const error = new RangeError( "Maximum call stack size exceeded" );
	error.stack =
		"RangeError: Maximum call stack size exceeded\n    at secretWalk (chrome-extension://abcdef/inject.js:3:9)\n" +
		`    at stallBuy (${ORIGIN}/src/stall.ts:10:5)`;
	throwNow( page, error );
	assert.deepEqual( filed[0]?.frames, [ "    at /src/stall.ts:10:5" ] );
});

test("the journal keeps sixty-four frames per error while it listens, and restores the limit after", t => {
	const before = Error.stackTraceLimit;
	Error.stackTraceLimit = 10;
	t.after( () => {
		Error.stackTraceLimit = before;
	} );
	const page = installPage( t, {} );
	assert.equal( Error.stackTraceLimit, 64 );
	page.journal.dispose();
	assert.equal( Error.stackTraceLimit, 10 );
});

test("a rejected non-error files as a rejection with its shape and no frames", t => {
	const { page, filed } = incidentPage( t );
	const event = new Event( "unhandledrejection" );
	Object.assign( event, { reason: "secret text" } );
	page.window.dispatchEvent( event );
	assert.deepEqual( filed, [ { message: "Rejection (string)", frames: [], foreign: false } ] );
	assert.ok( !JSON.stringify( filed ).includes( "secret" ), "never the reason's text" );
});

test("a rejection names an engine event's class and type, never a page class's name", t => {
	const { page, filed } = incidentPage( t );
	class SecretPageClass {}
	for ( const reason of [ new Event( "error" ), new SecretPageClass(), undefined ] ) {
		const event = new Event( "unhandledrejection" );
		Object.assign( event, { reason } );
		page.window.dispatchEvent( event );
	}
	assert.deepEqual( filed.map( row => row.message ), [
		"Rejection (Event: error)",
		"Rejection (object)",
		"Rejection (undefined)"
	] );
});

test("a storm of distinct failures files at most the kept eight", t => {
	const { page, filed } = incidentPage( t );
	for ( let i = 0; i < 20; i++ ) {
		const error = new TypeError( `failure ${i}` );
		error.stack = `TypeError: failure ${i}
    at f${i} (${ORIGIN}/src/f.ts:${i + 1}:1)`;
		throwNow( page, error );
	}
	assert.equal( filed.length, 8 );
});

test("a failure storming past the kept eight files once it proves a storm", t => {
	const { page, filed } = incidentPage( t );
	for ( let i = 0; i < 8; i++ ) {
		const error = new TypeError( `failure ${i}` );
		error.stack = `TypeError: failure ${i}
    at f${i} (${ORIGIN}/src/f.ts:${i + 1}:1)`;
		throwNow( page, error );
	}
	assert.equal( filed.length, 8 );
	// One-off repeats prove nothing yet.
	for ( let i = 0; i < 3; i++ ) throwNow( page, failWith( "Maximum call stack size exceeded" ) );
	assert.equal( filed.length, 8 );
	// The fourth throw is a storm, not an accident: it files, once.
	throwNow( page, failWith( "Maximum call stack size exceeded" ) );
	assert.equal( filed.length, 9 );
	assert.deepEqual( filed[8], {
		message: "RangeError: Maximum call stack size exceeded",
		frames: [ "    at /src/stall.ts:10:5", "    at /src/frame.ts:20:3" ],
		foreign: false
	} );
	throwNow( page, failWith( "Maximum call stack size exceeded" ) );
	assert.equal( filed.length, 9 );
});

/*
================
foreign failures

The live overflows of #3425 / #3684 (33 stacks, 2026-11-28) ran only
extension and eval'd frames. Such a failure files nothing at all; a
page frame, or a stack of bare native frames, keeps the failure ours.
================
*/
test("a failure that ran only another origin's code files nothing; bare native frames still file as ours", t => {
	const { page, filed } = incidentPage( t );
	const extension = new RangeError( "Maximum call stack size exceeded" );
	extension.stack = [
		"RangeError: Maximum call stack size exceeded",
		...Array.from( { length: 4 }, () => "    at walk (chrome-extension://abcdef/inject.js:3:9)" ),
		"    at Array.map (<anonymous>)"
	].join( "\n" );
	throwNow( page, extension );
	assert.equal( filed.length, 0 );
	const native = new RangeError( "Maximum call stack size exceeded" );
	native.stack =
		"RangeError: Maximum call stack size exceeded\n    at Array.map (<anonymous>)\n    at JSON.parse (<anonymous>)";
	throwNow( page, native );
	assert.equal( filed.length, 1 );
	assert.equal( filed[0].foreign, false, "bare native frames prove nothing" );
});

/*
================
foreign blind spots

A same-origin frame whose script the list never saw load may be ours, so
it never files as foreign; a stackless error is classified from the
window event's own source (58 of the 91 live overflows had no stack).
================
*/
test("a same-origin frame the script list missed keeps the failure ours", t => {
	const { page, filed } = incidentPage( t );
	const missed = new RangeError( "Maximum call stack size exceeded" );
	missed.stack = [
		"RangeError: Maximum call stack size exceeded",
		`    at walk (${ORIGIN}/assets/late-chunk-123.js:4:2)`,
		"    at walk (chrome-extension://abcdef/inject.js:3:9)"
	].join( "\n" );
	throwNow( page, missed );
	assert.equal( filed.length, 1 );
	// Our own origin's frame keeps its path and numbers, never its name.
	assert.deepEqual( filed[0].frames, [ "    at <same-origin> /assets/late-chunk-123.js:4:2", "    at <extension>" ] );
	assert.equal( filed[0].foreign, false );
});

test("a same-origin recursion folds to one located frame", t => {
	const { page, filed } = incidentPage( t );
	// Safari's shape (2026-12-02/03): no V8 frame limit, a hundred frames.
	const safari = new RangeError( "Maximum call stack size exceeded." );
	safari.stack = Array.from( { length: 100 }, () => `walk@${ORIGIN}/assets/entry-abc.js:9:17` ).join( "\n" );
	throwNow( page, safari );
	assert.deepEqual( filed[0].frames, [ "    at <same-origin> /assets/entry-abc.js:9:17 x100" ] );
	assert.equal( filed[0].foreign, false );
});

/*
================
throwStackless

Dispatches one uncaught error with no stack, as a cross-script or
overflowing throw arrives, and the event's own source.
================
*/
function throwStackless( page, filename, lineno = 7, colno = 3 ) {
	const error = new RangeError( "Maximum call stack size exceeded" );
	error.stack = "";
	const event = new Event( "error" );
	Object.assign( event, { error, message: error.message, filename, lineno, colno } );
	page.window.dispatchEvent( event );
}

test("a stackless error names its source: our script by path, another by class", t => {
	const { page, filed } = incidentPage( t );
	throwStackless( page, ORIGIN + "/src/stall.ts" );
	page.advance( 1000 );
	throwStackless( page, ORIGIN + "/src/stall.ts" );
	assert.equal( filed.length, 1, "a repeat from one source files once" );
	assert.deepEqual( filed[0].frames, [ "    at /src/stall.ts:7:3" ] );
	assert.equal( filed[0].foreign, false );
});

test("a foreign stackless error files nothing and never swallows one of ours", t => {
	const { page, filed } = incidentPage( t );
	throwStackless( page, "chrome-extension://abcdef/inject.js" );
	page.advance( 1000 );
	throwStackless( page, ORIGIN + "/src/stall.ts" );
	assert.equal( filed.length, 1, "only our own failure files" );
	assert.deepEqual( filed[0].frames, [ "    at /src/stall.ts:7:3" ] );
	assert.equal( filed[0].foreign, false );
});

test("a stackless error thrown by an extension files nothing", t => {
	const { page, filed } = incidentPage( t );
	throwStackless( page, "chrome-extension://abcdef/inject.js" );
	assert.deepEqual( filed, [] );
});

test("a proven foreign failure files nothing and is never the journal's to count", t => {
	// #5166: a player's report carried two counted RangeError buckets
	// whose stacks named none of the page's scripts, so the report read
	// as the client overflowing and the buckets took kept slots from
	// real failures. A proven foreign failure is not ours to report or
	// to count: nothing files, and the journal keeps nothing of it.
	const { page, filed } = incidentPage( t );
	const extension = new RangeError( "Maximum call stack size exceeded" );
	extension.stack = [
		"RangeError: Maximum call stack size exceeded",
		...Array.from( { length: 4 }, () => "    at walk (chrome-extension://abcdef/inject.js:3:9)" ),
		"    at Array.map (<anonymous>)"
	].join( "\n" );
	for ( let i = 0; i < 3; i++ ) {
		throwNow( page, extension );
		page.advance( 1000 );
	}
	assert.deepEqual( page.errors(), [], "the journal kept a foreign failure" );
	assert.deepEqual( filed, [], "a foreign failure filed" );
	// The slots the foreign storm would have filled stay free for ours.
	throwNow( page, failWith( "Maximum call stack size exceeded" ) );
	assert.equal( filed.length, 1 );
	assert.equal( page.errors().length, 1 );
	assert.equal( page.errors()[0]?.count, 1 );
});

test("recent errors share the journal's ownership, source and repeat count across the clip boundary", t => {
	const recent = [];
	const page = installPage( t, { recentError: message => recent.push( message ) } );
	for ( let second = 0; second < 6; second++ ) {
		throwStackless( page, "chrome-extension://example/content.js" );
		page.advance( 1000 );
	}
	assert.deepEqual( recent, [] );
	for ( let second = 0; second < 6; second++ ) {
		throwStackless( page, ORIGIN + "/src/stall.ts" );
		page.advance( 1000 );
	}
	page.advance( 300000 );
	assert.deepEqual( recent, [ "RangeError: Maximum call stack size exceeded at /src/stall.ts:7:3" ] );
	assert.equal( page.errors()[0].count, 6 );
	throwStackless( page, ORIGIN + "/src/stall.ts", 8 );
	assert.equal( recent.length, 2, "a different source remains visible" );
});

test("the report list ignores external rejection storms and keeps an unlocated client failure", t => {
	const recent = [];
	const page = installPage( t, { recentError: message => recent.push( message ) } );
	const error = new RangeError( "Maximum call stack size exceeded" );
	error.stack = "RangeError\n    at walk (chrome-extension://example/content.js:3:9)";
	for ( let second = 0; second < 6; second++ ) {
		throwNow( page, error );
		page.window.dispatchEvent( Object.assign( new Event( "unhandledrejection" ), { reason: error } ) );
		page.advance( 1000 );
	}
	assert.deepEqual( recent, [] );
	throwStackless( page, "" );
	assert.deepEqual( recent, [ "RangeError: Maximum call stack size exceeded" ] );
});

test("a null rejection includes only bounded page and event flags", t => {
	const { page, filed } = incidentPage( t );
	const event = new Event( "unhandledrejection" );
	Object.assign( event, { reason: null, promise: Promise.resolve( "sensitive" ) } );
	page.window.dispatchEvent( event );
	assert.match(
		filed[0].message,
		/^Rejection \(null, hidden=(true|false), offline=(true|false), trusted=false, promise=true\)$/
	);
	assert.ok( !JSON.stringify( filed ).includes( "sensitive" ) );
});
