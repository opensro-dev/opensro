/*
===========================================================================

title-window.test.mjs - the owned-titles snapshot, choice and window

The worker decodes the 0x3FDB answer whole or not at all, keeps
the feed's worn id current from the wearer's own 0x3FC3 echo, and
confirms a choice this client sent before it posts the title's
label to the chat; the Title window draws the later client's own
title_main layout, lists the chosen category's titles in grant order,
and a row pick arms the Wear choice (#3502, #5856). The title system is the later client's, shipped on.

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
const { titleWindowView, TITLE_CATEGORY_ALL } = await import(
	"../../src/engine/runtime/ui/hud/title-window-view.ts"
);
const { decodeResLayout, resLayoutImages, RES_LAYOUT_V1696_IMAGE_ROOT } = await import(
	"../../src/engine/foundation/ui/res-layout.ts"
);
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

/*
================
layoutControl

One published control record; children are linked after the list is
built.
================
*/
function layoutControl( key, parent, type, rect, fields = {} ) {
	return {
		key,
		id: Number( key.split( "/" ).pop() ),
		parent,
		children: [],
		type,
		className: "",
		rect,
		frame: "",
		texture: "",
		text: "",
		textKey: "",
		color: 0xffffffff,
		flags: 0x10100,
		rootWord: 0,
		...fields
	};
}

/*
================
titleLayout

title_main's controls the window reads (v1.696 res_ui/title_main.2dt),
at their authored rects.
================
*/
function titleLayout() {
	const page = "200";
	const controls = [
		layoutControl( "750", null, 0, [ 317, 232, 467, 366 ], { frame: "interface/frame/mframe_wnd_" } ),
		layoutControl( "110", "750", 16, [ 329, 272, 72, 24 ], {
			texture: "interface/ifcommon/com_long_tab_off.ddj",
			textKey: "UIIT_STT_TITLE_TITLE"
		} ),
		layoutControl( "120", "750", 16, [ 401, 272, 72, 24 ], {
			texture: "interface/ifcommon/com_long_tab_off.ddj",
			textKey: "UIIT_STT_ACHIEVE"
		} ),
		layoutControl( "140", "750", 5, [ 283, 276, 40, 273 ], { texture: "interface/title/title_maintab_6.ddj" } ),
		...[ 136, 131, 132, 133, 134, 135 ].map( ( id, i ) =>
			layoutControl( `140/${id}`, "140", 4, [ 283, 296 + 39 * i, 40, 40 ], {
				texture: `interface/title/title_button_${[ "ok", "all", "quest", "unique", "match", "event" ][i]}.ddj`
			} )
		),
		layoutControl( "218", "750", 2, [ 331, 300, 440, 284 ], {
			frame: "interface/ifcommon/bg_tile/com_bg_tile_b.ddj"
		} ),
		layoutControl( page, "750", 1, [ 329, 294, 446, 294 ], { frame: "interface/inventory/int_window_" } ),
		...[
			[ "212", 1, [ 331, 297, 441, 31 ], { frame: "interface/inventory/int_window_" } ],
			[ "210", 5, [ 335, 304, 102, 18 ], {} ],
			[ "201", 3, [ 441, 303, 251, 20 ], { frame: "interface/ifcommon/com_blacksquare_" } ],
			[ "202", 2, [ 443, 301, 247, 19 ], { frame: "interface/ifcommon/bg_tile/com_bg_tile_e.ddj" } ],
			[ "203", 5, [ 447, 302, 240, 20 ], {} ],
			[ "204", 5, [ 331, 328, 442, 24 ], { texture: "interface/title/title_menubar.ddj" } ],
			[ "228", 7, [ 369, 329, 193, 13 ], {} ],
			[ "229", 7, [ 578, 328, 193, 13 ], {} ],
			[ "126", 5, [ 331, 333, 32, 13 ], {} ],
			[ "213", 3, [ 574, 350, 197, 234 ], { frame: "interface/ifcommon/com_blacksquare_" } ],
			[ "214", 2, [ 578, 353, 190, 230 ], { frame: "interface/ifcommon/bg_tile/com_bg_tile_d.ddj" } ],
			[ "216", 7, [ 579, 353, 174, 202 ], {} ],
			[ "217", 13, [ 559, 367, 16, 186 ], { texture: "interface/ifcommon/com_scroll_bar.ddj" } ],
			[ "219", 4, [ 575, 557, 182, 24 ], { texture: "interface/title/title_use_button.ddj" } ],
			[ "226", 4, [ 693, 300, 76, 24 ], { texture: "interface/ifcommon/com_button.ddj" } ]
		].map( ( [id, type, rect, fields] ) => layoutControl( `${page}/${id}`, page, type, rect, fields ) )
	];
	for ( let i = 0; i < 7; i++ ) {
		const id = 300 + 10 * i, key = `${page}/${id}`, top = 351 + 33 * i;
		controls.push(
			layoutControl( key, page, 4, [ 331, top, 228, 34 ], { texture: "interface/title/title_list.ddj" } ),
			layoutControl( `${key}/${id + 1}`, key, 5, [ 337, top + 7, 20, 20 ] ),
			layoutControl( `${key}/${id + 2}`, key, 7, [ 368, top + 6, 183, 26 ] ),
			layoutControl( `${key}/${id + 3}`, key, 5, [ 332, top + 4, 28, 28 ] )
		);
	}
	for ( const control of controls ) {
		if ( control.parent !== null ) {
			const parent = /** @type {any} */ (controls.find( parent => parent.key === control.parent ));
			parent.children.push( control.key );
		}
	}
	return decodeResLayout(
		{ format: "res-ui-layout", version: 2, name: "title_main", root: "750", controls, reparented: [] },
		resLayoutImages( RES_LAYOUT_V1696_IMAGE_ROOT, [ "interface/ifcommon/com_button" ] )
	);
}

