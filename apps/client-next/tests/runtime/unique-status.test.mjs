/*
===========================================================================

unique-status.test.mjs - the Unique Status feed and window (port-only)

The worker decodes the 0x3FC4 snapshot and 0x3FC5 updates whole or not
at all, the foundation shapes the window's rows and the notify list, and
the HUD alerts only on state changes it saw happen, only for the saved
list, and only while its Experimental row is on (#3531). Everything here
is port-only, not native.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";
const {
	createUniqueStatus,
	OP_UNIQUE_STATUS_SNAPSHOT,
	OP_UNIQUE_STATUS_UPDATE
} = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/unique-status/unique-status.ts"
);
const {
	emptyUniqueNotify,
	uniqueNotifyBook,
	uniqueNotifySavedBook,
	uniqueNotifySettings,
	uniqueStatusAgo,
	uniqueStatusAlertText,
	uniqueStatusClock,
	uniqueStatusFlips,
	uniqueStatusRows
} = await import( "../../src/engine/foundation/gameplay/unique-status.ts" );
const { askBrowserUnique, createUniqueStatusHud, notifyBrowserUnique } = await import(
	"../../src/engine/runtime/ui/hud/unique-status-hud.ts"
);
const { uniqueStatusView } = await import( "../../src/engine/runtime/ui/hud/unique-status-view.ts" );
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();

const NATIVE_CAPTIONS = new Map( [ [ "UIIT_STT_MOB_UNIQUE", "Unique" ], [ "UIIT_STT_LEVEL_LV", "Lv" ] ] );
const TIGER_GIRL = 1954;
const URUCHI = 1977;
const ISYUTARU = 2002;

const ALIVE_A = {
	refObjId: TIGER_GIRL,
	baseRefObjId: 0,
	name: "Tiger Girl",
	level: 20,
	alive: true,
	diedAtMs: 0,
	killer: ""
};
const DEAD_A = { ...ALIVE_A, alive: false, diedAtMs: 1_700_000_000_000, killer: "Ann" };
const ALIVE_B = { refObjId: URUCHI, baseRefObjId: 0, name: "Uruchi", level: 24, alive: true, diedAtMs: 0, killer: "" };
const DEAD_B = { ...ALIVE_B, alive: false, diedAtMs: 1_700_000_100_000, killer: "" };
const DEAD_C = {
	...DEAD_A,
	refObjId: ISYUTARU,
	name: "Isyutaru",
	level: 45,
	diedAtMs: 1_700_000_200_000,
	killer: "Bo"
};

/*
================
rowBytes

One row in the server's wire layout (wire uniquestatus.go): u32 ref,
u8 name length + name, u8 level, u16 base ref, u8 alive, u64 diedAtMs,
u8 killer length + killer.
================
*/
function rowBytes( row ) {
	const name = Buffer.from( row.name, "utf-8" ), killer = Buffer.from( row.killer, "utf-8" );
	const body = Buffer.alloc( 4 + 1 + name.length + 1 + 2 + 1 + 8 + 1 + killer.length );
	let at = 0;
	body.writeUInt32LE( row.refObjId, at );
	at += 4;
	body[at++] = name.length;
	name.copy( body, at );
	at += name.length;
	body[at++] = row.level;
	body.writeUInt16LE( row.baseRefObjId, at );
	at += 2;
	body[at++] = row.alive ? 1 : 0;
	body.writeBigUInt64LE( BigInt( row.diedAtMs ), at );
	at += 8;
	body[at++] = killer.length;
	killer.copy( body, at );
	return body;
}

/*
================
snapshotFrame
================
*/
function snapshotFrame( nowMs, rows ) {
	const head = Buffer.alloc( 10 );
	head.writeBigUInt64LE( BigInt( nowMs ), 0 );
	head.writeUInt16LE( rows.length, 8 );
	return {
		opcode: OP_UNIQUE_STATUS_SNAPSHOT,
		payload: new Uint8Array( Buffer.concat( [ head, ...rows.map( rowBytes ) ] ) )
	};
}

/*
================
updateFrame
================
*/
function updateFrame( nowMs, row ) {
	const head = Buffer.alloc( 8 );
	head.writeBigUInt64LE( BigInt( nowMs ), 0 );
	return {
		opcode: OP_UNIQUE_STATUS_UPDATE,
		payload: new Uint8Array( Buffer.concat( [ head, rowBytes( row ) ] ) )
	};
}

test("the worker decodes a snapshot whole and applies updates", () => {
	const owner = createUniqueStatus();
	assert.equal( owner.receive( { opcode: 0x3fc3, payload: new Uint8Array( 2 ) } ), false );
	assert.equal( owner.current(), null );

	assert.equal( owner.receive( snapshotFrame( 1_700_000_300_000, [ ALIVE_A, DEAD_C ] ) ), true );
	assert.deepEqual( owner.current(), {
		serverNowMs: 1_700_000_300_000,
		rows: [ ALIVE_A, DEAD_C ],
		revision: 1
	} );

	// An update replaces its row and keeps the list ordered by reference.
	assert.equal( owner.receive( updateFrame( 1_700_000_400_000, DEAD_A ) ), true );
	assert.deepEqual( owner.current()?.rows, [ DEAD_A, DEAD_C ] );
	assert.equal( owner.current()?.revision, 2 );

	// A first-learned row joins the list; a later snapshot replaces it wholesale.
	assert.equal( owner.receive( updateFrame( 1_700_000_500_000, ALIVE_B ) ), true );
	assert.deepEqual(
		owner.current()?.rows.map( ( row ) => row.refObjId ),
		[ TIGER_GIRL, URUCHI, ISYUTARU ]
	);
	const copy = { ...ALIVE_B, baseRefObjId: TIGER_GIRL };
	assert.equal( owner.receive( snapshotFrame( 1_700_000_600_000, [ copy ] ) ), true );
	assert.deepEqual( owner.current()?.rows, [ copy ] );

	// Clearing drops the feed but never restarts the revision.
	owner.clear();
	assert.equal( owner.current(), null );
	assert.equal( owner.receive( snapshotFrame( 1_700_000_700_000, [] ) ), true );
	assert.equal( owner.current()?.revision, 5 );
});

