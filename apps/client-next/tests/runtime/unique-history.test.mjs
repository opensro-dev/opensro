/*
===========================================================================

unique-history.test.mjs - the Unique History answer and window (port-only)

The worker decodes the 0x3FDA answer whole or not at all, its
Experimental row reads on by default (features-menu.test.mjs covers its
entry), and the window draws the kills the shard recorded - the unique,
the killer as recorded, and the time - with a waiting line while no
answer has come (#4961). Everything here is port-only, not native.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const {
	createUniqueHistory,
	OP_UNIQUE_HISTORY_SNAPSHOT
} = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/unique-history/unique-history.ts"
);
const { uniqueHistoryWhen } = await import( "../../src/engine/foundation/gameplay/unique-history.ts" );
const { createUniqueHistoryHud } = await import(
	"../../src/engine/runtime/ui/hud/unique-history-hud.ts"
);
const { uniqueHistoryView } = await import( "../../src/engine/runtime/ui/hud/unique-history-view.ts" );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();

const TIGER_GIRL = 1954;
const URUCHI = 1977;

/*
================
historyCopy

Resolve custom captions and emulate the shipped monster label.
================
*/
function historyCopy( key ) {
	return portCopy( key ) || (key === "UIIT_STT_MOB_UNIQUE" ? "Unique" : "");
}

/*
================
killBytes

One kill in the server's wire layout (wire uniquehistory.go): u32
ref, u8 name length + name, u8 killer length + killer, u64 atMs.
================
*/
function killBytes( kill ) {
	const name = Buffer.from( kill.name, "utf8" );
	const killer = Buffer.from( kill.killer, "utf8" );
	const out = Buffer.alloc( 4 + 1 + name.length + 1 + killer.length + 8 );
	let at = 0;
	out.writeUInt32LE( kill.refObjId, at );
	at += 4;
	out.writeUInt8( name.length, at );
	at += 1;
	name.copy( out, at );
	at += name.length;
	out.writeUInt8( killer.length, at );
	at += 1;
	killer.copy( out, at );
	at += killer.length;
	out.writeBigUInt64LE( BigInt( kill.atMs ), at );
	return out;
}

/*
================
snapshotBytes

One 0x3FDA body: u64 serverNowMs, u16 count, then the kills.
================
*/
function snapshotBytes( serverNowMs, kills ) {
	const head = Buffer.alloc( 10 );
	head.writeBigUInt64LE( BigInt( serverNowMs ), 0 );
	head.writeUInt16LE( kills.length, 8 );
	return Buffer.concat( [ head, ...kills.map( killBytes ) ] );
}

const KILLS = [
	{ refObjId: URUCHI, name: "Uruchi", killer: "Bo", atMs: 1_700_000_100_000 },
	{ refObjId: TIGER_GIRL, name: "Tiger Girl", killer: "Ann", atMs: 1_700_000_000_000 }
];

test("the worker decodes a populated answer newest first, whole or not at all", () => {
	const history = createUniqueHistory();
	assert.equal( history.current(), null );
	assert.equal( history.receive( { opcode: 0x3fc4, payload: new Uint8Array( 0 ) } ), false );
	const payload = new Uint8Array( snapshotBytes( 1_700_000_200_000, KILLS ) );
	assert.equal( history.receive( { opcode: OP_UNIQUE_HISTORY_SNAPSHOT, payload } ), true );
	const feed = history.current();
	assert.equal( feed?.serverNowMs, 1_700_000_200_000 );
	assert.deepEqual( feed?.kills, KILLS );
	assert.throws(
		() =>
			history.receive( {
				opcode: OP_UNIQUE_HISTORY_SNAPSHOT,
				payload: payload.subarray( 0, payload.length - 1 )
			} ),
		/Truncated|tail/
	);
	assert.deepEqual( history.current()?.kills, KILLS, "a refused frame changed nothing" );
});

test("the row reads on by default and only off when turned off", () => {
	assert.equal( experimentalOptions( {} ).uniqueHistory, true );
	assert.equal( experimentalOptions( { uniqueHistory: false } ).uniqueHistory, false );
});