/*
================
drawTitle

One frame of the window at the layout's own origin. Its ops are read
loosely: a test names the op kind it picks before reading its fields.
================
*/
/** @returns {{ ids: readonly number[], ops: any[] }} */
function drawTitle( fields ) {
	return /** @type {any} */ (titleWindowView( {
		origin: [ 317, 232 ],
		feed: null,
		selectedId: 0,
		category: TITLE_CATEGORY_ALL,
		firstRow: 0,
		layout: titleLayout(),
		copy: () => "",
		// Seven pixels a glyph in face 0, five in the narrow face.
		measure: ( value, font ) => value.length * (font ? 5 : 7),
		...fields
	} ));
}

const texts = view => view.ops.filter( op => op.kind === "text" ).map( op => op.value );
const buttons = view => view.ops.filter( op => op.kind === "button" ).map( op => op.id );

test("the window lists every category's titles in grant order in the authored slots (E31BC0)", () => {
	const view = drawTitle( { feed: { wornId: 5, rows: ROWS, revision: 1 }, selectedId: 9 } );
	assert.deepEqual( view.ids, [ 5, 9 ] );
	// Slot names sit in 302 and 312 (the slots' name boards, y 357, 390).
	/** @type {[string, number][]} */
	const slots = [ [ "<Big Spender>", 357 ], [ "<Tiger Hunter>", 390 ] ];
	for ( const [name, top] of slots ) {
		assert.ok( view.ops.some( op => op.kind === "text" && op.value === name && op.rect[1] === top ), name );
	}
	// The worn title stands in the current-title field (E2EC60), the
	// picked one's name heads the description (E2DF50).
	assert.ok( view.ops.some( op => op.kind === "text" && op.value === "<Big Spender>" && op.rect[1] === 302 ) );
	assert.ok( view.ops.some( op => op.kind === "text" && op.value === "<Tiger Hunter>" && op.rect[1] === 357 ) );
	// A category byte draws its own mini icon (E2E6E0): 1 quest, 0 all.
	const icons = view.ops.filter( op => op.kind === "image" && op.path.includes( "title_icon_mini_" ) );
	assert.deepEqual( icons.map( op => op.path.match( /mini_(\w+)/ )[1] ), [ "quest", "all" ] );
});

test("a category button lists only its own titles", () => {
	const view = drawTitle( { feed: { wornId: 0, rows: ROWS, revision: 1 }, category: 1 } );
	assert.deepEqual( view.ids, [ 5 ] );
	const none = drawTitle( { feed: { wornId: 0, rows: ROWS, revision: 1 }, category: 4 } );
	assert.deepEqual( none.ids, [] );
	assert.ok( buttons( view ).includes( "title-window-category:1" ) );
	assert.ok( view.ops.some( op => op.kind === "button" && op.id === "title-window-category:1" && op.selected ) );
});

test("Use Title needs a picked title not worn; Remove Title needs one worn (E30F20, E30ED0)", () => {
	const unpicked = drawTitle( { feed: { wornId: 0, rows: ROWS, revision: 1 } } );
	assert.ok( !buttons( unpicked ).includes( "title-window-wear" ) );
	assert.ok( !buttons( unpicked ).includes( "title-window-untitle" ) );
	assert.ok( texts( unpicked ).includes( "None" ) );
	const pickedWorn = drawTitle( { feed: { wornId: 5, rows: ROWS, revision: 1 }, selectedId: 5 } );
	assert.ok( !buttons( pickedWorn ).includes( "title-window-wear" ) );
	assert.ok( buttons( pickedWorn ).includes( "title-window-untitle" ) );
	const pickedOther = drawTitle( { feed: { wornId: 5, rows: ROWS, revision: 1 }, selectedId: 9 } );
	assert.ok( buttons( pickedOther ).includes( "title-window-wear" ) );
});

test("an owned id without a label lists by id; no layout draws nothing", () => {
	const view = drawTitle( {
		feed: { wornId: 0, rows: [ { id: 42, category: 0, grantedAtMs: 0, format: "" } ], revision: 1 }
	} );
	assert.ok( texts( view ).includes( "Title 42" ) );
	assert.deepEqual( drawTitle( { layout: null } ).ops, [] );
});

test("a caption too wide for its box takes the narrow face, then an ellipsis", () => {
	const view = drawTitle( { feed: { wornId: 5, rows: ROWS, revision: 1 } } );
	const text = value => view.ops.find( op => op.kind === "text" && op.value === value );
	// "Title" (35 px) fits its 72 px tab in face 0.
	assert.equal( text( "Title" ).fontIndex, undefined );
	// "Remove Title" (84 px) overflows the 76 px button; narrow is 60 px.
	assert.equal( text( "Remove Title" ).fontIndex, 1 );
	assert.equal( text( "Remove Title" ).overflow, undefined );
	// No caption runs past its own box in the face it is drawn in.
	for ( const op of view.ops.filter( op => op.kind === "text" && !op.overflow ) ) {
		assert.ok( op.value.length * (op.fontIndex ? 5 : 7) <= op.rect[2] - 6, op.value );
	}
});

test("a category click lists from the top", () => {
	const hud = createTitleWindowHud();
	assert.equal( hud.state().category, TITLE_CATEGORY_ALL );
	assert.equal( hud.click( "title-window-category:2" ), true );
	assert.equal( hud.state().category, 2 );
	assert.equal( hud.state().firstRow, 0 );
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