test("a malformed status frame is a protocol error and keeps the last feed", () => {
	const owner = createUniqueStatus();
	owner.receive( snapshotFrame( 1_700_000_300_000, [ ALIVE_A ] ) );

	const good = snapshotFrame( 1_700_000_400_000, [ ALIVE_B ] );
	assert.throws(
		() => owner.receive( { ...good, payload: good.payload.subarray( 0, good.payload.length - 1 ) } ),
		/Truncated/
	);
	assert.throws(
		() => owner.receive( { ...good, payload: new Uint8Array( [ ...good.payload, 0 ] ) } ),
		/Invalid/
	);
	// A count past the cap is refused before any row is read.
	const fat = snapshotFrame( 1_700_000_400_000, [] );
	new DataView( fat.payload.buffer ).setUint16( 8, 257, true );
	assert.throws( () => owner.receive( fat ), /count/ );
	// Bad UTF-8 in a name is refused, never decoded lossy.
	const badText = updateFrame( 1_700_000_400_000, ALIVE_A );
	badText.payload[13] = 0xff;
	assert.throws( () => owner.receive( badText ) );
	assert.deepEqual( owner.current()?.rows, [ ALIVE_A ] );
	assert.equal( owner.current()?.revision, 1 );
});

test("the gameplay worker publishes the feed and stays dark without frames", () => {
	// A server with SRO_UNIQUE_STATUS off sends nothing: the published
	// state has no feed and the window has nothing to draw or alert on.
	const quiet = createGameplay( () => {} );
	quiet.bootstrap( {} );
	assert.equal( quiet.take()?.uniqueStatus ?? null, null );
	quiet.dispose();

	const game = createGameplay( () => {} );
	game.bootstrap( {} );
	game.receive( snapshotFrame( 1_700_000_300_000, [ ALIVE_A, DEAD_C ] ), 0 );
	assert.deepEqual( game.take()?.uniqueStatus?.rows, [ ALIVE_A, DEAD_C ] );
	game.receive( updateFrame( 1_700_000_400_000, DEAD_A ), 0 );
	assert.deepEqual( game.take()?.uniqueStatus?.rows, [ DEAD_A, DEAD_C ] );
	game.dispose();
});

test("the Experimental row is on by default (owner, #5856)", () => {
	assert.equal( experimentalOptions( {} ).uniqueStatus, true );
	assert.equal( experimentalOptions( { uniqueStatus: false } ).uniqueStatus, false );
});

test("the tabs filter and order the rows", () => {
	const rows = [ DEAD_A, ALIVE_B, DEAD_C ];
	const names = ( list ) => list.map( ( row ) => row.name );
	// Alive first, then the highest level, then the name.
	assert.deepEqual( names( uniqueStatusRows( rows, "all", [] ) ), [ "Uruchi", "Isyutaru", "Tiger Girl" ] );
	assert.deepEqual( names( uniqueStatusRows( rows, "alive", [] ) ), [ "Uruchi" ] );
	assert.deepEqual( names( uniqueStatusRows( rows, "dead", [] ) ), [ "Isyutaru", "Tiger Girl" ] );
	assert.deepEqual(
		names( uniqueStatusRows( rows, "notify", [ ISYUTARU, TIGER_GIRL ] ) ),
		[ "Isyutaru", "Tiger Girl" ]
	);
	assert.deepEqual( uniqueStatusRows( rows, "notify", [] ), [] );
	// Not alive with no death on record has not appeared since the shard
	// started: it lists on All but never on Dead (#5856).
	const unseen = { ...DEAD_C, refObjId: 999, name: "Unseen", alive: false, diedAtMs: 0, killer: "" };
	assert.deepEqual( names( uniqueStatusRows( [ ...rows, unseen ], "dead", [] ) ), [ "Isyutaru", "Tiger Girl" ] );
	assert.ok( names( uniqueStatusRows( [ ...rows, unseen ], "all", [] ) ).includes( "Unseen" ) );
	// The source list is never reordered in place.
	assert.deepEqual( names( rows ), [ "Tiger Girl", "Uruchi", "Isyutaru" ] );
});

test("the Died column reads as a server clock and an age", () => {
	assert.equal( uniqueStatusAgo( 1_700_000_000_000, 1_700_000_030_000, statusCopy ), "just now" );
	assert.equal( uniqueStatusAgo( 1_700_000_000_000, 1_700_000_300_000, statusCopy ), "5 min ago" );
	assert.equal( uniqueStatusAgo( 1_700_000_000_000, 1_700_007_200_000, statusCopy ), "2 h ago" );
	assert.equal( uniqueStatusAgo( 1_700_000_000_000, 1_700_007_500_000, statusCopy ), "2 h 5 min ago" );
	assert.equal( uniqueStatusAgo( 1_700_000_000_000, 1_700_259_200_000, statusCopy ), "3 d ago" );
	// A death ahead of the local read (the two clocks mid-handshake) is now.
	assert.equal( uniqueStatusAgo( 1_700_000_500_000, 1_700_000_000_000, statusCopy ), "just now" );
	assert.equal( uniqueStatusClock( Date.UTC( 2026, 0, 2, 3, 4 ) ), "03:04" );
	assert.equal( uniqueStatusClock( Date.UTC( 2026, 11, 31, 23, 59 ) ), "23:59" );
});

