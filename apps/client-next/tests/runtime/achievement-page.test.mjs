/*
===========================================================================

achievement-page.test.mjs - the Title window's Achievement page

The later client's achievements (#6176): the Achievement tab shows page
400 of title_main as the v1.696 client draws it. It lists the chosen
category's achievements (the summary lists the completed ones) with
their status, and fills the description box with the later client's
own strings and each condition's mark. It asks the shard for its
snapshot (0x7FE0) when it shows. The Features menu's Achievements
entry opens the Title window on that page.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createTitleWindowHud } = await import( "../../src/engine/runtime/ui/hud/title-window-hud.ts" );
const { titleWindowView, titleWindowWarmArt, ACHIEVEMENT_PAGE, TITLE_PAGE } = await import(
	"../../src/engine/runtime/ui/hud/title-window-view.ts"
);
const { ACHIEVEMENT_CATEGORY_FIRST, ACHIEVEMENT_CATEGORY_SUMMARY } = await import(
	"../../src/engine/runtime/ui/hud/achievement-page-view.ts"
);
const { completionRate, conditionLine, rateText } = await import(
	"../../src/engine/foundation/gameplay/achievement-format.ts"
);
const { ACHIEVEMENTS_OPEN_ID, featureMenuEntries } = await import(
	"../../src/engine/foundation/ui/feature-menu.ts"
);
const { WINDOW_WARM_ART } = await import( "../../src/engine/runtime/ui/warm/window-warm.ts" );
const { titleLayout } = await import( "../helpers/title-main-layout.mjs" );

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
			category: ACHIEVEMENT_CATEGORY_FIRST,
			firstRow: 0,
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

/*
================
imagePaths
================
*/
function imagePaths( view ) {
	return view.ops.filter( op => op.kind === "image" ).map( op => op.path );
}

test("the page opens on category 0: its own rows, the lock mark, no status before completion", () => {
	const view = drawPage( {} );
	assert.deepEqual( view.ids, [ 2, 3 ] );
	const shown = texts( view );
	assert.ok( shown.includes( "Big Spender" ) && shown.includes( "Seasoned" ) );
	assert.ok( !shown.includes( "Available" ) && !shown.includes( "Unavailable" ) );
	// Neither of category 0's two is completed: the bar reads 0 %.
	assert.ok( shown.includes( "0 %" ) );
	assert.ok( buttons( view ).includes( "title-window-tab:0" ) );
	assert.ok( !buttons( view ).includes( "title-window-tab:1" ) );
	// The row never begun shows the lock mark; the open one the grey icon.
	const paths = imagePaths( view );
	assert.ok( paths.some( path => path.includes( "quickparty_move_unlock" ) ) );
	assert.equal( paths.filter( path => path.includes( "title_icon_mini_all_gray" ) ).length, 1 );
	assert.ok( view.ops.some( op => op.kind === "button" && op.id === "title-window-feat-category:0" && op.selected ) );
});

test("the summary lists the completed ones and counts every row for the bar", () => {
	const view = drawPage( { category: ACHIEVEMENT_CATEGORY_SUMMARY } );
	assert.deepEqual( view.ids, [ 1 ] );
	const shown = texts( view );
	assert.ok( shown.includes( "Available" ) );
	// One of the three that can be done is completed (the unavailable
	// one is left out): the header bar reads 33 %.
	assert.ok( shown.includes( "33 %" ) );
	assert.ok(
		imagePaths( view ).some( path => path.includes( "title_icon_mini_unique" ) && !path.includes( "_gray" ) )
	);
});

test("an unavailable row reads Unavailable under its grey icon", () => {
	const view = drawPage( { category: 4 } );
	assert.deepEqual( view.ids, [ 4 ] );
	assert.ok( texts( view ).includes( "Unavailable" ) );
	assert.ok( imagePaths( view ).some( path => path.includes( "title_icon_mini_event_gray" ) ) );
});

test("the picked achievement's box: bracketed name, requirements with marks, reward", () => {
	const picked = texts( drawPage( { category: ACHIEVEMENT_CATEGORY_SUMMARY, selectedId: 1 } ) );
	assert.ok( picked.includes( "<Jupiter Slayer>" ) );
	assert.ok( picked.includes( "Requirements" ) );
	assert.ok( picked.includes( "Slay Jupiter (x1)(Finished)" ) );
	assert.ok( picked.includes( "Reward" ) );
	assert.ok( picked.includes( "<Star Breaker> [Name]" ) );
	const spender = texts( drawPage( { selectedId: 2 } ) );
	assert.ok( spender.includes( "Spend 100,000,000 gold(25000000 / 100000000)" ) );
	assert.ok( spender.includes( "Nothing" ) );
	assert.ok( texts( drawPage( { selectedId: 3 } ) ).includes( "Achieve 80(Not Finished)" ) );
});

test("condition marks follow the achievement's state, and the table's copy wins", () => {
	const potion = { id: 2, kind: 6, detail: 0x03030101, required: 50, progress: 7, label: "HP Recovery Potion" };
	const open = row( 9, 0, 1, "Open", [ potion ] );
	assert.equal( conditionLine( open, potion, () => "" ), "Use HP Recovery Potion (x50)(7 / 50)" );
	const single = { id: 3, kind: 17, detail: 0, required: 1, progress: 1, label: "" };
	assert.equal(
		conditionLine( open, single, key => key.endsWith( "WIN_BATTLEARENA" ) ? "Win %d arena" : "" ),
		"Win 1 arena(Finished)"
	);
	assert.equal(
		conditionLine( { ...open, state: 3 }, potion, () => "" ),
		"Use HP Recovery Potion (x50)(Unavailable)"
	);
	assert.equal(
		conditionLine( { ...open, state: 0 }, potion, () => "" ),
		"Use HP Recovery Potion (x50)(Not Finished)"
	);
});

test("the bar leaves unavailable rows out and words its rate natively", () => {
	assert.equal( completionRate( [] ), 0 );
	assert.equal( completionRate( ROWS ), 33 );
	assert.equal( completionRate( [ ROWS[3] ] ), 0 );
	assert.equal( rateText( 33, () => "" ), "33 %" );
});

test("an unavailable achievement's box says why", () => {
	const shown = texts( drawPage( { category: 4, selectedId: 4 } ) );
	assert.ok( shown.includes( "Unavailable here: it counts" ) );
	assert.ok( shown.includes( "the later client's trade jobs." ) );
	assert.ok( !texts( drawPage( { selectedId: 2 } ) ).includes( "Unavailable here: it counts" ) );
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

test("Title and Achievement stretch borders request exactly the six published pictures", () => {
	const pictures = titleWindowWarmArt( titleLayout() );
	const border = pictures.filter( path => path.includes( "com_blacksquare_" ) );
	assert.equal( border.length, 6 );
	assert.ok( border.every( path => !path.includes( "_mid_" ) ) );
	assert.deepEqual( new Set( border ), new Set( WINDOW_WARM_ART.Title ) );
	assert.ok( pictures.some( path => path.includes( "int_window_mid_up" ) ) );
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
