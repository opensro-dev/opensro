/*
===========================================================================

right-column-members.test.mjs - nothing in the right column overlaps

Draws the HUD on both skins with every member of the right column up at
once - the duel and macro icons (or neither), the event guide, the
academy icon, the level-up quest notice, the extended bar and the quest
tracker - and checks no two of them touch (owner, 2026-12-11: whatever
the settings, the placement knows what it draws). Before, with the icon
row empty the event guide and the quest notice sat on the bar's native
spot, the v1.696 stack sat on its bar, the tracker covered the bar on
every layout, and the duel icon asked for art no build lays. On the
v1.150 skin the macro, duel and guide icons share one row (owner,
2026-12-12: "those icons should always be on same row"); before, the
guides hung one under the other below the duel icon.

The tracker has no control of its own beyond its fold buttons, so its
spot is read through them: questTrackerPlacement stepped below the drawn
members must land at one fixed offset from the first fold button in
every case, which holds only when the HUD hands the tracker the column.
On the v1.150 skin with an icon in the row the order is the owner's
picture (2026-12-12): gauge, icon row, tracker, then the bar.

The event gauges under the minimap (the Christmas gauge, the Server
Mission gauge under it) are members too: the v1.696 stack started on its
own line whatever stood there, so its icons covered them.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";

const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { defaultMacroSettings } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { questTrackerPlacement, questTrackerSize } = await import( "../../src/engine/foundation/ui/quest-list.ts" );
const { rememberMallNoticeClosed } = await import( "../../src/engine/foundation/ui/mall-notice-memory.ts" );

// Steps that settle the HUD (art loads, the world shows).
const SETTLE_STEPS = 20;
const STEP_MS = 100;
// The level the character gains to light the quest notice, under the
// academy's cap so its icon shows too, and the quest the gain opens (as
// quest-info.test.mjs: a served row at that level for both countries).
const LEVEL_BEFORE = 19, LEVEL_AFTER = 20;
const NOTICE_QUEST_ROW = `999001	${LEVEL_AFTER}	SN_Q999	SN_R999	SN_B999	SN_NN999	SN_NC999`;
const BOTH_COUNTRIES = 3;
// A guide event other than the first (the first opens the Game Guide
// window instead of lighting the icon).
const GUIDE_EVENT = 2;
// Tracked quests the shared quest data presents (the tutorial chain).
const TRACKED_QUESTS = [ 2, 3 ];
// The duel icon as the build publishes it (cifResources.mjs
// PORT_GUIDE_IMAGES): the source art, served at its public path.
const DUEL_ART_PATH = "/assets/images/Media_extracted/interface/guide/pvp_duel.png";
const DUEL_ART = readFileSync( new URL( "../../../../scripts/build/shared/art/guide/pvp_duel.png", import.meta.url ) );
const SIZES = [ [ 1024, 768 ], [ 1920, 1080 ] ];
// The icon-row cases: none (the bar keeps its native spot), the duel icon
// alone, both icons.
const ROWS = [ { macro: false, duel: false }, { macro: false, duel: true }, { macro: true, duel: true } ];
// The Item Mall's login notice: a window the tracker rightly steps below,
// remembered as closed for this revision so only the column decides
// where the tracker stands.
const MALL_NOTICE_CLOSE = "mall-notice-close";
const CLIENT_REVISION = "right-column-members";
// The fixture's own character (ui-fixture.mjs session).
const FIXTURE_CHARACTER = "Player";
// The members' control ids.
// How far the bar's drawn chrome may reach past its controls (its frame's
// edge): the HUD steps the tracker below the bar as drawn.
const BAR_CHROME = 4;
// The tracker's header (quest-tracker-frame.ts), on by default.
const TRACKER_HEADER_ID = "quest-tracker-drag";
const ICON_NAMES = [ "macro", "duel", "event", "academy", "quest" ];
const MEMBER_IDS = {
	macro: "sro-macro-icon",
	duel: "pvp-duel-icon",
	event: "guide-indicator",
	academy: "academy-open",
	quest: "quest-info-icon"
};
// The gauge cases: the Christmas gauge open or closed to its icon, with
// and without the Server Mission gauge under it.
const GAUGES = [
	{ christmas: true, closed: false, mission: false },
	{ christmas: false, closed: false, mission: true },
	{ christmas: true, closed: false, mission: true },
	{ christmas: true, closed: true, mission: true }
];
const GAUGE_CASES = GAUGES.flatMap( gauges => [ { ...gauges, barAway: false }, { ...gauges, barAway: true } ] );
const NO_GAUGES = { christmas: false, closed: false, mission: false };
// A drag that takes the extended bar out of the column.
const BAR_AWAY = /** @type {const} */ ({ kind: "drag", id: "ext-drag", dx: -400, dy: 120 });
const CHRISTMAS_GAUGE = { id: 1, count: 2000, goal: 2008 };
const CHRISTMAS_CLOSE_ID = "server-event-close";
// The Christmas gauge's box around its close button (server-event-hud.ts
// SNOW, FRAME and CLOSE): left and top of the button, width and height.
const CHRISTMAS_BOX = [ -106, -5, 122, 24 ];
// The gauges' controls: the closed Christmas gauge's icon and the Server
// Mission gauge's three parts.
const GAUGE_IDS = {
	christmasIcon: "server-event-open",
	globe: "server-mission-globe",
	mission: "server-mission-gauge",
	missionClose: "server-mission-close"
};
const MISSION_HOURS_MS = 24 * 3_600_000;