test("flips are changes seen, never first sightings", () => {
	assert.deepEqual( uniqueStatusFlips( [], [ ALIVE_A, DEAD_C ] ), [] );
	assert.deepEqual( uniqueStatusFlips( [ ALIVE_A ], [ DEAD_A ] ), [ { row: DEAD_A, spawned: false } ] );
	assert.deepEqual( uniqueStatusFlips( [ DEAD_A ], [ ALIVE_A ] ), [ { row: ALIVE_A, spawned: true } ] );
	assert.deepEqual( uniqueStatusFlips( [ ALIVE_A ], [ ALIVE_A ] ), [] );
	assert.deepEqual( uniqueStatusFlips( [ ALIVE_A ], [] ), [] );

	assert.equal(
		uniqueStatusAlertText( { row: ALIVE_A, spawned: true } ),
		"Tiger Girl has spawned!"
	);
	assert.equal(
		uniqueStatusAlertText( { row: DEAD_A, spawned: false } ),
		"Tiger Girl was killed by Ann."
	);
	assert.equal(
		uniqueStatusAlertText( { row: DEAD_B, spawned: false } ),
		"Uruchi has died."
	);
});

test("a stored notify list reads back sanitized", () => {
	assert.deepEqual( uniqueNotifySettings( null ), emptyUniqueNotify() );
	assert.deepEqual( uniqueNotifySettings( "junk" ), emptyUniqueNotify() );
	assert.deepEqual(
		uniqueNotifySettings( { refs: [ 3, 1.9, 3, -2, "4", 2 ], deathsToo: true, sound: false, browser: 1 } ),
		{ refs: [ 1, 2, 3 ], spawns: true, deathsToo: true, sound: false, browser: false }
	);
	assert.deepEqual(
		uniqueNotifyBook( {
			Ann: { refs: [ 5 ], spawns: true, deathsToo: true, sound: false, browser: true },
			"": { refs: [ 1 ] },
			Bo: null
		} ),
		{
			Ann: { refs: [ 5 ], spawns: true, deathsToo: true, sound: false, browser: true },
			Bo: { refs: [], spawns: true, deathsToo: false, sound: false, browser: false }
		}
	);
	assert.deepEqual( uniqueNotifyBook( [] ), {} );
	// The appearances flag is on unless a stored list turned it off:
	// lists saved before its toggle existed mean on (#3923).
	assert.equal( uniqueNotifySettings( { refs: [ 1 ], spawns: false } ).spawns, false );
	assert.equal( uniqueNotifySettings( { refs: [ 1 ] } ).spawns, true );
});

test("two tabs saving notify lists keep each other's characters", () => {
	// One store both writers share (the game and the website write the
	// same record, #4433). A save re-reads the store and merges its
	// character in, as saveUniqueNotify and the site both do.
	let stored = "{}";
	const save = ( character, value ) => {
		stored = JSON.stringify( uniqueNotifySavedBook( JSON.parse( stored ), character, value ) );
	};
	// The game tab loaded an empty book; the website saves Bo first.
	save( "Bo", { refs: [ 7 ], spawns: true, deathsToo: true, sound: false, browser: true } );
	// The game now saves Ann from its stale load: Bo's entry survives.
	save( "Ann", { refs: [ TIGER_GIRL ], spawns: true, deathsToo: false, sound: false, browser: false } );
	// The website re-saving Bo keeps Ann, and its newer list lands.
	save( "Bo", { refs: [ 7, 9 ], spawns: true, deathsToo: true, sound: false, browser: true } );
	// The book the game re-reads (a storage event, a save) shows both.
	assert.deepEqual( uniqueNotifyBook( JSON.parse( stored ) ), {
		Ann: { refs: [ TIGER_GIRL ], spawns: true, deathsToo: false, sound: false, browser: false },
		Bo: { refs: [ 7, 9 ], spawns: true, deathsToo: true, sound: false, browser: true }
	} );
});

test("a save against a corrupt or nameless store keeps what is readable", () => {
	assert.deepEqual(
		uniqueNotifySavedBook( "junk", "Ann", {
			refs: [ 1 ],
			spawns: true,
			deathsToo: false,
			sound: false,
			browser: false
		} ),
		{ Ann: { refs: [ 1 ], spawns: true, deathsToo: false, sound: false, browser: false } }
	);
	assert.deepEqual(
		uniqueNotifySavedBook(
			{ Bo: { refs: [ 7 ], spawns: true, deathsToo: true, sound: false, browser: true } },
			"",
			{
				refs: [ 1 ],
				spawns: true,
				deathsToo: false,
				sound: false,
				browser: false
			}
		),
		{ Bo: { refs: [ 7 ], spawns: true, deathsToo: true, sound: false, browser: true } }
	);
});

test("the window edits a draft and saves it once", () => {
	const hud = createUniqueStatusHud( {
		Ann: { refs: [ TIGER_GIRL ], spawns: true, deathsToo: false, sound: false, browser: false }
	} );
	hud.attach( "Ann" );
	assert.deepEqual( hud.draft(), {
		refs: [ TIGER_GIRL ],
		spawns: true,
		deathsToo: false,
		sound: false,
		browser: false
	} );
	assert.equal( hud.dirty(), false );
	assert.deepEqual( hud.click( "unique-status-save" ), { save: null, playSound: false, askPermission: false } );

	hud.click( `unique-status-mark:${URUCHI}` );
	hud.click( "unique-status-deaths" );
	assert.equal( hud.dirty(), true );
	assert.deepEqual( hud.click( "unique-status-save" ), {
		save: { refs: [ TIGER_GIRL, URUCHI ], spawns: true, deathsToo: true, sound: false, browser: false },
		playSound: false,
		askPermission: false
	} );
	assert.equal( hud.dirty(), false );
	assert.deepEqual( hud.click( "unique-status-save" ), { save: null, playSound: false, askPermission: false } );

	// A different character re-reads the book and drops unsaved edits.
	hud.click( `unique-status-mark:${ISYUTARU}` );
	hud.attach( "Bo" );
	assert.deepEqual( hud.draft(), emptyUniqueNotify() );
	// The same character keeps them.
	hud.click( "unique-status-browser" );
	hud.attach( "Bo" );
	assert.equal( hud.draft().browser, true );
});

