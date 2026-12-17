/*
===========================================================================

quest-info.test.mjs - the level-up quest notice (#2310)

The pure walk (0x7e5fa0): a quest qualifies when its level byte equals
the gained level, its country byte is 3 (both) or the player's country,
and it is not already held; past level 40 the country check is skipped
(0x7e603a). The owner mirrors the native lifecycle: icon on a gain with
matches, window on click, notice retired on close.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { OFF } from "../helpers/experimental-off.mjs";
import { topmostControlAt } from "../../src/engine/foundation/ui/hit-test.ts";
import { nativeFontLayoutSkip } from "../helpers/font-atlas.mjs";

const load = relative => import( sourceFileUrl( path.join( root, relative ) ).href );
const {
	questInfoEntries,
	questInfoWindowHeight,
	questInfoRows,
	questInfoDividers,
	questInfoPulseAlpha,
	QUEST_INFO_MAX_ENTRIES
} = await load(
	"src/engine/foundation/ui/quest-info.ts"
);
const { decodeQuestPresentation } = await load( "src/engine/foundation/ui/quest-presentation.ts" );
const { createQuestInfo } = await load( "src/engine/runtime/ui/hud/quest-info.ts" );
const { uiFixture, fontAtlas } = await import( "../helpers/ui-fixture.mjs" );
const { defined } = await import( "../helpers/defined.mjs" );

const record = ( level, country, title = "Quest" ) => ({
	level,
	title,
	notify: "NPC " + title,
	condition: "Do " + title,
	country
});
const catalog = {
	101: record( 10, 0, "China ten" ),
	102: record( 10, 1, "Europe ten" ),
	103: record( 10, 3, "Both ten" ),
	104: record( 11, 3, "Both eleven" ),
	105: record( 45, 1, "Europe forty-five" )
};

test("the walk admits only the gained level, the player's country or both, and unheld quests", () => {
	assert.deepEqual(
		questInfoEntries( catalog, 10, 0, new Set() ).map( e => e.id ),
		[ 101, 103 ]
	);
	assert.deepEqual(
		questInfoEntries( catalog, 10, 1, new Set() ).map( e => e.id ),
		[ 102, 103 ]
	);
	assert.deepEqual(
		questInfoEntries( catalog, 10, 0, new Set( [ 101 ] ) ).map( e => e.id ),
		[ 103 ]
	);
	assert.deepEqual( questInfoEntries( catalog, 12, 0, new Set() ), [] );
	const [entry] = questInfoEntries( catalog, 10, 0, new Set() );
	assert.equal( entry.title, "China ten" );
	assert.equal( entry.notify, "NPC China ten" );
	assert.equal( entry.condition, "Do China ten" );
});

test("past level 40 the walk skips the country check (0x7e603a)", () => {
	assert.deepEqual(
		questInfoEntries( catalog, 45, 0, new Set() ).map( e => e.id ),
		[ 105 ]
	);
	assert.deepEqual(
		questInfoEntries( catalog, 40, 0, new Set() ).map( e => e.id ),
		[]
	);
});

test("the walk stops at the native out-list capacity", () => {
	const wide = {};
	for ( let id = 1; id <= QUEST_INFO_MAX_ENTRIES + 5; id++ ) wide[id] = record( 7, 3, "Q" + id );
	assert.equal( questInfoEntries( wide, 7, 0, new Set() ).length, QUEST_INFO_MAX_ENTRIES );
});

test("the window takes 62D260's three heights: one row, two rows, the list", () => {
	assert.equal( questInfoWindowHeight( 1 ), 0x8e );
	assert.equal( questInfoWindowHeight( 2 ), 0xf1 );
	assert.equal( questInfoWindowHeight( 3 ), 0x154 );
	assert.equal( questInfoWindowHeight( 9 ), 0x154 );
});

test("up to three rows show, 0x63 apart once there are two, with a divider between each", () => {
	assert.deepEqual( questInfoRows( 1 ), { visible: 1, pitch: 0x60 } );
	assert.deepEqual( questInfoRows( 2 ), { visible: 2, pitch: 0x63 } );
	assert.deepEqual( questInfoRows( 7 ), { visible: 3, pitch: 0x63 } );
	assert.deepEqual( questInfoDividers( 1 ), [] );
	assert.deepEqual( questInfoDividers( 2 ), [ [ 0x28, 0x85, 0xeb, 3 ] ] );
	assert.deepEqual( questInfoDividers( 9 ), [ [ 0x28, 0x85, 0xeb, 3 ], [ 0x28, 0xe8, 0xeb, 3 ] ] );
	// Every divider fits inside its window, under the scroll manager's rows.
	for ( const count of [ 2, 3 ] ) {
		for ( const [, y, , h] of questInfoDividers( count ) ) assert.ok( y + h <= questInfoWindowHeight( count ) );
	}
});

test("the overlay pulses 0 to full in 500 ms and back, starting at 0 (51FAE0, 51F7F0)", () => {
	assert.equal( questInfoPulseAlpha( 0 ), 0 );
	assert.equal( questInfoPulseAlpha( 250 ), .5 );
	assert.equal( questInfoPulseAlpha( 500 ), 1 );
	assert.equal( questInfoPulseAlpha( 750 ), .5 );
	assert.equal( questInfoPulseAlpha( 1000 ), 0 );
	// Never a frame without the icon: the base stays, only the overlay fades.
	for ( let t = 0; t < 2000; t += 7 ) {
		const a = questInfoPulseAlpha( t );
		assert.ok( a >= 0 && a <= 1, "at " + t );
	}
});

test("the presentation decode resolves the notify, condition and country columns", () => {
	const raw = {
		version: 5,
		rows: [ "7\t10\tSN_Q\tSN_R\tSN_B\tSN_NN_NPC\tSN_NC_DO" ],
		giveupWarnBytes: [ 0 ],
		progressClearBytes: [ 0 ],
		countryBytes: [ 3 ],
		textEntries: {
			SN_Q: "Name",
			SN_R: "Reward",
			SN_B: "Body",
			SN_NN_NPC: "The NPC",
			SN_NC_DO: "The condition"
		}
	};
	const { records } = decodeQuestPresentation( raw );
	assert.equal( records[7].notify, "The NPC" );
	assert.equal( records[7].condition, "The condition" );
	assert.equal( records[7].country, 3 );
	assert.throws( () => decodeQuestPresentation( { ...raw, countryBytes: [] } ), /Invalid quest presentation/ );
});

test("the icon shows on a gain with matches, the window replaces it, and closing retires the notice", () => {
	const info = createQuestInfo();
	// World entry sets the baseline: no icon at the entered level.
	info.observe( 9, 0, [], catalog, 0 );
	assert.equal( info.iconVisible(), false );
	// A gain to a level that opens quests shows the icon.
	info.observe( 10, 0, [], catalog, 16 );
	assert.equal( info.iconVisible(), true );
	assert.equal( info.iconPath().endsWith( "qstinfoic_1.texture" ), true );
	// The pulse runs from the arming: at its peak 500 ms later the overlay
	// draws at full opacity over the base.
	info.observe( 10, 0, [], catalog, 516 );
	const drawn = [];
	info.drawIcon(
		( r, color, texture ) => drawn.push( [ color[3], texture.slice( texture.lastIndexOf( "/" ) + 1 ) ] ),
		[ 0, 0, 32, 32 ],
		() => true
	);
	assert.deepEqual( drawn, [ [ 1, "qstinfoic_1.texture" ], [ 1, "qstinfoic_2.texture" ] ] );
	// Click: window open, icon hidden, rows kept.
	info.openWindow();
	assert.equal( info.windowOpen(), true );
	assert.equal( info.iconVisible(), false );
	assert.deepEqual( info.entries().map( e => e.id ), [ 101, 103 ] );
	// Close: the notice is retired until the next gain.
	info.closeWindow();
	assert.equal( info.windowOpen(), false );
	assert.equal( info.iconVisible(), false );
	// The next gain re-arms the notice.
	info.observe( 11, 0, [], catalog, 1000 );
	assert.equal( info.iconVisible(), true );
	assert.deepEqual( info.entries().map( e => e.id ), [ 104 ] );
});

/*
================
the icon never vanishes

BR-261216-2300-389D: the port swapped the two images every 500 ms and
demanded only the drawn one, so the UI cache evicted the other and the
icon vanished at each swap. Native keeps the base and fades the overlay
over it; both images stay demanded while the icon shows, and the base
draws at every pulse phase, the overlay only once it has loaded.
================
*/
test("while the quest icon shows, both images are demanded and the base always draws", () => {
	const info = createQuestInfo(),
		demanded = () => {
			const paths = [];
			info.demandIcons( paths );
			return paths.map( p => p.slice( p.lastIndexOf( "/" ) + 1 ) );
		};
	info.observe( 9, 0, [], catalog, 0 );
	assert.deepEqual( demanded(), [] );
	info.observe( 10, 0, [], catalog, 16 );
	for ( const now of [ 16, 500, 1000, 1500 ] ) {
		info.observe( 10, 0, [], catalog, now );
		assert.deepEqual( demanded(), [ "qstinfoic_1.texture", "qstinfoic_2.texture" ], "at " + now );
		const drawn = [];
		info.drawIcon( ( r, color, texture ) => drawn.push( texture ), [ 0, 0, 32, 32 ], () => false );
		assert.deepEqual(
			drawn.map( t => t.slice( t.lastIndexOf( "/" ) + 1 ) ),
			[ "qstinfoic_1.texture" ],
			"at " + now
		);
	}
	info.openWindow();
	assert.deepEqual( demanded(), [] );
});