/*
================
overlaps
================
*/
function overlaps( a, b ) {
	return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
}

/*
================
union
================
*/
function union( rects ) {
	const x0 = Math.min( ...rects.map( r => r[0] ) ), y0 = Math.min( ...rects.map( r => r[1] ) );
	const x1 = Math.max( ...rects.map( r => r[0] + r[2] ) ), y1 = Math.max( ...rects.map( r => r[1] + r[3] ) );
	return [ x0, y0, x1 - x0, y1 - y0 ];
}

/*
================
barRect

The extended bar as drawn: its header controls and the slots under the
header's span.
================
*/
function barRect( controls ) {
	const header = controls.find( c => c.id === "ext-drag" );
	if ( !header ) return undefined;
	const [hx, hy, hw] = header.rect;
	const slots = controls.filter( c =>
		c.id.startsWith( "hotbar:" ) && c.rect[1] >= hy && c.rect[0] >= hx - hw && c.rect[0] <= hx + hw
	);
	return union( [ ...controls.filter( c => c.id.startsWith( "ext-" ) ), ...slots ].map( c => c.rect ) );
}

/*
================
drawnBar

The bar as drawn: its controls (barRect) and the pictures inside them,
whose frame reaches a little past the last slot row.
================
*/
function drawnBar( controls, quads ) {
	const bar = barRect( controls );
	if ( !bar ) return undefined;
	const [x0, y0] = [ bar[0] - BAR_CHROME, bar[1] - BAR_CHROME ];
	const [x1, y1] = [ bar[0] + bar[2] + BAR_CHROME, bar[1] + bar[3] + BAR_CHROME ];
	const inside = quads.filter( q =>
		q.rect[0] >= x0 && q.rect[1] >= y0 && q.rect[0] + q.rect[2] <= x1 && q.rect[1] + q.rect[3] <= y1
	);
	return union( [ bar, ...inside.map( q => q.rect ) ] );
}

/*
================
questData

The served quest table with one more quest opening at LEVEL_AFTER.
================
*/
function questData() {
	const served = readPublishedAssetJsonSync( "/assets/data/questData.json" );
	served.rows.push( NOTICE_QUEST_ROW );
	served.countryBytes.push( BOTH_COUNTRIES );
	served.giveupWarnBytes.push( 0 );
	served.progressClearBytes.push( 0 );
	return new TextEncoder().encode( JSON.stringify( served ) );
}