test("a book getter is read when a character attaches, not when the window is built", () => {
	// The runtime builds the UI before the platform that stores the book:
	// reading it at construction threw before the first frame.
	let reads = 0;
	let book = null;
	const hud = createUniqueStatusHud( () => {
		reads++;
		if ( book === null ) throw new Error( "platform not ready" );
		return book;
	} );
	assert.equal( reads, 0 );
	book = { Ann: { refs: [ URUCHI ], spawns: true, deathsToo: true, sound: false, browser: false } };
	hud.attach( "Ann" );
	assert.equal( reads, 1 );
	assert.deepEqual( hud.draft(), { refs: [ URUCHI ], spawns: true, deathsToo: true, sound: false, browser: false } );
});

test("clicks route to the window's own ids and nothing else's", () => {
	const hud = createUniqueStatusHud( {} );
	hud.attach( "Ann" );
	assert.equal( hud.click( "unique-rank-close" ), null );
	assert.equal( hud.click( "unique-status" ), null );
	assert.deepEqual( hud.click( "unique-status-tab:dead" ), { save: null, playSound: false, askPermission: false } );
	assert.equal( hud.state().tab, "dead" );
	// Browser notifications ask permission only on Save, and only then.
	hud.click( "unique-status-browser" );
	assert.deepEqual( hud.click( "unique-status-save" ), {
		save: { refs: [], spawns: true, deathsToo: false, sound: false, browser: true },
		playSound: false,
		askPermission: true
	} );
});

test("the list scrolls by wheel, thumb and buttons against the drawn geometry", () => {
	const hud = createUniqueStatusHud( {} );
	hud.attach( "Ann" );
	// Nothing drawn yet: the pointer is not the list's.
	assert.equal( hud.pointer( { kind: "scroll", x: 5, y: 5, delta: 120 } ), false );
	hud.noteDrawn( { rect: [ 0, 0, 100, 240 ], total: 30, page: 12 }, 100 );
	assert.equal( hud.pointer( { kind: "scroll", x: 500, y: 5, delta: 120 } ), false );
	assert.equal( hud.state().firstRow, 0 );
	assert.equal( hud.pointer( { kind: "scroll", x: 5, y: 5, delta: 120 } ), true );
	assert.equal( hud.state().firstRow, 1 );
	assert.equal( hud.pointer( { kind: "scroll", x: 5, y: 5, delta: -120 } ), true );
	assert.equal( hud.state().firstRow, 0 );
	// The bar's buttons step the same list.
	hud.click( "unique-status-scroll-down" );
	assert.equal( hud.state().firstRow, 1 );
	hud.click( "unique-status-scroll-up" );
	assert.equal( hud.state().firstRow, 0 );
	// The thumb: the view draws the bar as "unique-status-scroll", and
	// the scrollbar helper names its draggable thumb "<id>-thumb", so
	// the drag is answered under the drawn control's own id. A full-
	// travel drag reaches the last page, and the drag's end is the
	// list's too (consumed, position unchanged).
	assert.equal( hud.pointer( { kind: "drag", id: "unique-status-scroll-thumb", dy: 100 } ), true );
	assert.equal( hud.state().firstRow, 18 );
	assert.equal( hud.pointer( { kind: "drag-end", id: "unique-status-scroll-thumb" } ), true );
	assert.equal( hud.state().firstRow, 18 );
	assert.equal( hud.pointer( { kind: "drag", id: "other-thumb", dy: 10 } ), false );
});

test("the server clock runs forward between feed frames", () => {
	const hud = createUniqueStatusHud( {} );
	assert.equal( hud.serverNowMs( null, 5000 ), 0 );
	const feed = { serverNowMs: 100000, rows: [], revision: 3 };
	assert.equal( hud.serverNowMs( feed, 1000 ), 100000 );
	assert.equal( hud.serverNowMs( feed, 61000 ), 160000 );
	// A new revision rebases on its own frame time.
	assert.equal( hud.serverNowMs( { serverNowMs: 200000, rows: [], revision: 4 }, 62000 ), 200000 );
	hud.reset();
	assert.equal( hud.serverNowMs( feed, 1000 ), 100000 );
});

test("alerts follow the saved list and never the first feed", () => {
	const hud = createUniqueStatusHud( {} );
	hud.attach( "Ann" );
	hud.click( `unique-status-mark:${TIGER_GIRL}` );
	hud.click( "unique-status-save" );

	// The first feed is the baseline: the death already in it says nothing.
	const base = { serverNowMs: 1, rows: [ DEAD_A ], revision: 1 };
	assert.deepEqual( hud.reconcile( base, true ), [] );
	// A spawn of a marked unique alerts; its death does not without the toggle.
	const born = { serverNowMs: 2, rows: [ ALIVE_A ], revision: 2 };
	assert.deepEqual( hud.reconcile( born, true ), [ { row: ALIVE_A, spawned: true } ] );
	const gone = { serverNowMs: 3, rows: [ DEAD_A ], revision: 3 };
	assert.deepEqual( hud.reconcile( gone, true ), [] );

	hud.click( "unique-status-deaths" );
	hud.click( "unique-status-save" );
	const bornAgain = { serverNowMs: 4, rows: [ ALIVE_A ], revision: 4 };
	assert.deepEqual( hud.reconcile( bornAgain, true ), [ { row: ALIVE_A, spawned: true } ] );
	const goneAgain = { serverNowMs: 5, rows: [ DEAD_A ], revision: 5 };
	assert.deepEqual( hud.reconcile( goneAgain, true ), [ { row: DEAD_A, spawned: false } ] );

	// Unmarked uniques never alert: Uruchi arrives dead, then spawns.
	const wide = { serverNowMs: 6, rows: [ DEAD_A, DEAD_B ], revision: 6 };
	assert.deepEqual( hud.reconcile( wide, true ), [] );
	const bornB = { serverNowMs: 7, rows: [ DEAD_A, ALIVE_B ], revision: 7 };
	assert.deepEqual( hud.reconcile( bornB, true ), [] );
});