test("a gain with no new quests shows nothing, and a level drop never shows the icon", () => {
	const info = createQuestInfo();
	info.observe( 10, 0, [], catalog, 0 );
	info.observe( 12, 0, [], catalog, 16 );
	assert.equal( info.iconVisible(), false );
	info.observe( 10, 0, [], catalog, 32 );
	assert.equal( info.iconVisible(), false );
});

test("a gain before the catalog loads settles on the first observe that brings it", () => {
	const info = createQuestInfo();
	info.observe( 9, 0, [], catalog, 0 );
	info.observe( 10, 0, [], undefined, 16 );
	assert.equal( info.iconVisible(), false );
	info.observe( 10, 0, [], catalog, 32 );
	assert.equal( info.iconVisible(), true );
	assert.deepEqual( info.entries().map( e => e.id ), [ 101, 103 ] );
});

test("held quests are left out of the notice", () => {
	const info = createQuestInfo();
	info.observe( 9, 0, [], catalog, 0 );
	info.observe( 10, 0, [ 101, 103 ], catalog, 16 );
	assert.equal( info.iconVisible(), false );
});

test("reset forgets the baseline so re-entry starts clean", () => {
	const info = createQuestInfo();
	info.observe( 9, 0, [], catalog, 0 );
	info.observe( 10, 0, [], catalog, 16 );
	assert.equal( info.iconVisible(), true );
	info.reset();
	assert.equal( info.iconVisible(), false );
	info.observe( 10, 0, [], catalog, 32 );
	assert.equal( info.iconVisible(), false );
});

