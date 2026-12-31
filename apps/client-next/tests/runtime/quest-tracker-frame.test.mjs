/*
===========================================================================

quest-tracker-frame.test.mjs - the quest tracker's header: fold it, move it

Owner, 2026-12-12: "quest tracker should be collapsible, and dragabble".
With the Experimental row questTrackerFrame on, the production HUD
(ui-fixture), with the macro icon in the right column's icon row as in
the owner's picture, draws a header over the tracked quests. Its button folds
the tracker to the header, and the extended bar under it follows it up;
a drag on it moves the tracker, which then leaves the right column, so
the bar takes its spot under the icon row. A bar the player drags onto
the tracker stays where it is dropped, and the tracker keeps its spot
(owner, 2026-12-12: free drag; the tracker had stepped below such a bar
into the message lines). Off, the tracker is the native one: no header.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { publishedAssetExistsSync, readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";

const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { defaultMacroSettings } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { rememberMallNoticeClosed } = await import( "../../src/engine/foundation/ui/mall-notice-memory.ts" );
const { COLUMN_GAP } = await import( "../../src/engine/runtime/ui/hud/right-column-layout.ts" );
const {
	createQuestTrackerFrame,
	QUEST_TRACKER_DRAG_ID,
	QUEST_TRACKER_HEADER_HEIGHT,
	QUEST_TRACKER_SHOWN_ID,
	QUEST_TRACKER_TOGGLE_ID
} = await import(
	"../../src/engine/runtime/ui/hud/quest-tracker-frame.ts"
);
const { tickBox } = await import( "../../src/engine/runtime/ui/frame/tick-box.ts" );

// The tracker is the later client's; a build without its layouts has none (#7181).
const TRACKER_LAYOUT = "/assets/data/res-ui-v1696/questminilist.json";
const TRACKER_BUILD = {
	skip: publishedAssetExistsSync( TRACKER_LAYOUT ) ? false : "needs the later client's quest list"
};
const WIDTH = 1600, HEIGHT = 900;
// Steps that settle the HUD (art loads, the world shows).
const SETTLE_STEPS = 20, STEP_MS = 100;
// Tracked quests the shared quest data presents (the tutorial chain).
const TRACKED_QUESTS = [ 2, 3 ];
// The Item Mall's login notice stays closed, so only the column decides
// where the tracker stands (right-column-members.test.mjs).
const CLIENT_REVISION = "quest-tracker-frame", FIXTURE_CHARACTER = "Player";
// The bar's header control, whose top is the bar's.
const BAR_HEADER_ID = "ext-drag";
const FOLD_PREFIX = "quest-tracker-fold:";
// A drag that carries the tracker to the screen's middle.
const DRAG = { dx: -600, dy: 240 };
// A bar drag that ends inside the tracker's rows.
const BAR_INTO_TRACKER = 40;

/*
================
closedNoticeStorage
================
*/
function closedNoticeStorage() {
	const items = new Map();
	const storage = {
		getItem: key => items.get( key ) ?? null,
		setItem: ( key, value ) => void items.set( key, value )
	};
	rememberMallNoticeClosed( storage, CLIENT_REVISION, { account: "", character: FIXTURE_CHARACTER } );
	return storage;
}

/*
================
quest
================
*/
function quest( refId ) {
	return {
		refId,
		u08: 0x31,
		u09: 0,
		targetIds: [],
		contents: [ { description: "QGUARDS", objectiveValues: [ 2 ], objectiveSentinel: false, kind: 1 } ]
	};
}

