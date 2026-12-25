/*
===========================================================================

dynamic-ranking.test.mjs - the Dynamic Ranking answer and window

The worker decodes the 0x3FDC answer whole or not at all and drops
answers for a board the window no longer shows, its Experimental row
reads on by default (features-menu.test.mjs covers its entry), and
the window draws the board's top
fifty with a waiting line while no answer has come (#4960).
Everything here is port-only, not native.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const {
	createDynamicRanking,
	dynamicRankingBoardByte,
	OP_DYNAMIC_RANKING_SNAPSHOT
} = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/dynamic-ranking/dynamic-ranking.ts"
);
const { createDynamicRankingHud, DYNAMIC_RANKING_ASK_MS } = await import(
	"../../src/engine/runtime/ui/hud/dynamic-ranking-hud.ts"
);
const { dynamicRankingView: dynamicRankingViewRaw } = await import(
	"../../src/engine/runtime/ui/hud/dynamic-ranking-view.ts"
);
const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();

// The text lookup the window receives: the port's table, then the shipped
// rows it reuses.
const SHIPPED = new Map( [
	[ "UIIT_CTL_TC_HONOR_RANK", "Rank" ],
	[ "UIIT_STT_TITLE", "Name" ],
	[ "UIIT_STT_LEVEL", "Level" ]
] );
function copy( key ) {
	return portCopy( key ) || SHIPPED.get( key ) || "";
}
const dynamicRankingView = input => dynamicRankingViewRaw( input, copy );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

/*
================
rowBytes

One row in the server's wire layout (wire dynamicranking.go): u8
name length + name, u16 level, u32 uniqueKills.
================
*/
function rowBytes( row ) {
	const name = Buffer.from( row.name, "utf8" );
	const out = Buffer.alloc( 1 + name.length + 2 + 4 );
	let at = 0;
	out.writeUInt8( name.length, at );
	at += 1;
	name.copy( out, at );
	at += name.length;
	out.writeUInt16LE( row.level, at );
	at += 2;
	out.writeUInt32LE( row.uniqueKills, at );
	return out;
}

/*
================
snapshotBytes

One 0x3FDC body: u64 serverNowMs, u8 board, u16 count, then the rows.
================
*/
function snapshotBytes( serverNowMs, board, rows ) {
	const head = Buffer.alloc( 11 );
	head.writeBigUInt64LE( BigInt( serverNowMs ), 0 );
	head.writeUInt8( board, 8 );
	head.writeUInt16LE( rows.length, 9 );
	return Buffer.concat( [ head, ...rows.map( rowBytes ) ] );
}

const LEVEL_ROWS = [
	{ name: "Bo", level: 110, uniqueKills: 3 },
	{ name: "Ann", level: 109, uniqueKills: 9 }
];

test("the worker decodes an answer whole or not at all, and keeps only the asked board's", () => {
	const ranking = createDynamicRanking();
	assert.equal( ranking.current(), null );
	assert.equal( ranking.receive( { opcode: 0x3fc4, payload: new Uint8Array( 0 ) } ), false );
	assert.equal( dynamicRankingBoardByte( "level" ), 0 );
	assert.equal( dynamicRankingBoardByte( "uniques" ), 1 );

	// The window asked for level (the default) and the uniques answer
	// lands first: it is the earlier ask's and drops.
	const uniques = new Uint8Array( snapshotBytes( 1_700_000_200_000, 1, LEVEL_ROWS ) );
	assert.equal( ranking.receive( { opcode: OP_DYNAMIC_RANKING_SNAPSHOT, payload: uniques } ), true );
	assert.equal( ranking.current(), null );

	const payload = new Uint8Array( snapshotBytes( 1_700_000_200_000, 0, LEVEL_ROWS ) );
	assert.equal( ranking.receive( { opcode: OP_DYNAMIC_RANKING_SNAPSHOT, payload } ), true );
	const feed = ranking.current();
	assert.equal( feed?.serverNowMs, 1_700_000_200_000 );
	assert.equal( feed?.board, "level" );
	assert.deepEqual( feed?.rows, LEVEL_ROWS );
	assert.throws(
		() =>
			ranking.receive( {
				opcode: OP_DYNAMIC_RANKING_SNAPSHOT,
				payload: payload.subarray( 0, payload.length - 1 )
			} ),
		/Truncated|tail/
	);
	assert.deepEqual( ranking.current()?.rows, LEVEL_ROWS, "a refused frame changed nothing" );

	// Picking the uniques board adopts its next answer.
	ranking.noteAsked( "uniques" );
	assert.equal( ranking.receive( { opcode: OP_DYNAMIC_RANKING_SNAPSHOT, payload: uniques } ), true );
	assert.equal( ranking.current()?.board, "uniques" );
	ranking.clear();
	assert.equal( ranking.current(), null );
});

