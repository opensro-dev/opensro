/*
===========================================================================

quest-list.test.mjs - the quest list row model and tracker (#4245)

The later client's quest window rendered in this one: a quest-row-then-
objectives row model, the content view face, the track set (<=3, fold)
and the tracker window placed at the screen's right edge from y 267.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";

const load = relative => import( sourceFileUrl( path.join( root, relative ) ).href );
const model = await load( "src/engine/foundation/ui/quest-list.ts" );
const { decodeResLayout } = await load( "src/engine/foundation/ui/res-layout.ts" );
const { createResLayoutWindow } = await load( "src/engine/runtime/ui/res-layout/res-layout.ts" );

const entries = {
	"UIIT_STT_LEVEL_LV": "Lv",
	"UIIT_STT_QUEST_ING": "In progress",
	"UIIT_STT_QUEST_END": "Complete",
	"UIIT_STT_PARTY": "Party",
	"UIIT_STT_GUILDVIEW": "Guild",
	"QGUARDS": "Kill %d guards"
};
const copy = key => entries[key] ?? key;

const quest = ( refId, u08 = 0x31, u09 = 0, completeKind = 1 ) => ({
	refId,
	u08,
	u09,
	targetIds: [ 9000 + refId ],
	contents: [
		{
			description: "QGUARDS",
			objectiveValues: [ 2 ],
			objectiveSentinel: false,
			kind: completeKind
		}
	]
});

const records = {
	1: { level: 20, title: "Alpha" },
	2: { level: 45, title: "Beta" },
	3: { level: 10, title: "Gamma" }
};

test("rows: a quest row then its objective rows", () => {
	const rows = model.questListRows( [ quest( 1 ), quest( 2 ) ], entries );
	assert.equal( rows.length, 4 );
	assert.equal( rows[0].content, -1 );
	assert.equal( rows[0].quest.refId, 1 );
	assert.equal( rows[1].content, 0 );
	assert.match( rows[1].objective.description, /Kill 2 guards/ );
	assert.equal( rows[1].objective.statusKey, "UIIT_STT_QUEST_ING" );
	assert.equal( rows[2].content, -1 );
});

test("counts: low nibble is done, high nibble is total (capped at 15)", () => {
	assert.deepEqual( model.questProgressCounts( quest( 1, 0x31 ) ), [ 1, 3 ] );
	assert.deepEqual( model.questProgressCounts( quest( 1, 0xf5 ) ), [ 5, 15 ] );
});

test("title: level, name and counts", () => {
	const title = model.questListTitle( records[1], quest( 1 ), copy );
	assert.equal( title, "Lv. 20 Alpha (1/3)" );
});

test("content face: blue for a quest far below the player, plain in reach, red above", () => {
	// Player level less quest level: >= 10 blue, >= 0 plain, < 0 red.
	assert.equal( model.questContentFace( 20, 30 ), "blue" );
	assert.equal( model.questContentFace( 21, 30 ), "normal" );
	assert.equal( model.questContentFace( 30, 30 ), "normal" );
	assert.equal( model.questContentFace( 31, 30 ), "red" );
});

test("content face: the textures are the client's own button names", () => {
	// qst_contentviewblue_button / qst_contentviewred_button (no "_" before
	// the colour); the plain face keeps the layout's texture.
	assert.equal( model.questContentFaceTexture( "blue" ), "interface/quest/qst_contentviewblue_button" );
	assert.equal( model.questContentFaceTexture( "red" ), "interface/quest/qst_contentviewred_button" );
	assert.equal( model.questContentFaceTexture( "normal" ), "" );
});

test("track: adding stops at three, toggling removes, a full set says full", () => {
	let tracked = [];
	tracked = model.questToggleTracked( tracked, 1 ).tracked;
	tracked = model.questToggleTracked( tracked, 2 ).tracked;
	tracked = model.questToggleTracked( tracked, 3 ).tracked;
	assert.deepEqual( tracked, [ 1, 2, 3 ] );
	const full = model.questToggleTracked( tracked, 4 );
	assert.equal( full.status, "full" );
	assert.deepEqual( full.tracked, [ 1, 2, 3 ] );
	const removed = model.questToggleTracked( tracked, 2 );
	assert.equal( removed.status, "removed" );
	assert.deepEqual( removed.tracked, [ 1, 3 ] );
});

test("tracker entries: title, party/guild prefix, objective lines, fold", () => {
	const quests = [ quest( 1, 0x31, 1 ), quest( 2, 0xf5, 2, 0 ) ];
	const out = model.questTrackerEntries( quests, [ 1, 2 ], new Set( [ 2 ] ), records, entries, copy );
	assert.equal( out.length, 2 );
	assert.equal( out[0].refId, 1 );
	assert.equal( out[0].title, "[Party] Alpha" );
	assert.equal( out[0].lines.length, 1 );
	assert.match( out[0].lines[0].text, /Kill 2 guards/ );
	assert.equal( out[1].title, "[Guild] Beta" );
	assert.deepEqual( out[1].lines, [] );
});

test("placement: right edge from y 267, under the minimap; a window it would overlap pushes it down, never left", () => {
	const [x, y] = model.questTrackerPlacement( {
		screenWidth: 1280,
		screenHeight: 800,
		width: 324,
		height: 60,
		windows: []
	} );
	assert.equal( x, 956 );
	assert.equal( y, 267 );
	const wide = model.questTrackerPlacement(
		{ screenWidth: 1280, screenHeight: 800, width: 324, height: 60, windows: [ [ 950, 250, 330, 120 ] ] }
	);
	assert.deepEqual( wide, [ 956, 374 ], "a window at the right edge moves it below, 4 px under, on the same side" );
	const narrow = model.questTrackerPlacement(
		{ screenWidth: 1280, screenHeight: 800, width: 324, height: 60, windows: [ [ 1000, 240, 200, 40 ] ] }
	);
	assert.equal( narrow[1], 284, "never touching the window above (owner 2026-12-12)" );
	const clamped = model.questTrackerPlacement( {
		screenWidth: 250,
		screenHeight: 200,
		width: 324,
		height: 60,
		windows: []
	} );
	assert.equal( clamped[0], 0 );
});

test("layout decode: keyed path records refused when structurally damaged", () => {
	const good = {
		format: "res-ui-layout",
		version: 1,
		name: "questlist",
		// The producer's contract: scripts/vsro/res_ui_layout.py writes the root key.
		root: "76",
		controls: [
			{
				key: "76",
				id: 76,
				parent: null,
				children: [ "5" ],
				type: 0,
				className: "CNIFQuest",
				rect: [ 198, 193, 624, 369 ],
				frame: "interface/frame/mframe_wnd_",
				texture: "",
				text: "x",
				color: 4294967295,
				flags: 0,
				rootWord: 0
			},
			{
				key: "5",
				id: 5,
				parent: "76",
				children: [],
				type: 8,
				className: "CNIFQuestSlot",
				rect: [ 214, 236, 576, 32 ],
				frame: "",
				texture: "interface/quest/qst_sub_window.ddj",
				text: "",
				color: 4294967295,
				flags: 0,
				rootWord: 0
			}
		],
		order: [ "76", "5" ]
	};
	const layout = decodeResLayout( good );
	assert.equal( layout.root.rect[2], 624 );
	assert.throws( () => decodeResLayout( { ...good, version: 3 } ) );
	assert.throws( () => decodeResLayout( "nope" ) );
	assert.throws( () => decodeResLayout( { ...good, root: "5" } ), /root/ );
});

test("window draw: the frame rings and the background tile name their authored art (#4417)", () => {
	const authored = ( key, id, parent, type, rect, frame, texture ) => ({
		key,
		id,
		parent,
		children: /** @type {string[]} */ ([]),
		type,
		className: "",
		rect,
		frame,
		texture,
		text: "",
		color: 4294967295,
		flags: 0,
		rootWord: 0
	});
	const root = authored( "76", 76, null, 0, [ 198, 193, 624, 369 ], "interface/frame/mframe_wnd_", "" );
	root.children = [ "2", "3", "5" ];
	root.text = "x";
	const layout = decodeResLayout( {
		format: "res-ui-layout",
		version: 1,
		name: "questlist",
		root: "76",
		controls: [
			root,
			authored( "2", 2, "76", 1, [ 209, 231, 603, 322 ], "interface/equipment/equip_window_", "" ),
			authored(
				"3",
				3,
				"76",
				2,
				[ 236, 261, 547, 284 ],
				"interface/ifcommon/bg_tile/com_bg_tile_a.ddj",
				""
			),
			authored( "5", 5, "76", 8, [ 214, 236, 576, 32 ], "", "interface/quest/qst_sub_window.ddj" )
		],
		order: [ "76", "2", "3", "5" ]
	} );
	/** @type {import("../../src/engine/runtime/ui/frame/frame-contract.ts").UiFrame} */
	const frame = {
		quads: [],
		controls: [],
		blocks: [],
		paths: [],
		w: 1280,
		h: 720,
		full: [ 0, 0, 1280, 720 ],
		hud: null,
		text: { quads: () => [], run: () => ({ width: 0 }) },
		copy: key => key,
		resources: { has: () => true, size: () => [ 24, 24 ] },
		windowPlacement: { frame: ( id, initial ) => initial },
		compact: null,
		chrome: {
			frame: "",
			parts: [],
			button: "",
			buttonFocus: "",
			buttonPress: "",
			buttonDisable: "",
			close: "",
			closePress: "",
			closeFocus: ""
		},
		compactPolicy: { windowDrag: () => false, closeControl: control => control },
		white: [ 1, 1, 1, 1 ],
		commonWindowPaths: [],
		admittedWindows: new Map(),
		windowMissing: [],
		contentImages: new Set(),
		phase: "world",
		fontPath: null,
		pressed: null,
		hover: null,
		focus: null
	};
	createResLayoutWindow( layout ).draw( frame, 198, 193 );
	const textures = frame.quads.map( quad => quad.texture );
	// The rings draw the very part paths the draw names for loading
	// (BR-261125-0955-5148: the window opened with only its rows showing).
	for (
		const part of [
			"left_up",
			"right_up",
			"right_down",
			"left_down",
			"left_side",
			"mid_up",
			"right_side",
			"mid_down"
		]
	) {
		const partPath = `/assets/images/Media_extracted/interface/frame/mframe_wnd_${part}.texture`;
		assert.ok( textures.includes( partPath ), `the frame ring draws ${partPath}` );
		assert.ok( frame.paths.includes( partPath ), `the frame ring loads ${partPath}` );
	}
	assert.ok( textures.some( texture => texture.includes( "equip_window_" ) ), "the inner plate ring draws" );
	assert.ok(
		textures.includes( "/assets/images/Media_extracted/interface/ifcommon/bg_tile/com_bg_tile_a.texture" ),
		"the background tile draws its authored art"
	);
	assert.ok(
		textures.includes( "/assets/images/Media_extracted/interface/quest/qst_sub_window.texture" ),
		"the slot rows still draw"
	);
	assert.ok( textures.every( texture => !/\.png.+/.test( texture ) ), "no quad names a path past its .png" );
});