/*
================
trackerHud

The production HUD tracking two quests, with the header row on or off,
and with the row on the quest list's switch turned on unless shown is
false. Returns the fixture and a draw that settles it and reads the header, the
fold buttons and the bar's top.
================
*/
function trackerHud( frame = true, shown = true ) {
	const served = new TextEncoder().encode(
		JSON.stringify( readPublishedAssetJsonSync( "/assets/data/questData.json" ) )
	);
	const extensions = { clientRevision: CLIENT_REVISION, mallNoticeStorage: closedNoticeStorage() };
	const f = uiFixture( undefined, undefined, undefined, undefined, undefined, undefined, undefined, extensions, {
		"/assets/data/questData.json": served
	} );
	f.ui.event( { kind: "experimental-preferences", value: experimentalOptions( { questTrackerFrame: frame } ) } );
	f.state.width = WIDTH;
	f.state.height = HEIGHT;
	// The macro icon fills the icon row: an empty row leaves the bar on
	// its native spot (guide-icons-hud.ts columnAbove).
	Object.assign( f.state.gameplay, { quests: TRACKED_QUESTS.map( quest ), sroMacro: defaultMacroSettings() } );
	let now = 0, view;
	// The headed tracker starts hidden: the quest list's switch shows it,
	// once the HUD has built the quest list from its layouts.
	for ( let i = 0; i < SETTLE_STEPS; i++ ) view = f.ui.step( f.state, now += STEP_MS ) ?? view;
	if ( frame && shown ) f.ui.event( { kind: "activate", id: QUEST_TRACKER_SHOWN_ID } );
	const draw = () => {
		for ( let i = 0; i < SETTLE_STEPS; i++ ) view = f.ui.step( f.state, now += STEP_MS ) ?? view;
		assert.ok( view, "the HUD drew" );
		const controls = view.controls;
		return {
			header: controls.find( c => c.id === QUEST_TRACKER_DRAG_ID )?.rect,
			folds: controls.filter( c => c.id.startsWith( FOLD_PREFIX ) ).map( c => c.rect ),
			barTop: controls.find( c => c.id === BAR_HEADER_ID )?.rect[1]
		};
	};
	return { f, draw };
}

test( "the header folds the tracker to itself, and the bar follows it up", TRACKER_BUILD, () => {
	const { f, draw } = trackerHud();
	try {
		const open = draw();
		assert.ok( open.header, "the header draws" );
		assert.equal( open.folds.length, TRACKED_QUESTS.length );
		assert.ok(
			open.folds.every( fold => fold[1] >= open.header[1] + QUEST_TRACKER_HEADER_HEIGHT ),
			"quests under it"
		);
		assert.ok( open.barTop > open.folds.at( -1 )[1], "the bar under the tracker" );
		f.ui.event( { kind: "activate", id: QUEST_TRACKER_TOGGLE_ID } );
		const shut = draw();
		assert.deepEqual( shut.header, open.header, "the header stays" );
		assert.equal( shut.folds.length, 0, "the quests fold away" );
		assert.equal(
			shut.barTop,
			open.header[1] + QUEST_TRACKER_HEADER_HEIGHT + COLUMN_GAP,
			"the bar a gap under it"
		);
		f.ui.event( { kind: "activate", id: QUEST_TRACKER_TOGGLE_ID } );
		assert.deepEqual( draw(), open, "opened again" );
	} finally {
		f.dispose();
	}
} );

test( "a dragged header takes the tracker along and gives the bar the tracker's spot", TRACKER_BUILD, () => {
	const { f, draw } = trackerHud();
	try {
		const before = draw();
		f.ui.event( { kind: "drag", id: QUEST_TRACKER_DRAG_ID, ...DRAG } );
		const after = draw();
		assert.deepEqual( after.header.slice( 0, 2 ), [ before.header[0] + DRAG.dx, before.header[1] + DRAG.dy ] );
		assert.deepEqual( after.folds[0].slice( 0, 2 ), [
			before.folds[0][0] + DRAG.dx,
			before.folds[0][1] + DRAG.dy
		] );
		assert.ok( after.barTop < before.header[1], `the bar rises into the column: ${after.barTop}` );
	} finally {
		f.dispose();
	}
} );