/*
================
armedQuestFixture

A UI fixture whose served quest table carries one extra level-11 quest
with the given texts, stepped from level 10 to 11 until the gain arms
the quest icon. Returns the fixture, its step and the armed scene.
================
*/
function armedQuestFixture( texts = {}, extra = 0 ) {
	const served = readPublishedAssetJsonSync( "/assets/data/questData.json" );
	for ( let i = 0; i <= extra; i++ ) {
		served.rows.push( `${999001 + i}\t11\tSN_Q999\tSN_R999\tSN_B999\tSN_NN999\tSN_NC999` );
		served.countryBytes.push( 3 );
		served.giveupWarnBytes.push( 0 );
		served.progressClearBytes.push( 0 );
	}
	Object.assign( served.textEntries, {
		SN_Q999: "Name",
		SN_R999: "Reward",
		SN_B999: "Body",
		SN_NN999: "The NPC",
		SN_NC999: "The condition",
		...texts
	} );
	const f = uiFixture(
		() => {},
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		{},
		{ "/assets/data/questData.json": new TextEncoder().encode( JSON.stringify( served ) ) }
	);
	f.state.entities = f.state.entities.map( e => ({ ...e, countryByte9c: 0 }) );
	const step = ( level, now ) => {
		f.state.gameplay = { ...f.state.gameplay, progression: { level, masteries: [] } };
		return f.ui.step( f.state, now );
	};
	for ( let i = 0; i < 80; i++ ) step( 10, 1000 + i * 100 );
	let scene;
	for ( let i = 0; i < 40 && !scene; i++ ) {
		step( 11, 10000 + i * 100 );
		const candidate = f.scenes.at( -1 );
		if ( candidate?.quads.some( q => q.texture?.includes( "qstinfoic_" ) ) ) scene = candidate;
	}
	return { f, step, scene };
}