test("auto-track: a newly taken quest is tracked while there is room; an untracked one stays untracked", () => {
	let state = model.questAutoTracked( { tracked: [], seen: [] }, [ 1, 2 ] );
	assert.deepEqual( state.tracked, [ 1, 2 ] );
	state = { ...state, tracked: model.questToggleTracked( state.tracked, 1 ).tracked };
	state = model.questAutoTracked( state, [ 1, 2 ] );
	assert.deepEqual( state.tracked, [ 2 ], "the player's untrack holds" );
	state = model.questAutoTracked( state, [ 1, 2, 3, 4, 5 ] );
	assert.deepEqual( state.tracked, [ 2, 3, 4 ], "new quests fill the tracker up to three" );
	state = model.questAutoTracked( state, [ 2, 3, 4, 5 ] );
	state = model.questAutoTracked( state, [ 2, 4, 5 ] );
	assert.deepEqual( state.tracked, [ 2, 4 ], "a finished quest leaves the tracker" );
	state = model.questAutoTracked( state, [ 2, 4, 5, 1 ] );
	assert.deepEqual( state.tracked, [ 2, 4, 1 ], "a quest taken again (tomorrow's daily) is tracked again" );
});

test("hunt target: a quest with hunted monsters points at the first while an objective is open (#6167)", () => {
	const open = quest( 30001 );
	// Content kind 2 is a met objective (questObjectivePresentation).
	const met = quest( 30001, 0x31, 0, 2 );
	assert.equal( model.questHuntTarget( open, [ "MOB_CH_MANGNYANG" ] ), "MOB_CH_MANGNYANG" );
	assert.equal( model.questHuntTarget( open, undefined ), undefined, "a native quest keeps its NPC" );
	assert.equal( model.questHuntTarget( met, [ "MOB_CH_MANGNYANG" ] ), undefined, "a met hunt sends to the NPC" );
});