test("appearances off silences spawns but not deaths (#3923)", () => {
	const hud = createUniqueStatusHud( {} );
	hud.attach( "Ann" );
	hud.click( `unique-status-mark:${TIGER_GIRL}` );
	hud.click( "unique-status-deaths" );
	hud.click( "unique-status-spawns" );
	assert.deepEqual( hud.click( "unique-status-save" ), {
		save: { refs: [ TIGER_GIRL ], spawns: false, deathsToo: true, sound: false, browser: false },
		playSound: false,
		askPermission: false
	} );
	const base = { serverNowMs: 1, rows: [ DEAD_A ], revision: 1 };
	assert.deepEqual( hud.reconcile( base, true ), [] );
	const born = { serverNowMs: 2, rows: [ ALIVE_A ], revision: 2 };
	assert.deepEqual( hud.reconcile( born, true ), [] );
	const gone = { serverNowMs: 3, rows: [ DEAD_A ], revision: 3 };
	assert.deepEqual( hud.reconcile( gone, true ), [ { row: DEAD_A, spawned: false } ] );
});

/*
================
fakeNotification

Stands in for the browser's Notification until the returned restore
runs: the notices it made, and the answer a question gets.
================
*/
function fakeNotification( permission, answer = permission ) {
	const made = [];
	class FakeNotification {
		static permission = permission;
		static asked = 0;
		static async requestPermission() {
			FakeNotification.asked++;
			FakeNotification.permission = answer;
			return answer;
		}
		constructor( title, options ) {
			made.push( [ title, options ] );
		}
	}
	const previous = globalThis.Notification;
	globalThis.Notification = /** @type {any} */ (FakeNotification);
	return {
		made,
		FakeNotification,
		restore: () => {
			// An undefined Notification reads as no API, which is the state restored.
			globalThis.Notification = /** @type {any} */ (previous);
		}
	};
}

test("the browser notification speaks only when allowed and granted", () => {
	const flip = { row: ALIVE_A, spawned: true };
	const { made, FakeNotification, restore } = fakeNotification( "granted" );
	try {
		// Granted and allowed: the flip's alert line is the body.
		notifyBrowserUnique( flip, true );
		assert.deepEqual( made, [ [ "Tiger Girl", { body: "Tiger Girl has spawned!" } ] ] );
		// Allowed but not granted (refused or never asked): quiet.
		FakeNotification.permission = "denied";
		notifyBrowserUnique( flip, true );
		FakeNotification.permission = "default";
		notifyBrowserUnique( flip, true );
		assert.equal( made.length, 1 );
		// Granted but the saved list does not allow the browser: quiet.
		FakeNotification.permission = "granted";
		notifyBrowserUnique( flip, false );
		assert.equal( made.length, 1 );
	} finally {
		restore();
	}
	// No Notification API at all: quiet, and nothing throws.
	notifyBrowserUnique( flip, true );
	askBrowserUnique( statusCopy, () => assert.fail( "nobody to answer" ) );
});

test("Save asks again until the browser has allowed the alerts", () => {
	const { FakeNotification, restore } = fakeNotification( "default" );
	try {
		const hud = createUniqueStatusHud( {} );
		hud.attach( "Ann" );
		hud.click( "unique-status-browser" );
		assert.equal( defined( hud.click( "unique-status-save" ) ).askPermission, true );
		// The player closed the question: the same list saved again asks again.
		assert.deepEqual( hud.click( "unique-status-save" ), { save: null, playSound: false, askPermission: true } );
		// Blocked or allowed is an answer; an unchanged list asks nothing.
		FakeNotification.permission = "denied";
		assert.deepEqual( hud.click( "unique-status-save" ), { save: null, playSound: false, askPermission: false } );
		FakeNotification.permission = "granted";
		assert.deepEqual( hud.click( "unique-status-save" ), { save: null, playSound: false, askPermission: false } );
		// A later edit of an allowed list is no new question.
		hud.click( `unique-status-mark:${URUCHI}` );
		assert.equal( defined( hud.click( "unique-status-save" ) ).askPermission, false );
	} finally {
		restore();
	}
});

test("an allowed browser answers Save with a first notice, a blocking one with none", async () => {
	for ( const answer of [ "granted", "denied" ] ) {
		const { made, FakeNotification, restore } = fakeNotification( "default", answer );
		try {
			await new Promise( resolve => askBrowserUnique( statusCopy, () => resolve( undefined ) ) );
			assert.equal( FakeNotification.asked, 1 );
			const notice = [ "Unique Status", { body: "Browser notifications are on." } ];
			assert.deepEqual( made, answer === "granted" ? [ notice ] : [] );
		} finally {
			restore();
		}
	}
});

/** @type {import("../../src/engine/runtime/ui/hud/unique-status-view.ts").UniqueStatusViewInput} */
const VIEW_BASE = {
	origin: [ 100, 50, 560, 406 ],
	feed: { serverNowMs: 1_700_000_300_000, rows: [ ALIVE_A, DEAD_C ], revision: 1 },
	tab: "all",
	firstRow: 0,
	draft: { refs: [], spawns: true, deathsToo: false, sound: false, browser: false },
	dirty: false,
	notice: "granted",
	hover: null,
	serverNowMs: 1_700_000_300_000
};

/*
================
statusCopy

Use the HUD's custom lookup and stand in for the two retail captions.
================
*/
function statusCopy( key ) {
	return portCopy( key ) || NATIVE_CAPTIONS.get( key ) || "";
}

/*
================
viewTexts
================
*/
function viewTexts( view ) {
	return view.ops.filter( ( op ) => op.kind === "text" ).map( ( op ) => op.value );
}