/*
================
quest icon paint order

Native creates the guide as its own window and brings it to front
(69CCA0), so the minimap plate under its spot (w-0x57, 0xB3) never
covers it. The port draws the icon with the frame's topmost group:
in a rendered frame its quad comes after the minimap plate's, and no
panel quad paints after it (glyph quads of a tooltip may).
================
*/
test("the armed quest icon paints in the topmost group, after the minimap plate", () => {
	const { scene } = armedQuestFixture();
	assert.ok( scene, "the level gain never armed the quest icon" );
	const quads = scene.quads,
		iconIndex = quads.findIndex( q => q.texture?.includes( "qstinfoic_" ) ),
		plateIndex = quads.findIndex( q => q.texture?.endsWith( "/minimap/mm_window.texture" ) );
	assert.ok( plateIndex >= 0, "the minimap plate is not in the frame" );
	assert.ok( iconIndex > plateIndex, "the quest icon paints under the minimap plate" );
	const covered = quads.slice( iconIndex + 1 ).find( q => q.texture && q.texture !== fontAtlas.image );
	assert.ok( !covered, "a panel quad paints after the quest icon: " + covered?.texture );
});

/*
================
quest-chain text clip

Port-only (owner decision on #2806, on by default): the native statics
draw one unbounded line (62E240), sized for the Korean names, so the
English NPC names ran past the window's right border. The title, NPC
and condition are now cut at their control's edge: no glyph ink of the
open window reaches past its right border.
================
*/
test("a long quest-chain title, NPC and condition stay inside the window (#2806)", () => {
	const long = "Yeosun, shopgirl of haberdashery in Donwhang, far past the window border";
	const { f, step, scene } = armedQuestFixture( { SN_Q999: long, SN_NN999: long, SN_NC999: long } );
	try {
		assert.ok( scene, "the level gain never armed the quest icon" );
		f.ui.event( { kind: "activate", id: "quest-info-icon" } );
		let product, drawn;
		for ( let i = 0; i < 4; i++ ) {
			product = step( 11, 20000 + i * 100 ) ?? product;
			drawn = f.scenes.at( -1 );
		}
		const plate = defined( product?.controls.find( c => c.id === "quest-info-drag" ), "quest info window" ).rect;
		const [left, top, width, height] = plate;
		const glyphs = defined( drawn ).quads.filter( q =>
			q.texture === fontAtlas.image && q.rect[0] >= left && q.rect[0] < left + width && q.rect[1] >= top &&
			q.rect[1] < top + height
		);
		assert.ok( glyphs.length > 0, "the open window drew no text" );
		for ( const quad of glyphs ) {
			const inkRight = Math.min( quad.rect[0] + quad.rect[2], quad.clip[0] + quad.clip[2] );
			assert.ok(
				inkRight <= left + width,
				`text ink reaches x=${inkRight}, past the window edge ${left + width}`
			);
		}
	} finally {
		f.dispose();
	}
});