test("the row reads on by default and only off when turned off", () => {
	assert.equal( experimentalOptions( {} ).dynamicRanking, true );
	assert.equal( experimentalOptions( { dynamicRanking: false } ).dynamicRanking, false );
});

test("the window asks for text keys and never spells its captions", () => {
	const view = dynamicRankingViewRaw(
		{ origin: [ 0, 0, 560, 300 ], board: "level", feed: null, firstRow: 0 },
		key => key
	);
	const values = view.ops.filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( values.includes( "UIIT_PORT_DYNAMIC_RANKING_WAITING" ) );
	const box = view.ops.find( op => op.kind === "box" );
	assert.equal( box?.title, "UIIT_PORT_DYNAMIC_RANKING_TITLE" );
});

test("the window draws a populated board and waits with none", () => {
	/** @type {import("../../src/engine/contracts/dynamic-ranking.ts").DynamicRankingFeed} */
	const feed = { serverNowMs: 1_700_000_200_000, board: "level", rows: LEVEL_ROWS, revision: 1 };
	const view = dynamicRankingView( { origin: [ 0, 0, 560, 300 ], board: "level", feed, firstRow: 0 } );
	const texts = view.ops.filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( texts.includes( "Bo" ) && texts.includes( "110" ) && texts.includes( "3" ) );
	assert.ok( texts.includes( "Ann" ) );
	assert.ok( view.ops.some( op => op.kind === "button" && op.id === "dynamic-ranking-board-level" && op.selected ) );
	assert.ok(
		view.ops.some( op => op.kind === "button" && op.id === "dynamic-ranking-board-uniques" && !op.selected )
	);

	const waiting = dynamicRankingView( { origin: [ 0, 0, 560, 300 ], board: "level", feed: null, firstRow: 0 } );
	assert.ok(
		waiting.ops.some( op => op.kind === "text" && op.value.startsWith( "Waiting for the shard's answer" ) )
	);
	// A feed for the other board is not this board's answer.
	const other = dynamicRankingView( {
		origin: [ 0, 0, 560, 300 ],
		board: "uniques",
		feed,
		firstRow: 0
	} );
	assert.ok(
		other.ops.some( op => op.kind === "text" && op.value.startsWith( "Waiting for the shard's answer" ) )
	);
	const empty = dynamicRankingView( {
		origin: [ 0, 0, 560, 300 ],
		board: "level",
		feed: /** @type {import("../../src/engine/contracts/dynamic-ranking.ts").DynamicRankingFeed} */ (
			{ serverNowMs: 1, board: "level", rows: [], revision: 1 }
		),
		firstRow: 0
	} );
	assert.ok( empty.ops.some( op => op.kind === "text" && op.value === "No ranked players yet." ) );
});

test("the hud switches boards, scrolls by whole rows, and keeps the ask cadence", () => {
	const hud = createDynamicRankingHud();
	assert.equal( hud.state().board, "level" );
	hud.noteDrawn( { rect: [ 0, 0, 100, 100 ], total: 30, page: 12 } );
	assert.equal( hud.click( "dynamic-ranking-scroll-down" ), true );
	assert.equal( hud.state().firstRow, 1 );
	assert.equal( hud.click( "dynamic-ranking-board-uniques" ), true );
	assert.equal( hud.state().board, "uniques" );
	assert.equal( hud.state().firstRow, 0 );
	assert.equal( hud.pointer( { kind: "scroll", x: 50, y: 50, delta: 1 } ), true );
	assert.equal( hud.state().firstRow, 1 );
	assert.equal( hud.pointer( { kind: "scroll", x: 500, y: 50, delta: 1 } ), false );
	assert.equal( hud.click( "unrelated" ), false );

	assert.equal( hud.askDue( 0 ), true, "never asked is due at once" );
	hud.noteAsked( 1_000 );
	assert.equal( hud.askDue( 1_000 + DYNAMIC_RANKING_ASK_MS - 1 ), false );
	assert.equal( hud.askDue( 1_000 + DYNAMIC_RANKING_ASK_MS ), true );
	hud.reset();
	assert.equal( hud.state().board, "level" );
	assert.equal( hud.state().firstRow, 0 );
});

test("the scrollbar thumb drag moves the list over its travel", () => {
	const hud = createDynamicRankingHud();
	hud.noteDrawn( { rect: [ 0, 0, 100, 100 ], total: 30, page: 12 }, 100 );
	assert.equal( hud.pointer( { kind: "drag", id: "dynamic-ranking-scroll-thumb", dy: 50 } ), true );
	assert.equal( hud.state().firstRow, 9 );
	assert.equal( hud.pointer( { kind: "drag", id: "dynamic-ranking-scroll-thumb", dy: -100 } ), true );
	assert.equal( hud.state().firstRow, 0 );
});
