/*
===========================================================================

achievement-page.test.mjs - the Title window's Achievement page

The later client's achievements (#6176): the Achievement tab shows page
400 of title_main, lists the chosen category's achievements with their
status, fills the description box with the later client's own strings
and each condition's progress, and asks the shard for its snapshot
(0x7FE0) when it shows. The Features menu's Achievements entry opens
the Title window on that page.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createTitleWindowHud } = await import( "../../src/engine/runtime/ui/hud/title-window-hud.ts" );
const { titleWindowView, titleWindowWarmArt, ACHIEVEMENT_PAGE, TITLE_PAGE } = await import(
	"../../src/engine/runtime/ui/hud/title-window-view.ts"
);
const { ACHIEVEMENT_CATEGORY_ALL } = await import( "../../src/engine/runtime/ui/hud/achievement-page-view.ts" );
const { achievementRate, completionRate, conditionLine, groupedNumber, periodText } = await import(
	"../../src/engine/foundation/gameplay/achievement-format.ts"
);
const { ACHIEVEMENTS_OPEN_ID, featureMenuEntries } = await import(
	"../../src/engine/foundation/ui/feature-menu.ts"
);
const { titleLayout } = await import( "../helpers/title-main-layout.mjs" );

// 2026-12-10 12:00 UTC, inside the fixture windows.
const NOW_MS = Date.UTC( 2026, 11, 10, 12 );
const START_UNIX = Date.UTC( 2026, 0, 1 ) / 1000;
const END_UNIX = Date.UTC( 2030, 0, 1 ) / 1000;

/*
================
row

One achievement of the fixture feed.
================
*/
function row( id, category, state, name, conditions, rewards = [] ) {
	return { id, category, state, unlockLevel: 1, startUnix: START_UNIX, endUnix: END_UNIX, name, conditions, rewards };
}

const ROWS = [
	row(
		1,
		2,
		2,
		"Jupiter Slayer",
		[ { id: 11, kind: 10, detail: 1954, required: 1, progress: 1, label: "Jupiter" } ],
		[
			{ titleId: 40, format: "<Star Breaker> %s" }
		]
	),
	row( 2, 0, 1, "Big Spender", [ {
		id: 21,
		kind: 1,
		detail: 0,
		required: 100000000,
		progress: 25000000,
		label: ""
	} ] ),
	row( 3, 0, 0, "Seasoned", [ { id: 31, kind: 8, detail: 80, required: 1, progress: 0, label: "" } ] ),
	row( 4, 4, 3, "Consigner", [ { id: 41, kind: 21, detail: 0, required: 10, progress: 0, label: "" } ] )
];

/*
================
drawPage

One frame of the window on the Achievement page; its ops are read
loosely, by the op kind a test picks.
================
*/
/** @returns {{ ids: readonly number[], ops: any[] }} */
function drawPage( fields ) {
	return /** @type {any} */ (titleWindowView( {
		origin: [ 317, 232 ],
		page: ACHIEVEMENT_PAGE,
		achievement: {
			feed: { rows: ROWS, revision: 1 },
			selectedId: 0,
			category: ACHIEVEMENT_CATEGORY_ALL,
			firstRow: 0,
			nowMs: NOW_MS,
			...fields
		},
		feed: null,
		selectedId: 0,
		category: 6,
		firstRow: 0,
		layout: titleLayout(),
		copy: () => "",
		measure: () => 0
	} ));
}

/*
================
texts
================
*/
function texts( view ) {
	return view.ops.filter( op => op.kind === "text" ).map( op => op.value );
}

/*
================
buttons
================
*/
function buttons( view ) {
	return view.ops.filter( op => op.kind === "button" ).map( op => op.id );
}

test("the page lists every achievement with its status; the Title tab is the live one", () => {
	const view = drawPage( {} );
	assert.deepEqual( view.ids, [ 1, 2, 3, 4 ] );
	const shown = texts( view );
	for ( const name of [ "Jupiter Slayer", "Big Spender", "Seasoned", "Consigner" ] ) {
		assert.ok( shown.includes( name ) );
	}
	assert.ok( shown.includes( "Finished" ) );
	assert.ok( shown.includes( "Unavailable" ) );
	assert.ok( shown.includes( "25 %" ) );
	// One of the three that can be done is completed (the unavailable
	// one is left out): the header bar reads 33%.
	assert.ok( shown.includes( "33%" ) );
	assert.ok( buttons( view ).includes( "title-window-tab:0" ) );
	assert.ok( !buttons( view ).includes( "title-window-tab:1" ) );
	// A locked row draws its lock mark and the greyed mini icon.
	const paths = view.ops.filter( op => op.kind === "image" ).map( op => op.path );
	assert.ok( paths.some( path => path.includes( "quickparty_move_unlock" ) ) );
	assert.ok( paths.some( path => path.includes( "title_icon_mini_all_gray" ) ) );
});

test("a category button lists only its own achievements", () => {
	const view = drawPage( { category: 0 } );
	assert.deepEqual( view.ids, [ 2, 3 ] );
	assert.ok( view.ops.some( op => op.kind === "button" && op.id === "title-window-feat-category:0" && op.selected ) );
});

test("the picked achievement's box names its period, requirements and reward", () => {
	const picked = texts( drawPage( { selectedId: 1 } ) );
	assert.ok( picked.includes( "Time Period: 2026-01-01 - 2030-01-01" ) );
	assert.ok( picked.includes( "Requirements" ) );
	assert.ok( picked.includes( "Slay Jupiter (x1) (1/1)" ) );
	assert.ok( picked.includes( "Achievement Reward: <Star Breaker>" ) );
	const spender = texts( drawPage( { selectedId: 2 } ) );
	assert.ok( spender.includes( "Spend 100,000,000 gold (25,000,000/100,000,000)" ) );
	assert.ok( !spender.includes( "Reward" ) );
});

