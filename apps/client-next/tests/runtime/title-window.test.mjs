/*
===========================================================================

title-window.test.mjs - the owned-titles snapshot, choice and window

The worker decodes the 0x3FDB answer whole or not at all, keeps
the feed's worn id current from the wearer's own 0x3FC3 echo, and
confirms a choice this client sent before it posts the title's
label to the chat; the Title window lists the owned set in grant
order with the worn mark, and a row pick arms the Wear choice
(#3502). The title system is the later client's, shipped on.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createTitleWindow, OP_TITLE_WINDOW_SNAPSHOT, OP_TITLE_PEER_FRAME } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/title-window/title-window.ts"
);
const { createTitleWindowHud } = await import(
	"../../src/engine/runtime/ui/hud/title-window-hud.ts"
);
const { titleWindowView } = await import( "../../src/engine/runtime/ui/hud/title-window-view.ts" );
const { titleGrantedText, titleLabel } = await import(
	"../../src/engine/foundation/gameplay/title-format.ts"
);
const { uiPanels } = await import( "../../src/engine/foundation/ui/panels.ts" );

const LOCAL_GID = 77;

/*
================
rowBytes

One row in the server's wire layout (action titles.go): u32 id,
u8 category, i64 grantedAtMs, u16 format length + format bytes.
================
*/
function rowBytes( row ) {
	const format = Buffer.from( row.format, "utf8" );
	const out = Buffer.alloc( 4 + 1 + 8 + 2 + format.length );
	let at = 0;
	out.writeUInt32LE( row.id, at );
	at += 4;
	out.writeUInt8( row.category, at );
	at += 1;
	out.writeBigInt64LE( BigInt( row.grantedAtMs ), at );
	at += 8;
	out.writeUInt16LE( format.length, at );
	at += 2;
	format.copy( out, at );
	return out;
}

/*
================
snapshotBytes

One 0x3FDB body: u32 wornId, u16 count, then the rows.
================
*/
function snapshotBytes( wornId, rows ) {
	return Buffer.concat( [
		(() => {
			const head = Buffer.alloc( 6 );
			head.writeUInt32LE( wornId, 0 );
			head.writeUInt16LE( rows.length, 4 );
			return head;
		})(),
		...rows.map( rowBytes )
	] );
}

/*
================
peerBytes

One 0x3FC3 body: u32 gid, u32 title id, u16 length + the
format's UTF-8 bytes.
================
*/
function peerBytes( gid, id, format ) {
	const bytes = Buffer.from( format, "utf8" );
	const out = Buffer.alloc( 10 + bytes.length );
	out.writeUInt32LE( gid, 0 );
	out.writeUInt32LE( id, 4 );
	out.writeUInt16LE( bytes.length, 8 );
	bytes.copy( out, 10 );
	return out;
}

function frame( opcode, payload ) {
	return { opcode, payload: new Uint8Array( payload ) };
}

const ROWS = [
	{ id: 5, category: 1, grantedAtMs: 1_700_000_000_000, format: "<Big Spender> %s" },
	{ id: 9, category: 0, grantedAtMs: 1_700_100_000_000, format: "<Tiger Hunter> %s" }
];

test("the snapshot decodes whole: worn id, grant order, formats", () => {
	const titles = createTitleWindow( () => LOCAL_GID );
	assert.equal( titles.current(), null );
	assert.equal( titles.receive( frame( OP_TITLE_WINDOW_SNAPSHOT, snapshotBytes( 5, ROWS ) ) ), true );
	const feed = titles.current();
	assert.ok( feed );
	assert.equal( feed.wornId, 5 );
	assert.deepEqual( feed.rows.map( row => row.id ), [ 5, 9 ] );
	assert.equal( feed.rows[0].format, "<Big Spender> %s" );
	assert.equal( feed.rows[1].grantedAtMs, 1_700_100_000_000 );
});

test("a malformed snapshot is a protocol error, never a partial list", () => {
	const titles = createTitleWindow( () => LOCAL_GID );
	const body = snapshotBytes( 5, ROWS );
	assert.throws( () => titles.receive( frame( OP_TITLE_WINDOW_SNAPSHOT, body.subarray( 0, body.length - 3 ) ) ) );
	assert.throws( () =>
		titles.receive( frame( OP_TITLE_WINDOW_SNAPSHOT, Buffer.concat( [ body, Buffer.from( [ 0 ] ) ] ) ) )
	);
	assert.equal( titles.current(), null );
});

test("the self echo settles the worn id; other players' frames do not", () => {
	const titles = createTitleWindow( () => LOCAL_GID );
	titles.receive( frame( OP_TITLE_WINDOW_SNAPSHOT, snapshotBytes( 5, ROWS ) ) );
	const seated = titles.current();
	assert.ok( seated );
	const before = seated.revision;
	assert.equal( titles.receive( frame( OP_TITLE_PEER_FRAME, peerBytes( 999, 9, "<Tiger Hunter> %s" ) ) ), false );
	assert.equal( titles.current()?.wornId, 5 );
	assert.equal(
		titles.receive( frame( OP_TITLE_PEER_FRAME, peerBytes( LOCAL_GID, 9, "<Tiger Hunter> %s" ) ) ),
		false
	);
	assert.equal( titles.current()?.wornId, 9 );
	assert.ok( (titles.current()?.revision ?? 0) > before );
});