/*
================
quest info frame

CIFQuestInfo is a main frame on mframe_wnd_ (ginterface GDR_QUESTINFO):
its ring is the window's edges and its plate the background. The port
drew only ifquestinfo.txt, whose one node is the scroll manager, so the
slot plates floated over the world with no edge or background. The open
window now draws the mframe_wnd_ ring around its whole rect, and a
divider tile under each shown row but the last.
================
*/
test("the open quest info window draws its main frame and the row dividers", () => {
	const { f, step, scene } = armedQuestFixture();
	try {
		assert.ok( scene, "the level gain never armed the quest icon" );
		f.ui.event( { kind: "activate", id: "quest-info-icon" } );
		let product, drawn;
		for ( let i = 0; i < 4; i++ ) {
			product = step( 11, 20000 + i * 100 ) ?? product;
			drawn = f.scenes.at( -1 );
		}
		const [left, top, width, height] = defined(
			product?.controls.find( c => c.id === "quest-info-drag" ),
			"quest info window"
		).rect;
		const ring = defined( drawn ).quads.filter( q => q.texture?.includes( "/frame/mframe_wnd_" ) );
		assert.ok( ring.length > 0, "the open window drew no main frame" );
		const ringLeft = Math.min( ...ring.map( q => q.rect[0] ) ),
			ringTop = Math.min( ...ring.map( q => q.rect[1] ) ),
			ringRight = Math.max( ...ring.map( q => q.rect[0] + q.rect[2] ) ),
			ringBottom = Math.max( ...ring.map( q => q.rect[1] + q.rect[3] ) );
		assert.deepEqual( [ ringLeft, ringTop, ringRight, ringBottom ], [ left, top, left + width, top + height ] );
		const rows = Math.round( (height - 0x8e) / 0x63 ) + 1,
			dividers = drawn.quads.filter( q => q.texture?.endsWith( "/bg_tile/com_bg_tile_a.texture" ) );
		assert.equal( new Set( dividers.map( q => q.rect[1] ) ).size, rows - 1 );
	} finally {
		f.dispose();
	}
});

/*
================
quest info close reachable

A player could not close the window (BR-261118-0922-7648): a control
stacks by its order in the published list (the platform's z-index), and
the window's drag surface, pushed after the frame, covered the close
button. The close control must stack above every control under it, and
activating it closes the window.
================
*/
test("the quest info close button sits above the window surface and closes it", () => {
	const { f, step, scene } = armedQuestFixture();
	try {
		assert.ok( scene, "the level gain never armed the quest icon" );
		f.ui.event( { kind: "activate", id: "quest-info-icon" } );
		let product;
		for ( let i = 0; i < 4; i++ ) product = step( 11, 20000 + i * 100 ) ?? product;
		const controls = defined( product, "no publication" ).controls,
			closeIndex = controls.findIndex( c => c.id === "quest-info-close" ),
			close = defined( controls[closeIndex], "quest info close" ),
			[cx, cy] = [ close.rect[0] + close.rect[2] / 2, close.rect[1] + close.rect[3] / 2 ],
			inside = r => cx >= r[0] && cx < r[0] + r[2] && cy >= r[1] && cy < r[1] + r[3],
			above = controls.slice( closeIndex + 1 ).filter( c => inside( c.rect ) ).map( c => c.id );
		assert.deepEqual( above, [], "controls cover the close button's centre" );
		f.ui.event( { kind: "activate", id: "quest-info-close" } );
		let after;
		for ( let i = 0; i < 4; i++ ) after = step( 11, 21000 + i * 100 ) ?? after;
		assert.ok( !defined( after, "no publication after close" ).controls.some( c => c.id === "quest-info-drag" ) );
	} finally {
		f.dispose();
	}
});