test( "a bar dragged onto the tracker stays where it is dropped, and the tracker keeps its spot", TRACKER_BUILD, () => {
	const { f, draw } = trackerHud();
	try {
		const before = draw();
		// Up into the tracker's rows, along the right edge.
		f.ui.event( {
			kind: "drag",
			id: BAR_HEADER_ID,
			dx: 0,
			dy: before.header[1] - before.barTop + BAR_INTO_TRACKER
		} );
		const dropped = draw();
		assert.equal( dropped.barTop, before.header[1] + BAR_INTO_TRACKER, "the bar stays where it was dropped" );
		assert.deepEqual( dropped.header, before.header, "the tracker keeps its spot" );
		assert.deepEqual( dropped.folds, before.folds, "its quests too" );
	} finally {
		f.dispose();
	}
} );

test( "on, the tracker starts hidden and the quest list's switch shows and hides it", TRACKER_BUILD, () => {
	const { f, draw } = trackerHud( true, false );
	try {
		const hidden = draw();
		assert.equal( hidden.header, undefined, "no header while the switch is off" );
		assert.equal( hidden.folds.length, 0, "no tracked quest drawn" );
		f.ui.event( { kind: "activate", id: QUEST_TRACKER_SHOWN_ID } );
		const shown = draw();
		assert.ok( shown.header, "the switch shows the tracker" );
		assert.equal( shown.folds.length, TRACKED_QUESTS.length );
		assert.ok( shown.barTop > hidden.barTop, "the bar steps under the shown tracker" );
		f.ui.event( { kind: "activate", id: QUEST_TRACKER_SHOWN_ID } );
		assert.equal( draw().header, undefined, "and hides it again" );
	} finally {
		f.dispose();
	}
} );

// The quest list window's rect on screen (questlist.2dt root, 624 x 369).
/** @type {[number, number, number, number]} */
const LIST_WINDOW = [ 100, 50, 624, 369 ];

test("the quest list's switch draws in the map's checkbox faces and reads the tracker's state", () => {
	const frame = createQuestTrackerFrame();
	const drawSwitch = () => {
		/** @type {{ paths: string[], quads: any[], controls: any[], [key: string]: any }} */
		const out = {
			paths: [],
			quads: [],
			controls: [],
			resources: { has: () => false },
			text: { quads: () => [] },
			full: [ 0, 0, 1024, 768 ],
			white: [ 1, 1, 1, 1 ]
		};
		frame.drawSwitch( /** @type {any} */ (out), LIST_WINDOW, tickBox );
		const control = out.controls.find( c => c.id === QUEST_TRACKER_SHOWN_ID );
		const foot = out.controls.find( c => c.id === "quest-list-foot" );
		assert.ok( control && foot, "the switch and its foot are controls" );
		return { art: out.paths.at( -1 ) ?? "", control, foot };
	};
	const off = drawSwitch();
	assert.equal( frame.shown(), false, "off at first" );
	assert.match( off.art, /com_checkbutton_off/ );
	assert.equal( off.control.selected, false );
	const bottom = LIST_WINDOW[1] + LIST_WINDOW[3];
	assert.ok( off.control.rect[1] >= bottom, "under the window's bottom edge, not over its caption" );
	assert.ok(
		off.foot.rect[1] < bottom && off.foot.rect[1] + off.foot.rect[3] > bottom,
		"the foot hangs from the edge"
	);
	assert.ok(
		off.control.rect[1] + off.control.rect[3] <= off.foot.rect[1] + off.foot.rect[3],
		"the box inside its foot"
	);
	assert.ok( frame.handleControl( QUEST_TRACKER_SHOWN_ID ) );
	const on = drawSwitch();
	assert.match( on.art, /com_checkbutton_on/ );
	assert.equal( on.control.selected, true );
});

test( "off, the tracker is the native one: no header", TRACKER_BUILD, () => {
	const { f, draw } = trackerHud( false );
	try {
		const drawn = draw();
		assert.equal( drawn.header, undefined );
		assert.equal( drawn.folds.length, TRACKED_QUESTS.length );
		assert.ok( drawn.barTop > drawn.folds.at( -1 )[1], "the bar still under the tracker" );
	} finally {
		f.dispose();
	}
} );