test("a confirmed choice posts its label once; an untitle posts nothing", () => {
	const titles = createTitleWindow( () => LOCAL_GID );
	titles.receive( frame( OP_TITLE_WINDOW_SNAPSHOT, snapshotBytes( 0, ROWS ) ) );
	titles.noteChoose( 5 );
	titles.receive( frame( OP_TITLE_PEER_FRAME, peerBytes( LOCAL_GID, 5, "<Big Spender> %s" ) ) );
	assert.equal( titles.takeNotice(), "<Big Spender>" );
	assert.equal( titles.takeNotice(), null );
	titles.noteChoose( 0 );
	titles.receive( frame( OP_TITLE_PEER_FRAME, peerBytes( LOCAL_GID, 0, "" ) ) );
	assert.equal( titles.takeNotice(), null );
});

test("an echo that is not the choice asked for confirms nothing", () => {
	const titles = createTitleWindow( () => LOCAL_GID );
	titles.receive( frame( OP_TITLE_WINDOW_SNAPSHOT, snapshotBytes( 0, ROWS ) ) );
	titles.noteChoose( 5 );
	titles.receive( frame( OP_TITLE_PEER_FRAME, peerBytes( LOCAL_GID, 9, "<Tiger Hunter> %s" ) ) );
	assert.equal( titles.takeNotice(), null );
	// The spent watch does not confirm a later matching echo either.
	titles.receive( frame( OP_TITLE_PEER_FRAME, peerBytes( LOCAL_GID, 5, "<Big Spender> %s" ) ) );
	assert.equal( titles.takeNotice(), null );
});

test("titleLabel spends the format's %s; a bad row labels nothing", () => {
	assert.equal( titleLabel( "<Big Spender> %s" ), "<Big Spender>" );
	assert.equal( titleLabel( "<Tiger Hunter>  %s " ), "<Tiger Hunter>" );
	assert.equal( titleLabel( "plain text" ), "" );
	assert.equal( titleLabel( "" ), "" );
});

test("titleGrantedText reads the grant on this machine's clock", () => {
	const at = new Date( 2026, 0, 5, 9, 7 ).getTime();
	assert.equal( titleGrantedText( at ), "2026-01-05 09:07" );
});

test("the window waits, then lists grant order with the worn mark", () => {
	const waiting = titleWindowView( { origin: [ 0, 0, 0, 0 ], feed: null, selectedId: 0, firstRow: 0 } );
	assert.ok( waiting.ops.some( op => op.kind === "box" && op.title === "Title" ) );
	assert.ok( waiting.ops.some( op => op.kind === "text" && op.value.includes( "Waiting" ) ) );
	const view = titleWindowView( {
		origin: [ 0, 0, 0, 0 ],
		feed: { wornId: 5, rows: ROWS, revision: 1 },
		selectedId: 9,
		firstRow: 0
	} );
	const texts = view.ops.filter( op => op.kind === "text" ).map( op => op.value );
	assert.ok( texts.includes( "Worn" ) );
	assert.ok( texts.includes( "<Big Spender>" ) );
	assert.ok( texts.includes( "<Tiger Hunter>" ) );
	assert.deepEqual( view.ids, [ 5, 9 ] );
	assert.ok( view.ops.some( op => op.kind === "row" && op.selected ) );
	assert.ok( view.ops.some( op => op.kind === "button" && op.id === "title-window-wear" ) );
	assert.ok( view.ops.some( op => op.kind === "button" && op.id === "title-window-untitle" ) );
});

test("an owned id without a label lists by id; an empty set says so", () => {
	const view = titleWindowView( {
		origin: [ 0, 0, 0, 0 ],
		feed: { wornId: 0, rows: [ { id: 42, category: 0, grantedAtMs: 0, format: "" } ], revision: 1 },
		selectedId: 0,
		firstRow: 0
	} );
	assert.ok( view.ops.some( op => op.kind === "text" && op.value === "Title 42" ) );
	const empty = titleWindowView( {
		origin: [ 0, 0, 0, 0 ],
		feed: { wornId: 0, rows: [], revision: 1 },
		selectedId: 0,
		firstRow: 0
	} );
	assert.ok( empty.ops.some( op => op.kind === "text" && op.value === "No titles yet." ) );
});

test("a row pick arms Wear; Untitle arms 0; a bare Wear arms nothing", () => {
	const hud = createTitleWindowHud();
	hud.noteDrawn( { rect: [ 0, 0, 100, 100 ], total: 2, page: 10 }, [ 5, 9 ] );
	assert.equal( hud.click( "title-window-wear" ), true );
	assert.equal( hud.takeChoice(), null );
	assert.equal( hud.click( "title-window-row:1" ), true );
	assert.equal( hud.state().selectedId, 9 );
	assert.equal( hud.click( "title-window-wear" ), true );
	assert.equal( hud.takeChoice(), 9 );
	assert.equal( hud.click( "title-window-untitle" ), true );
	assert.equal( hud.takeChoice(), 0 );
	assert.equal( hud.click( "unrelated" ), false );
});

test("the Title panel is registered", () => {
	assert.ok( uiPanels().includes( "Title" ) );
});