/*
================
quest condition wrap

Port-only (Experimental "Fit window labels", on by default): a link
condition wider than the 200-pixel condition field (x 66 in the 280
plate) read "Available Once. Link (2nd bett" cut at the field's edge.
It now wraps onto two lines inside the field's columns, so every word
shows and no ink passes the field's right edge.
================
*/
test( "a long link condition wraps onto two lines inside its field", { skip: nativeFontLayoutSkip() }, () => {
	const condition = "Available Once. Link (2nd betting (Mamoje))";
	const { f, step, scene } = armedQuestFixture( { SN_NC999: condition, SN_Q999: "Q", SN_NN999: "N" } );
	try {
		assert.ok( scene, "the level gain never armed the quest icon" );
		f.ui.event( { kind: "activate", id: "quest-info-icon" } );
		let product, drawn;
		for ( let i = 0; i < 4; i++ ) {
			product = step( 11, 20000 + i * 100 ) ?? product;
			drawn = f.scenes.at( -1 );
		}
		const [left, top] = defined( product?.controls.find( c => c.id === "quest-info-drag" ), "quest info window" )
			.rect;
		// The fixture's player is country 0, so the walk shows quest 56 and
		// the fixture row (country 3, both): the fixture is the second and
		// last slot. Its condition field: scroll manager x 9 + field x 66,
		// 200 wide, in the slot's lower band.
		const fieldLeft = left + 9 + 66, fieldRight = fieldLeft + 200;
		const inField = defined( drawn ).quads.filter( q =>
			q.texture === fontAtlas.image && q.rect[0] >= fieldLeft && q.rect[0] < fieldRight && q.rect[1] > top
		);
		const lastY = Math.max( ...inField.map( q => q.rect[1] ) ),
			shown = inField.filter( q => q.rect[1] > lastY - 20 );
		// Every character is drawn but the one space the break consumes, the
		// text stands taller than one 13-pixel line, and no ink passes the
		// field's right edge (the old cut drew one clipped line).
		assert.equal( shown.length, condition.length - 1 );
		const span = Math.max( ...shown.map( q => q.rect[1] + q.rect[3] ) ) -
			Math.min( ...shown.map( q => q.rect[1] ) );
		assert.ok( span > 13, `the condition stands ${span} pixels tall: one line` );
		for ( const q of shown ) {
			assert.ok(
				Math.min( q.rect[0] + q.rect[2], q.clip[0] + q.clip[2] ) <= fieldRight,
				"condition ink past its field"
			);
			assert.ok( q.rect[0] + q.rect[2] <= q.clip[0] + q.clip[2], "a condition glyph is cut" );
		}
	} finally {
		f.dispose();
	}
} );

test("flexible child: Quest Info title moves the frame and leaves close clickable", t => {
	const { f, step, scene } = armedQuestFixture();
	t.after( () => f.dispose() );
	assert.ok( scene );
	f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: true } } );
	f.ui.event( { kind: "activate", id: "quest-info-icon" } );
	const get = ( id ) => defined( f.presented()?.controls.find( c => c.id === id ) ).rect;
	step( 11, 20000 );
	const [x, y] = get( "quest-info-drag" );
	const [cx, cy] = get( "quest-info-close" );
	const top = ( x, y ) => topmostControlAt( defined( f.presented() ).controls, x, y )?.id;
	assert.equal( top( x + 50, y + 9 ), "quest-info-drag" );
	f.ui.event( { kind: "drag", id: "quest-info-drag", dx: 41, dy: -27 } );
	step( 11, 20100 );
	assert.deepEqual( get( "quest-info-close" ).slice( 0, 2 ), [ cx + 41, cy - 27 ] );
	assert.equal( top( cx + 49, cy - 19 ), "quest-info-close" );
	assert.equal( f.ui.blocks( x + 2, y + 2 ), false );
});