test("the window draws a populated history and waits with none", () => {
	const feed = { serverNowMs: 1_700_000_200_000, kills: KILLS, revision: 1 };
	const view = uniqueHistoryView(
		{ origin: [ 0, 0, 560, 300 ], feed, firstRow: 0, serverNowMs: feed.serverNowMs },
		historyCopy
	);
	const texts = view.ops.filter( op => op.kind === "text" ).map( op => op.value );
	assert.deepEqual( texts.slice( 0, 3 ), [ "Unique", "Killed by", "Time" ] );
	assert.ok( texts.includes( "Uruchi" ) && texts.includes( "Bo" ) );
	assert.ok( texts.includes( "Tiger Girl" ) && texts.includes( "Ann" ) );
	assert.ok( texts.some( value => value.includes( "(" ) && value.includes( "ago)" ) ) );
	assert.equal( uniqueHistoryWhen( 1_700_000_000_000, 1_700_000_200_000, historyCopy ), "22:13 (3 min ago)" );

	const waiting = uniqueHistoryView(
		{ origin: [ 0, 0, 560, 300 ], feed: null, firstRow: 0, serverNowMs: 0 },
		historyCopy
	);
	assert.ok(
		waiting.ops.some( op => op.kind === "text" && op.value.startsWith( "Waiting for the shard's answer" ) )
	);
	const empty = uniqueHistoryView( {
		origin: [ 0, 0, 560, 300 ],
		feed: { serverNowMs: 1, kills: [], revision: 1 },
		firstRow: 0,
		serverNowMs: 1
	}, historyCopy );
	assert.ok( empty.ops.some( op => op.kind === "text" && op.value === "No unique kills recorded yet." ) );
});

test("the list scrolls by whole rows and clamps at its end", () => {
	const hud = createUniqueHistoryHud();
	hud.noteDrawn( { rect: [ 0, 0, 100, 100 ], total: 30, page: 12 } );
	assert.equal( hud.click( "unique-history-scroll-down" ), true );
	assert.equal( hud.state().firstRow, 1 );
	assert.equal( hud.pointer( { kind: "scroll", x: 50, y: 50, delta: -1 } ), true );
	assert.equal( hud.state().firstRow, 0 );
	assert.equal( hud.pointer( { kind: "scroll", x: 500, y: 50, delta: 1 } ), false );
	assert.equal( hud.click( "unrelated" ), false );
	hud.reset();
	assert.equal( hud.state().firstRow, 0 );
});

test("the scrollbar thumb drag moves the list over its travel", () => {
	const hud = createUniqueHistoryHud();
	// The view draws the bar as "unique-history-scroll", and the
	// scrollbar helper names its draggable thumb "<id>-thumb": the
	// drag has to be answered under the drawn control's own id.
	hud.noteDrawn( { rect: [ 0, 0, 100, 100 ], total: 30, page: 12 }, 100 );
	for ( let i = 0; i < 50; i++ ) {
		assert.equal( hud.pointer( { kind: "drag", id: "unique-history-scroll-thumb", dy: 1 } ), true );
	}
	assert.equal( hud.state().firstRow, 9 );
	assert.equal( hud.pointer( { kind: "drag", id: "unique-history-scroll-thumb", dy: -100 } ), true );
	assert.equal( hud.state().firstRow, 0 );
});

test("the history window asks the HUD for native and custom captions", () => {
	const feed = { serverNowMs: 1_700_000_200_000, kills: KILLS, revision: 1 };
	const copy = key => `{${key}}`;
	const view = uniqueHistoryView(
		{ origin: [ 0, 0, 560, 300 ], feed, firstRow: 0, serverNowMs: feed.serverNowMs },
		copy
	);
	const texts = view.ops.filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( view.ops.some( op => op.kind === "box" && op.title === "{UIIT_PORT_UNIQUE_HISTORY_TITLE}" ) );
	assert.ok( texts.includes( "{UIIT_STT_MOB_UNIQUE}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_HISTORY_KILLED_BY}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_HISTORY_TIME}" ) );
	assert.ok( texts.includes( "{UIIT_PORT_UNIQUE_HISTORY_FOOTER}" ) );
	assert.ok( texts.includes( "22:13 ({UIIT_PORT_UNIQUE_STATUS_MIN_AGO})" ), texts.join( "|" ) );
	const waiting = uniqueHistoryView(
		{ origin: [ 0, 0, 560, 300 ], feed: null, firstRow: 0, serverNowMs: 0 },
		copy
	);
	assert.ok(
		waiting.ops.some( op => op.kind === "text" && op.value === "{UIIT_PORT_UNIQUE_HISTORY_WAITING}" )
	);
	const empty = uniqueHistoryView(
		{
			origin: [ 0, 0, 560, 300 ],
			feed: { serverNowMs: 1, kills: [], revision: 1 },
			firstRow: 0,
			serverNowMs: 1
		},
		copy
	);
	assert.ok( empty.ops.some( op => op.kind === "text" && op.value === "{UIIT_PORT_UNIQUE_HISTORY_EMPTY}" ) );
});