test("condition lines use the later client's strings, and the table's copy when it has the key", () => {
	const level = { id: 1, kind: 8, detail: 80, required: 1, progress: 0, label: "" };
	assert.equal( conditionLine( level, () => "" ), "Achieve 80" );
	const potion = { id: 2, kind: 6, detail: 0x03030101, required: 50, progress: 7, label: "HP Recovery Potion" };
	assert.equal( conditionLine( potion, () => "" ), "Use HP Recovery Potion (x50) (7/50)" );
	const arena = { id: 3, kind: 17, detail: 0, required: 5, progress: 2, label: "" };
	assert.equal(
		conditionLine( arena, key => key.endsWith( "WIN_BATTLEARENA" ) ? "Win %d arena" : "" ),
		"Win 5 arena (2/5)"
	);
	assert.equal( groupedNumber( 1234567 ), "1,234,567" );
});

test("rates: a completed row is whole, a share is held at whole per condition", () => {
	assert.equal( achievementRate( ROWS[0] ), 100 );
	assert.equal( achievementRate( ROWS[1] ), 25 );
	const over = row( 9, 0, 1, "Over", [
		{ id: 1, kind: 10, detail: 1, required: 2, progress: 9, label: "a" },
		{ id: 2, kind: 10, detail: 2, required: 4, progress: 0, label: "b" }
	] );
	assert.equal( achievementRate( over ), 50 );
	assert.equal( completionRate( [] ), 0 );
	assert.equal( completionRate( ROWS ), 33 );
	assert.equal( completionRate( [ ROWS[3] ] ), 0 );
});

test("an unavailable achievement's box says why", () => {
	const shown = texts( drawPage( { selectedId: 4 } ) );
	assert.ok( shown.includes( "Unavailable here: it counts" ) );
	assert.ok( shown.includes( "the later client's trade jobs." ) );
	assert.ok( !texts( drawPage( { selectedId: 2 } ) ).includes( "Unavailable here: it counts" ) );
});

test("an ended window reads Expired", () => {
	const ended = { ...ROWS[1], endUnix: START_UNIX + 1 };
	assert.equal( periodText( ended, NOW_MS, () => "" ), "Expired" );
});

test("the Achievement tab arms one ask and keeps each page's own pick", () => {
	const hud = createTitleWindowHud();
	hud.noteDrawn( { rect: [ 0, 0, 100, 100 ], total: 2, page: 7 }, [ 5, 9 ] );
	assert.equal( hud.click( "title-window-row:1" ), true );
	assert.equal( hud.click( "title-window-tab:1" ), true );
	assert.equal( hud.state().page, ACHIEVEMENT_PAGE );
	assert.equal( hud.takeAchievementAsk(), true );
	assert.equal( hud.takeAchievementAsk(), false );
	hud.noteDrawn( { rect: [ 0, 0, 100, 100 ], total: 4, page: 7 }, [ 1, 2, 3, 4 ] );
	assert.equal( hud.click( "title-window-feat:2" ), true );
	assert.equal( hud.click( "title-window-feat-category:4" ), true );
	assert.equal( hud.state().achievement.selectedId, 3 );
	assert.equal( hud.state().achievement.category, 4 );
	assert.equal( hud.click( "title-window-tab:0" ), true );
	assert.equal( hud.state().page, TITLE_PAGE );
	assert.equal( hud.state().selectedId, 9 );
	assert.equal( hud.takeAchievementAsk(), false );
	// Reopening the window on the Achievement page asks again.
	hud.openOn( ACHIEVEMENT_PAGE );
	assert.equal( hud.takeAchievementAsk(), true );
	hud.noteOpened();
	assert.equal( hud.takeAchievementAsk(), true );
	hud.reset();
	assert.equal( hud.state().page, TITLE_PAGE );
	assert.equal( hud.takeAchievementAsk(), false );
});

test("the page's scroll steps and wheel move its own list only", () => {
	const hud = createTitleWindowHud();
	hud.openOn( ACHIEVEMENT_PAGE );
	hud.noteDrawn( { rect: [ 0, 0, 100, 100 ], total: 12, page: 7 }, [] );
	assert.equal( hud.click( "title-window-feat-scroll-down" ), true );
	assert.equal( hud.pointer( { kind: "scroll", x: 10, y: 10, delta: 1 } ), true );
	assert.equal( hud.state().achievement.firstRow, 2 );
	assert.equal( hud.state().firstRow, 0 );
	assert.equal( hud.pointer( { kind: "drag", id: "title-window-scroll-thumb", dy: 5 } ), false );
});

test("warm art covers both pages", () => {
	const art = titleWindowWarmArt( titleLayout() );
	assert.ok( art.some( path => path.includes( "title_gage" ) ) );
	assert.ok( art.some( path => path.includes( "title_use_button" ) ) );
});

test("the Features entry opens the Achievement page and reads open while it shows", () => {
	const state = {
		world: true,
		panel: "Title",
		consignment: false,
		marketOpen: false,
		eventCalendar: false,
		uniqueStatus: false,
		uniqueHistory: false,
		dynamicRanking: false,
		jobHonor: false,
		news: true,
		collectionBook: false,
		laterBar: true
	};
	const entry = ( achievementPage ) =>
		featureMenuEntries( { ...state, achievementPage } )?.find( e => e.id === ACHIEVEMENTS_OPEN_ID );
	assert.equal( entry( true )?.open, true );
	assert.equal( entry( false )?.open, false );
	assert.equal( entry( true )?.icon, "achievements" );
});