/*
================
closedNoticeStorage

A page storage that already remembers the mall notice closed for the
fixture's character.
================
*/
function closedNoticeStorage( character ) {
	const items = new Map();
	const storage = {
		getItem: key => items.get( key ) ?? null,
		setItem: ( key, value ) => void items.set( key, value )
	};
	rememberMallNoticeClosed( storage, CLIENT_REVISION, { account: "", character } );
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
settle
================
*/
/**
 * @param {any} f
 * @param {number} now
 * @param {import("../../src/engine/contracts/ui.ts").UiSemantics | undefined} [last]
 */
function settle( f, now, last = undefined ) {
	let view = last;
	for ( let i = 0; i < SETTLE_STEPS; i++ ) view = f.ui.step( f.state, now += STEP_MS ) ?? view;
	return { view, now };
}

/*
================
serverMission

A running mission as the server syncs it, so its gauge has a line.
================
*/
function serverMission() {
	const now = Date.now();
	const mission = {
		instance: 1,
		name: "Test Mission",
		description: "",
		status: "active",
		progress: 2,
		target: 3,
		startedAtMs: now,
		expiresAtMs: now + MISSION_HOURS_MS,
		endedAtMs: 0,
		cooldownUntilMs: 0,
		unit: ""
	};
	return { generation: 1, revision: 1, serverNowMs: now, mission, previous: null, events: [] };
}

/*
================
gaugeMembers

The drawn gauges' rects by name.
================
*/
function gaugeMembers( controls ) {
	const members = {};
	for ( const [name, id] of Object.entries( GAUGE_IDS ) ) {
		const rect = controls.find( c => c.id === id )?.rect;
		if ( rect ) members[name] = rect;
	}
	const close = controls.find( c => c.id === CHRISTMAS_CLOSE_ID )?.rect;
	if ( close ) {
		const [dx, dy, width, height] = CHRISTMAS_BOX;
		members.christmas = [ close[0] + dx, close[1] + dy, width, height ];
	}
	return members;
}

/*
================
assertApart

No two of the members touch.
================
*/
function assertApart( members, label ) {
	const names = Object.keys( members );
	for ( let i = 0; i < names.length; i++ ) {
		for ( const b of names.slice( i + 1 ) ) {
			const a = names[i];
			assert.ok( !overlaps( members[a], members[b] ), `${label}: ${a} ${members[a]} x ${b} ${members[b]}` );
		}
	}
}

/*
================
drawColumn

Draws the HUD with every member up and returns the members' rects, the
first tracker fold button and the tracker's height (its fold pitch per
tracked quest).
================
*/
function drawColumn( width, height, v1696, row, gauges = NO_GAUGES, barAway = false ) {
	const extensions = { clientRevision: CLIENT_REVISION, mallNoticeStorage: closedNoticeStorage( FIXTURE_CHARACTER ) };
	const f = uiFixture( undefined, undefined, undefined, undefined, undefined, undefined, undefined, extensions, {
		[DUEL_ART_PATH]: DUEL_ART,
		"/assets/data/questData.json": questData()
	} );
	try {
		if ( v1696 ) {
			f.ui.event( { kind: "experimental-preferences", value: experimentalOptions( { v1696Interface: true } ) } );
		}
		f.state.entities = f.state.entities.map( e => ({ ...e, countryByte9c: 0 }) );
		f.state.width = width;
		f.state.height = height;
		if ( row.macro ) Object.assign( f.state.gameplay, { sroMacro: defaultMacroSettings() } );
		if ( row.duel ) Object.assign( f.state.gameplay, { pvpQueue: true } );
		if ( gauges.christmas ) Object.assign( f.state.gameplay, { serverEventGauge: CHRISTMAS_GAUGE } );
		if ( gauges.mission ) Object.assign( f.state.gameplay, { serverMission: serverMission() } );
		const progression = { ...(f.state.gameplay.progression ?? {}), level: LEVEL_BEFORE };
		Object.assign( f.state.gameplay, {
			progression,
			quests: TRACKED_QUESTS.map( quest ),
			guide: { event: GUIDE_EVENT },
			academy: { member: false }
		} );
		const first = settle( f, 0 );
		// The headed tracker starts hidden: the quest list's switch shows it,
		// once the HUD has built the quest list from its layouts.
		f.ui.event( { kind: "activate", id: "quest-tracker-shown" } );
		if ( barAway ) f.ui.event( BAR_AWAY );
		if ( gauges.closed ) f.ui.event( { kind: "activate", id: CHRISTMAS_CLOSE_ID } );
		f.state.gameplay = { ...f.state.gameplay, progression: { ...progression, level: LEVEL_AFTER } };
		const { view } = settle( f, first.now, first.view );
		assert.ok( view, "the HUD drew" );
		const members = {};
		for ( const [name, id] of Object.entries( MEMBER_IDS ) ) {
			const rect = view.controls.find( c => c.id === id )?.rect;
			if ( rect ) members[name] = rect;
		}
		members.bar = drawnBar( view.controls, f.scenes.at( -1 )?.quads ?? [] );
		const folds = view.controls.filter( c => c.id.startsWith( "quest-tracker-fold:" ) ).map( c => c.rect );
		const header = view.controls.find( c => c.id === TRACKER_HEADER_ID )?.rect;
		assert.ok( !view.controls.some( c => c.id === MALL_NOTICE_CLOSE ), "the mall notice stays closed" );
		return { members, folds, header, gauges: gaugeMembers( view.controls ) };
	} finally {
		f.dispose();
	}
}

for ( const [width, height] of SIZES ) {
	for ( const v1696 of [ false, true ] ) {
		test(`${width}x${height} v1696=${v1696}: every right-column member and the tracker stand apart`, () => {
			const offsets = new Set();
			for ( const row of ROWS ) {
				const { members, folds, header } = drawColumn( width, height, v1696, row );
				const label = `macro=${row.macro} duel=${row.duel}`;
				assert.ok( members.bar, `${label}: the extended bar draws` );
				assert.equal( !!members.duel, row.duel, `${label}: the duel icon draws exactly when queued` );
				assert.equal( !!members.macro, row.macro, `${label}: the macro icon` );
				assert.ok( members.event && members.academy && members.quest, `${label}: the guide icons draw` );
				if ( !v1696 ) {
					const icons = ICON_NAMES.filter( name => members[name] );
					const centres = new Set( icons.map( name => members[name][1] + members[name][3] / 2 ) );
					assert.equal( centres.size, 1, `${label}: ${icons.map( name => name + " " + members[name] )}` );
				}
				assertApart( members, label );
				assert.equal( folds.length, TRACKED_QUESTS.length, `${label}: the tracker draws` );
				if ( !v1696 && (row.macro || row.duel) ) {
					assert.ok( header, `${label}: the tracker's header draws` );
					for ( const name of ICON_NAMES.filter( icon => members[icon] ) ) {
						const icon = members[name];
						assert.ok( icon[1] + icon[3] <= header[1], `${label}: ${name} over the tracker` );
					}
					const lastFold = folds[folds.length - 1];
					assert.ok( members.bar[1] > lastFold[1], `${label}: the bar under the tracker` );
				}
				const pitch = folds[1][1] - folds[0][1];
				const [trackerWidth] = questTrackerSize( [], pitch );
				const blockers = Object.values( members );
				const [tx, ty] = questTrackerPlacement( {
					screenWidth: width,
					screenHeight: height,
					width: trackerWidth,
					height: pitch * folds.length,
					windows: blockers
				} );
				const tracker = [ tx, ty, trackerWidth, pitch * folds.length ];
				for ( const [name, rect] of Object.entries( members ) ) {
					assert.ok( !overlaps( tracker, rect ), `${label}: tracker ${tracker} x ${name} ${rect}` );
				}
				offsets.add( `${folds[0][0] - tx},${folds[0][1] - ty}` );
			}
			assert.equal( offsets.size, 1, `the tracker stands where the column puts it: ${[ ...offsets ]}` );
		});
	}
}

for ( const v1696 of [ false, true ] ) {
	for ( const { barAway, ...shown } of GAUGE_CASES ) {
		const label = `barAway=${barAway} christmas=${shown.christmas} closed=${shown.closed} mission=${shown.mission}`;
		test(`v1696=${v1696} ${label}: no icon and no bar covers the event gauges`, () => {
			for ( const [width, height] of SIZES ) {
				const { members, gauges } = drawColumn(
					width,
					height,
					v1696,
					{ macro: true, duel: true },
					shown,
					barAway
				);
				assert.equal( !!gauges.christmas, shown.christmas && !shown.closed, "the Christmas gauge" );
				assert.equal( !!gauges.christmasIcon, shown.closed, "its closed icon" );
				assert.equal( !!(gauges.globe && gauges.mission), shown.mission, "the Server Mission gauge" );
				assert.ok( members.duel && members.macro && members.bar, "the icons and the bar draw" );
				const inColumn = members.bar[0] + members.bar[2] > width - 100;
				assert.equal( inColumn, !barAway, `the bar: ${members.bar}` );
				for ( const [name, rect] of Object.entries( gauges ) ) {
					assertApart( { ...members, [name]: rect }, `${width}` );
				}
			}
		});
	}
}