test("the view shapes the four tabs and both row states", () => {
	const view = uniqueStatusView( VIEW_BASE, statusCopy );
	assert.ok(
		view.ops.some(
			( op ) => op.kind === "box" && op.title === "Unique Status" && op.rect[2] === 560
		)
	);
	assert.deepEqual( view.list, { rect: [ 110, 148, 540, 240 ], total: 2, page: 12 } );
	const tabs = view.ops.flatMap( ( op ) =>
		op.kind === "action" && op.id.startsWith( "unique-status-tab:" ) ? [ op ] : []
	);
	assert.deepEqual(
		tabs.map( ( op ) => [ op.id, op.label, op.selected ] ),
		[
			[ "unique-status-tab:all", "All", true ],
			[ "unique-status-tab:alive", "Alive", false ],
			[ "unique-status-tab:dead", "Dead", false ],
			[ "unique-status-tab:notify", "Notify list", false ]
		]
	);
	// The living row reads Alive; the dead one its server clock, age and killer.
	const texts = viewTexts( view );
	assert.ok( texts.includes( "Tiger Girl" ) );
	assert.ok( texts.includes( "Alive" ) );
	assert.ok( texts.includes( "Isyutaru" ) );
	assert.ok( texts.includes( "Dead" ) );
	assert.ok( texts.includes( "22:16 (1 min ago)" ), texts.join( "|" ) );
	assert.ok( texts.includes( "Bo" ) );
	assert.ok( texts.includes( "Times are server time." ) );
	// A respawned unique keeps its last kill on record, but its row reads
	// Alive with no death time and no killer.
	const respawned = uniqueStatusView( {
		...VIEW_BASE,
		feed: {
			serverNowMs: 1_700_000_300_000,
			rows: [ { ...ALIVE_A, diedAtMs: 1_700_000_000_000, killer: "Ann" } ],
			revision: 1
		}
	}, statusCopy );
	assert.ok( !viewTexts( respawned ).includes( "Ann" ), viewTexts( respawned ).join( "|" ) );
	// The footer sits below the last toggle row, never on it (#5856).
	const footer = view.ops.find( ( op ) => op.kind === "text" && op.value === "Times are server time." );
	const browser = view.ops.find( ( op ) => op.kind === "text" && op.value === "Browser notifications" );
	assert.ok( footer && browser );
	assert.ok( footer.rect[1] >= browser.rect[1] + browser.rect[3], `${footer.rect} over ${browser.rect}` );

	// Each tab filters: the dead tab hides the living, the notify tab
	// shows only the marked.
	const dead = uniqueStatusView( { ...VIEW_BASE, tab: "dead" }, statusCopy );
	assert.ok( viewTexts( dead ).includes( "Isyutaru" ) );
	assert.ok( !viewTexts( dead ).includes( "Tiger Girl" ) );
	const notify = uniqueStatusView( {
		...VIEW_BASE,
		tab: "notify",
		draft: { refs: [ ISYUTARU ], spawns: true, deathsToo: false, sound: false, browser: false }
	}, statusCopy );
	assert.ok( viewTexts( notify ).includes( "Isyutaru" ) );
	assert.ok( !viewTexts( notify ).includes( "Tiger Girl" ) );

	// The marks are checkboxes: on for the marked, off for the rest, and
	// the toggles ride along; Save waits for an unsaved change.
	const marked = uniqueStatusView( {
		...VIEW_BASE,
		draft: { refs: [ ISYUTARU ], spawns: true, deathsToo: true, sound: false, browser: false },
		dirty: true
	}, statusCopy );
	assert.deepEqual(
		marked.ops.flatMap( ( op ) => (op.kind === "button" ? [ op ] : []) ).map( ( op ) => [ op.id, op.selected ] ),
		[
			[ "unique-status-mark:1954:1954", false ],
			[ "unique-status-mark:2002:2002", true ],
			[ "unique-status-spawns", true ],
			[ "unique-status-deaths", true ],
			[ "unique-status-sound", false ],
			[ "unique-status-browser", false ]
		]
	);
	const checks = marked.ops.flatMap( ( op ) => (op.kind === "image" ? [ op.path ] : []) );
	assert.ok( defined( checks[0] ).endsWith( "com_checkbutton_off.texture" ) );
	assert.ok( defined( checks[1] ).endsWith( "com_checkbutton_on.texture" ) );
	const saveOf = ( shaped ) =>
		shaped.ops.flatMap( ( op ) => (op.kind === "action" && op.id === "unique-status-save" ? [ op ] : []) )[0];
	assert.equal( defined( saveOf( view ) ).disabled, true );
	assert.equal( defined( saveOf( marked ) ).disabled, false );
});

test("the browser toggle says why no notice can arrive", () => {
	const draft = { refs: [], spawns: true, deathsToo: false, sound: false, browser: true };
	const shown = ( extra ) => {
		const view = uniqueStatusView( { ...VIEW_BASE, draft, ...extra }, statusCopy );
		const label = viewTexts( view ).find( text => text.startsWith( "Browser notifications" ) );
		const save = view.ops.find( op => op.kind === "action" && op.id === "unique-status-save" );
		return [ label, save && "disabled" in save && save.disabled ];
	};
	const plain = "Browser notifications";
	assert.deepEqual( shown( { notice: "granted" } ), [ plain, true ] );
	assert.deepEqual( shown( { notice: "denied" } ), [
		"Browser notifications: blocked. Allow them in this site's settings.",
		true
	] );
	// A closed question leaves Save open to ask again.
	assert.deepEqual( shown( { notice: "default" } ), [
		"Browser notifications: not allowed yet. Press Save to ask again.",
		false
	] );
	assert.deepEqual( shown( { notice: "missing" } ), [ "Browser notifications: this browser has none.", true ] );
	// Before the Save, and with the toggle off, it is only the toggle.
	assert.deepEqual( shown( { notice: "default", dirty: true } ), [ plain, false ] );
	assert.deepEqual( shown( { notice: "denied", draft: { ...draft, browser: false } } ), [ plain, true ] );
});

test("the view reads empty without a feed and on an empty tab", () => {
	const none = uniqueStatusView( { ...VIEW_BASE, feed: null }, statusCopy );
	assert.ok( viewTexts( none ).includes( "No unique states yet - the shard's feed may be off." ) );
	assert.equal( none.list.total, 0 );
	const emptyTab = uniqueStatusView( { ...VIEW_BASE, tab: "notify" }, statusCopy );
	assert.ok( viewTexts( emptyTab ).includes( "Nothing on this tab." ) );
	assert.equal( emptyTab.list.total, 0 );
});