/*
================
quest info caption and scroll

CIFQuestInfo_OnCreate (62D1C0) captions the window UIIT_STT_QUEST_REPORT,
which the port left blank. Most level gains open more than three quests
(13 at level 35, 18 at 90), and the port showed only the first three with
an empty column where native's list scroll sits: 6F3620 puts it 16 wide
at the list's right edge, and 6F3C30 shows it only past three rows. Its
arrows, the wheel over the list and the thumb move the list a row at a
time, clamped to the last three.
================
*/
test("the quest list scrolls past three quests and hides its scroll at three or fewer", () => {
	const many = Object.fromEntries( [ 201, 202, 203, 204, 205 ].map( id => [ id, record( 20, 3, "Q" + id ) ] ) );
	const info = createQuestInfo(), shown = () => info.shownEntries( 3 ).map( e => e.id );
	info.observe( 19, 0, [], many, 0 );
	info.observe( 20, 0, [], many, 16 );
	info.openWindow();
	const bar = info.scrollbar( 100, 50, () => [ 16, 16 ], [ 0, 0, 1000, 1000 ], null, null );
	const ids = bar.controls.map( c => c.id );
	for (
		const id of [ "quest-info-list", "quest-info-scroll-up", "quest-info-scroll-down", "quest-info-scroll-thumb" ]
	) {
		assert.ok( ids.includes( id ), id + " missing" );
	}
	const thumb = defined( bar.controls.find( c => c.id === "quest-info-scroll-thumb" ), "thumb" ).rect;
	assert.deepEqual( thumb.slice( 0, 3 ), [ 100 + 0x12a - 16, 50 + 16, 16 ] );
	assert.deepEqual( shown(), [ 201, 202, 203 ] );
	info.press( "quest-info-scroll-down" );
	assert.deepEqual( shown(), [ 202, 203, 204 ] );
	for ( let i = 0; i < 5; i++ ) info.press( "quest-info-scroll-down" );
	assert.deepEqual( shown(), [ 203, 204, 205 ] );
	info.press( "quest-info-scroll-up" );
	assert.deepEqual( shown(), [ 202, 203, 204 ] );
	// The wheel over the list moves it; elsewhere it is not the list's.
	assert.equal( info.pointer( { kind: "scroll", x: 5, y: 5, delta: -1 }, bar.controls ), false );
	assert.equal( info.pointer( { kind: "scroll", x: 120, y: 80, delta: -1 }, bar.controls ), true );
	assert.deepEqual( shown(), [ 201, 202, 203 ] );
	// The whole travel takes the thumb from the first row to the last.
	assert.equal( info.pointer( { kind: "drag", id: "quest-info-scroll-thumb", dx: 0, dy: 0x126 - 48 }, [] ), true );
	assert.deepEqual( shown(), [ 203, 204, 205 ] );
	info.pointer( { kind: "drag-end", id: "quest-info-scroll-thumb", x: 0, y: 0 }, [] );
	// Reopening on the next gain starts from the top.
	info.closeWindow();
	assert.deepEqual( info.scrollbar( 0, 0, () => [ 16, 16 ], [ 0, 0, 1, 1 ], null, null ).controls, [] );
	const three = createQuestInfo();
	three.observe( 9, 0, [], catalog, 0 );
	three.observe( 10, 0, [], catalog, 16 );
	three.openWindow();
	assert.deepEqual( three.scrollbar( 0, 0, () => [ 16, 16 ], [ 0, 0, 1, 1 ], null, null ).controls, [] );
});

test("the open quest info window is captioned and scrolls its quests", () => {
	const { f, step, scene } = armedQuestFixture( {}, 3 );
	try {
		assert.ok( scene, "the level gain never armed the quest icon" );
		f.ui.event( { kind: "activate", id: "quest-info-icon" } );
		let product, drawn;
		const settle = at => {
			for ( let i = 0; i < 4; i++ ) {
				product = step( 11, at + i * 100 ) ?? product;
				drawn = f.scenes.at( -1 );
			}
		};
		settle( 20000 );
		const [left, top, width] = defined( product?.controls.find( c => c.id === "quest-info-drag" ), "window" ).rect;
		const caption = defined( drawn ).quads.filter( q =>
			q.texture === fontAtlas.image && q.rect[0] >= left && q.rect[0] < left + width && q.rect[1] >= top &&
			q.rect[1] < top + 0x18
		);
		assert.ok( caption.length > 0, "the window's title bar has no caption" );
		const thumbAt = () =>
			defined( product.controls.find( c => c.id === "quest-info-scroll-thumb" ), "thumb" ).rect[1];
		const before = thumbAt();
		f.ui.event( { kind: "activate", id: "quest-info-scroll-down" } );
		settle( 21000 );
		assert.ok( thumbAt() > before, "the down arrow did not move the list" );
	} finally {
		f.dispose();
	}
});