/*
================
tracker slots grow over their objective lines

The original client's tracker draws one background band behind a
tracked quest's title and its objective lines (the owner's capture,
2026-12-10), and the next quest starts under the last line. The layout
authors each CNIFMiniQuestSlot 30 tall at a fixed y (out of y order:
267, 327, 297), so the draw grows and restacks them.
================
*/
test("tracker slots: the background band covers each quest's lines and the next quest starts under them", async () => {
	const { placeTrackerSlots } = await load( "src/engine/runtime/ui/hud/quest-list.ts" );
	const control = ( key, id, parent, type, className, rect, texture ) => ({
		key,
		id,
		parent,
		children: /** @type {string[]} */ ([]),
		type,
		className,
		rect,
		frame: "",
		texture,
		text: "",
		color: 4294967295,
		flags: 0,
		rootWord: 0
	});
	const slot = ( key, y ) => [
		control(
			key,
			Number( key ),
			"173",
			8,
			"CNIFMiniQuestSlot",
			[ 702, y, 324, 30 ],
			"interface/quest/qst_list_background.ddj"
		),
		control( key + "/56", 56, key, 4, "", [ 750, y + 8, 12, 12 ], "interface/quest/qst_list_close_button.ddj" ),
		control( key + "/57", 57, key, 0, "", [ 768, y + 7, 251, 16 ], "" )
	];
	const root = control( "173", 173, null, 18, "CNIFMiniQuestWnd", [ 702, 267, 324, 93 ], "" );
	const controls = [ root, ...slot( "115", 267 ), ...slot( "121", 327 ), ...slot( "17", 297 ) ];
	for ( const child of controls ) {
		const parent = controls.find( c => c.key === child.parent );
		if ( parent ) parent.children.push( child.key );
	}
	const layout = decodeResLayout( {
		format: "res-ui-layout",
		version: 1,
		name: "questminilist",
		root: "173",
		controls,
		order: controls.map( c => c.key )
	} );
	const window = createResLayoutWindow( layout );
	const line = { text: "o", color: [ 1, 1, 1, 1 ] };
	const tracked = [ { refId: 1, title: "A", folded: false, lines: [ line, line ] }, {
		refId: 2,
		title: "B",
		folded: true,
		lines: []
	} ];
	placeTrackerSlots( window, tracked );
	window.hide( "17" );
	const frame = /** @type {any} */ ({
		paths: [],
		quads: [],
		controls: [],
		full: [ 0, 0, 1280, 720 ],
		white: [ 1, 1, 1, 1 ],
		resources: { has: () => true, size: () => [ 4, 4 ] },
		text: { quads: () => [] }
	});
	window.draw( frame, 956, 267 );
	const band = frame.quads.filter( quad => quad.texture.includes( "qst_list_background" ) ).map( quad => quad.rect );
	assert.deepEqual(
		band,
		[ [ 956, 267, 324, 62 ], [ 956, 329, 324, 30 ] ],
		"title 30 + two 16 px lines, then the next"
	);
	const fold = frame.quads.filter( quad => quad.texture.includes( "qst_list_close_button" ) ).map( quad =>
		quad.rect[1]
	);
	assert.deepEqual( fold, [ 275, 337 ], "a slot's own controls move with it" );
});