/*
================
statusFixture

The production UI with the Experimental status row set as given, and
the notify saves recorded.
================
*/
function statusFixture( enabled, extra = {} ) {
	const saved = [];
	const f = uiFixture(
		() => {},
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		{
			uniqueNotifyBook: () => ({}),
			saveUniqueNotify: ( character, value ) => saved.push( [ character, value ] )
		}
	);
	f.ui.event( {
		kind: "experimental-preferences",
		value: experimentalOptions( { uniqueStatus: enabled, ...extra } )
	} );
	return { f, saved };
}

test("the production UI draws the window, edits and saves the notify list", t => {
	const { f, saved } = statusFixture( true );
	t.after( () => f.dispose() );
	let now = 0;
	let view;
	const settle = ( steps ) => {
		for ( let i = 0; i < steps; i++ ) view = f.ui.step( f.state, now += 100 ) ?? view;
		return defined( view );
	};
	settle( 12 );
	Object.assign( f.state.gameplay, {
		uniqueStatus: { serverNowMs: 1_700_000_300_000, rows: [ ALIVE_A, DEAD_C ], revision: 1 }
	} );
	settle( 4 );
	// Nothing is drawn until the menu entry opens the window.
	assert.ok( !settle( 1 ).controls.some( ( control ) => control.id === "close-window:Unique Status" ) );
	f.ui.event( { kind: "activate", id: "open-window:Unique Status" } );
	settle( 2 );
	assert.ok( settle( 1 ).controls.some( ( control ) => control.id === "close-window:Unique Status" ) );
	assert.ok( f.hasText( "Unique Status" ) );
	assert.ok( f.hasText( "Tiger Girl" ) );
	assert.ok( f.hasText( "Isyutaru" ) );
	assert.ok( f.hasText( "Alive" ) );
	assert.ok( f.hasText( "Dead" ) );
	assert.ok( f.hasText( "Bo" ) );
	assert.ok( f.hasText( "Times are server time." ) );

	// The Dead tab hides the living; the mark is a draft until Save.
	f.ui.event( { kind: "activate", id: "unique-status-tab:dead" } );
	settle( 2 );
	assert.ok( !f.hasText( "Tiger Girl" ) );
	assert.ok( f.hasText( "Isyutaru" ) );
	f.ui.event( { kind: "activate", id: "unique-status-tab:all" } );
	f.ui.event( { kind: "activate", id: "unique-status-mark:2002:2002" } );
	settle( 2 );
	assert.deepEqual( saved, [] );
	f.ui.event( { kind: "activate", id: "unique-status-save" } );
	settle( 1 );
	assert.deepEqual( saved, [ [ "Player", {
		refs: [ 2002 ],
		spawns: true,
		deathsToo: false,
		sound: false,
		browser: false
	} ] ] );

	f.ui.event( { kind: "activate", id: "close-window:Unique Status" } );
	settle( 2 );
	assert.ok( !settle( 1 ).controls.some( ( control ) => control.id === "close-window:Unique Status" ) );
	assert.ok( !f.hasText( "Tiger Girl" ) );

	// Escape closes it like every panel.
	f.ui.event( { kind: "activate", id: "open-window:Unique Status" } );
	settle( 2 );
	assert.ok( f.hasText( "Tiger Girl" ) );
	f.ui.event( { kind: "key", code: "Escape" } );
	settle( 2 );
	assert.ok( !f.hasText( "Tiger Girl" ) );
});

test("the alert sound is off by default and heard on Save and on a marked flip", t => {
	const { f } = statusFixture( true );
	t.after( () => f.dispose() );
	let now = 0;
	// The sounds the next steps played.
	const heard = ( steps = 2 ) => {
		const before = f.sounds.length;
		for ( let i = 0; i < steps; i++ ) f.ui.step( f.state, now += 100 );
		return f.sounds.slice( before );
	};
	const feed = ( rows, revision ) =>
		Object.assign( f.state.gameplay, { uniqueStatus: { serverNowMs: 1_700_000_300_000, rows, revision } } );
	const press = ( id ) => f.ui.event( { kind: "activate", id } );
	heard( 12 );
	feed( [ DEAD_A, DEAD_B ], 1 );
	heard();
	press( `unique-status-mark:${TIGER_GIRL}` );
	press( "unique-status-save" );
	feed( [ ALIVE_A, DEAD_B ], 2 );
	assert.deepEqual( heard(), [] );

	// Save plays it once, so the player knows what to listen for.
	feed( [ DEAD_A, DEAD_B ], 3 );
	heard();
	const before = f.sounds.length;
	press( "unique-status-sound" );
	assert.equal( f.sounds.length, before );
	press( "unique-status-save" );
	press( "unique-status-save" );
	assert.deepEqual( f.sounds.slice( before ), [ "quest" ] );

	// Only a marked unique is heard, and once per appearance.
	feed( [ DEAD_A, ALIVE_B ], 4 );
	assert.deepEqual( heard(), [] );
	feed( [ ALIVE_A, ALIVE_B ], 5 );
	assert.deepEqual( heard( 5 ), [ "quest" ] );
});

test("the production UI draws no window while the Experimental row is off", t => {
	const { f } = statusFixture( false );
	t.after( () => f.dispose() );
	let now = 0;
	let view;
	const settle = ( steps ) => {
		for ( let i = 0; i < steps; i++ ) view = f.ui.step( f.state, now += 100 ) ?? view;
		return defined( view );
	};
	settle( 12 );
	Object.assign( f.state.gameplay, {
		uniqueStatus: { serverNowMs: 1_700_000_300_000, rows: [ ALIVE_A, DEAD_C ], revision: 1 }
	} );
	settle( 4 );
	// The menu carries no entry, so the window can never be opened.
	assert.ok( !(settle( 2 ).featureMenu ?? []).some( ( entry ) => entry.id === "toggle-window:Unique Status" ) );
	assert.ok( !settle( 1 ).controls.some( ( control ) => control.id === "close-window:Unique Status" ) );
	assert.ok( !f.hasText( "Tiger Girl" ) );
});

test("the Features menu lists both port-only entries together", t => {
	const { f } = statusFixture( true, { eventCalendar: true } );
	t.after( () => f.dispose() );
	let now = 0;
	let view;
	const settle = ( steps ) => {
		for ( let i = 0; i < steps; i++ ) view = f.ui.step( f.state, now += 100 ) ?? view;
		return defined( view );
	};
	settle( 12 );
	Object.assign( f.state.gameplay, {
		uniqueStatus: { serverNowMs: 1_700_000_300_000, rows: [ ALIVE_A, DEAD_C ], revision: 1 }
	} );
	settle( 4 );
	// Both entries list while both rows are on.
	const ids = (settle( 2 ).featureMenu ?? []).map( ( entry ) => entry.id );
	assert.ok( ids.includes( "toggle-window:Event Calendar" ) );
	assert.ok( ids.includes( "toggle-window:Unique Status" ) );
	// Its entry opens the Unique Status window.
	f.ui.event( { kind: "activate", id: "toggle-window:Unique Status" } );
	settle( 2 );
	assert.ok( f.hasText( "Tiger Girl" ) );
	assert.ok( settle( 1 ).controls.some( ( control ) => control.id === "close-window:Unique Status" ) );
});

test("with the row off changes are consumed silently", () => {
	const hud = createUniqueStatusHud( {} );
	hud.attach( "Ann" );
	hud.click( `unique-status-mark:${TIGER_GIRL}` );
	hud.click( "unique-status-deaths" );
	hud.click( "unique-status-save" );

	const base = { serverNowMs: 1, rows: [ DEAD_A ], revision: 1 };
	assert.deepEqual( hud.reconcile( base, true ), [] );
	// Off: the spawn is consumed, not queued (ui.ts closes the panel).
	const born = { serverNowMs: 2, rows: [ ALIVE_A ], revision: 2 };
	assert.deepEqual( hud.reconcile( born, false ), [] );
	// Back on: no alert for the change that happened while off.
	const gone = { serverNowMs: 3, rows: [ DEAD_A ], revision: 3 };
	assert.deepEqual( hud.reconcile( gone, true ), [ { row: DEAD_A, spawned: false } ] );

	// Leaving the world forgets the baseline: the next first feed is silent.
	hud.reset();
	assert.deepEqual( hud.reconcile( born, true ), [] );
});

test("the status window's lines ride port keys", () => {
	const copy = key => `{${key}}`;
	const view = uniqueStatusView( {
		...VIEW_BASE,
		feed: {
			serverNowMs: VIEW_BASE.serverNowMs,
			revision: 1,
			rows: [ ALIVE_A, DEAD_C, { ...ALIVE_B, alive: false } ]
		}
	}, copy );
	assert.ok( view.ops.some( op => op.kind === "box" && op.title === "{UIIT_PORT_UNIQUE_STATUS_TITLE}" ) );
	const tabs = view.ops.flatMap( op =>
		op.kind === "action" && op.id.startsWith( "unique-status-tab:" ) ? [ op.label ] : []
	);
	assert.deepEqual( tabs, [
		"{UIIT_PORT_UNIQUE_STATUS_ALL}",
		"{UIIT_PORT_UNIQUE_STATUS_ALIVE}",
		"{UIIT_PORT_UNIQUE_STATUS_DEAD}",
		"{UIIT_PORT_UNIQUE_STATUS_NOTIFY_LIST}"
	] );
	const texts = viewTexts( view );
	assert.ok( texts.includes( "{UIIT_STT_MOB_UNIQUE}" ) );
	assert.ok( texts.includes( "{UIIT_STT_LEVEL_LV}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_STATUS_STATUS}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_STATUS_DIED}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_HISTORY_KILLED_BY}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_STATUS_ALIVE}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_STATUS_DEAD}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_STATUS_WAITING}" ) );
	assert.ok( texts.includes( "22:16 ({UIIT_PORT_UNIQUE_STATUS_MIN_AGO})" ), texts.join( "|" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_HISTORY_FOOTER}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_STATUS_SPAWNS}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_STATUS_DEATHS}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_STATUS_BROWSER}" ) );
	assert.ok( view.ops.some( op => op.kind === "action" && op.label === "{UIIT_PORT_UNIQUE_STATUS_SAVE}" ) );
	const empty = uniqueStatusView( { ...VIEW_BASE, feed: null }, copy );
	assert.ok( viewTexts( empty ).includes( "{UIIT_PORT_UNIQUE_STATUS_EMPTY}" ) );
	const noRows = uniqueStatusView(
		{ ...VIEW_BASE, feed: { serverNowMs: 1, rows: [], revision: 1 } },
		copy
	);
	assert.ok( viewTexts( noRows ).includes( "{UIIT_PORT_UNIQUE_STATUS_EMPTY_TAB}" ) );
});

test("the relative time words ride port keys", () => {
	const asked = [];
	const copy = key => (asked.push( key ), "?");
	uniqueStatusAgo( 0, 30_000, copy );
	assert.equal( asked.pop(), "UIIT_PORT_UNIQUE_STATUS_JUST_NOW" );
	uniqueStatusAgo( 0, 300_000, copy );
	assert.equal( asked.pop(), "UIIT_PORT_UNIQUE_STATUS_MIN_AGO" );
	uniqueStatusAgo( 0, 7_200_000, copy );
	assert.equal( asked.pop(), "UIIT_PORT_UNIQUE_STATUS_H_AGO" );
	uniqueStatusAgo( 0, 7_500_000, copy );
	assert.equal( asked.pop(), "UIIT_PORT_UNIQUE_STATUS_H_MIN_AGO" );
	uniqueStatusAgo( 0, 259_200_000, copy );
	assert.equal( asked.pop(), "UIIT_PORT_UNIQUE_STATUS_D_AGO" );
	const fill = key => key === "UIIT_PORT_UNIQUE_STATUS_H_MIN_AGO" ? "%s h %s min ago" : "";
	assert.equal( uniqueStatusAgo( 0, 7_500_000, fill ), "2 h 5 min ago" );
});
