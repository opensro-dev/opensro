/*
===========================================================================

quest-page.test.mjs - the original quest page on a build without the later list

The later client's quest list needs layouts that only its import publishes. On
a build from a plain v1.150 client the Quests window is the original page of
the main popup (#7181). The fixture serves those layouts as absent, so the
tests hold on either build.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { defined } from "../helpers/defined.mjs";
import { fontAtlas, uiFixture } from "../helpers/ui-fixture.mjs";

const LATER_LAYOUTS = [ "questlist", "questminilist" ].map( name => `/assets/data/res-ui-v1696/${name}.json` );
const SETTLE_STEPS = 20;
const MENU = "hud-menu";
const BAG_TAB = "select-window:Inventory";
const STEP_MS = 100;
// The rows the page shows at once.
const PAGE_ROWS = 12;
const ROW_PITCH = 27;
const QUEST = 2;
const OTHER_QUEST = 3;
const OBJECTIVES = 2;
const UNDER_WAY = 1;
const QUEST_ART = "/assets/images/Media_extracted/interface/quest/";
const RED_BAR = QUEST_ART + "qst_colorbar_red.texture";
const MARK_ART = QUEST_ART + "qst_subjectwindo_select.texture";
const OBJECTIVE_ART = QUEST_ART + "qst_detailwindo.texture";
const EMPTY_ART = QUEST_ART + "qst_blankwindo.texture";
const RED_TYPE = 2;
const LEVELS_UNDER = 10;
const OPEN_STATUS = readPublishedAssetJsonSync( "/assets/text/textuisystem.en.json" ).entries.UIIT_STT_QUEST_ING;
// The published quests: a row opens with the quest's id and level.
const PUBLISHED = readPublishedAssetJsonSync( "/assets/data/questData.json" ).rows.map( row => {
	const [refId, level] = row.split( "\t" ).map( Number );
	return { refId, level };
} );

/*
================
quest
================
*/
function quest( refId, u09 = 0 ) {
	return {
		refId,
		u08: OBJECTIVES << 4 | 1,
		u09,
		u10: UNDER_WAY,
		flags: 0,
		targetIds: [],
		contents: Array.from( { length: OBJECTIVES }, () => ({
			tag: 1,
			kind: 1,
			description: "Done",
			objectiveSentinel: false,
			objectiveValues: [ 1 ]
		}) )
	};
}

/*
================
questPage

The production HUD with the Quests window open over the given quests.
================
*/
function questPage( t, quests, level = 1 ) {
	const absent = Object.fromEntries( LATER_LAYOUTS.map( path => [ path, { absent: true } ] ) );
	const f = uiFixture(
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		absent
	);
	t.after( () => f.dispose() );
	f.state.gameplay.progression = { ...f.state.gameplay.progression, level };
	let now = 0, view;
	const hud = {
		f,
		draw( next = quests ) {
			f.state.gameplay = { ...f.state.gameplay, quests: next };
			for ( let i = 0; i < SETTLE_STEPS; i++ ) view = f.ui.step( f.state, now += STEP_MS ) ?? view;
			return defined( view );
		},
		press( id ) {
			f.ui.event( { kind: "activate", id } );
			return hud.draw();
		},
		control: id => defined( view ).controls.find( control => control.id === id ),
		glyphs: () => f.scenes.at( -1 ).quads.filter( quad => quad.texture === fontAtlas.image ),
		art: path => f.scenes.at( -1 ).quads.filter( quad => quad.texture === path ).length
	};
	hud.draw();
	hud.press( "open-window:Quests" );
	return hud;
}

test("the page opens with a row per quest, and the missing layouts are no error", t => {
	const hud = questPage( t, [ quest( QUEST, RED_TYPE ), quest( OTHER_QUEST ) ] );
	for ( const refId of [ QUEST, OTHER_QUEST ] ) {
		assert.ok( hud.control( `quest-page-track:${refId}` ), "the title bar" );
		assert.ok( hud.control( `quest-page-fold:${refId}` ), "the arrow" );
		assert.ok( hud.control( `quest-list-content:${refId}` ), "the details button" );
	}
	assert.equal( hud.art( RED_BAR ), 1, "the quest's type colours its bar" );
	assert.equal( hud.art( EMPTY_ART ), PAGE_ROWS - 2 );
	assert.equal( hud.f.ui.stats().error, null );
});

test("the arrow unfolds a quest's objectives and folds them again", t => {
	const hud = questPage( t, [ quest( QUEST ) ] );
	assert.equal( hud.art( OBJECTIVE_ART ), 0 );
	hud.press( `quest-page-fold:${QUEST}` );
	assert.equal( hud.art( OBJECTIVE_ART ), OBJECTIVES );
	hud.press( `quest-page-fold:${QUEST}` );
	assert.equal( hud.art( OBJECTIVE_ART ), 0 );
});

test("an objective's status ends before the scroll bar", t => {
	const open = quest( QUEST );
	open.contents.forEach( content => Object.assign( content, { objectiveSentinel: true, objectiveValues: [] } ) );
	const hud = questPage( t, [ open ] );
	hud.press( `quest-page-fold:${QUEST}` );
	const title = defined( hud.control( `quest-page-track:${QUEST}` ) ).rect;
	const bar = defined( hud.control( "quest-scroll-up" ) ).rect;
	const top = title[1] + title[3], bottom = top + OBJECTIVES * ROW_PITCH;
	const status = hud.glyphs().filter( ( { rect: [x, y] } ) => x > title[0] + title[2] && y > top && y < bottom );
	// A fitted status can change face and wrap, dropping the space between lines.
	const shown = Object.keys( fontAtlas.fonts ).some( face =>
		hud.f.hasText( OPEN_STATUS, face ) || hud.f.hasText( OPEN_STATUS.replaceAll( " ", "" ), face )
	);
	assert.ok( shown, "the open status is drawn" );
	assert.ok( status.length > 0 );
	for ( const { rect } of status ) assert.ok( rect[0] + rect[2] <= bar[0], `a letter ends at ${rect[0] + rect[2]}` );
});

test("one quest is marked at a time, a second click clears it, and so does its end", t => {
	const hud = questPage( t, [ quest( QUEST ), quest( OTHER_QUEST ) ] );
	const marked = () => [ QUEST, OTHER_QUEST ].filter( refId => hud.control( `quest-page-track:${refId}` )?.selected );
	assert.deepEqual( marked(), [] );
	hud.press( `quest-page-track:${QUEST}` );
	assert.deepEqual( marked(), [ QUEST ] );
	assert.equal( hud.art( MARK_ART ), 1 );
	hud.press( `quest-page-track:${OTHER_QUEST}` );
	assert.deepEqual( marked(), [ OTHER_QUEST ] );
	hud.press( `quest-page-track:${OTHER_QUEST}` );
	assert.deepEqual( marked(), [] );
	hud.press( `quest-page-track:${QUEST}` );
	hud.draw( [ quest( OTHER_QUEST ) ] );
	hud.draw( [ quest( QUEST ), quest( OTHER_QUEST ) ] );
	assert.deepEqual( marked(), [], "a quest taken again starts unmarked" );
});

test("the details button opens the quest and is coloured by the player's level", t => {
	const { refId, level } = defined( PUBLISHED.find( row => row.level > 1 ) );
	const faces = [ [ level, "" ], [ level + LEVELS_UNDER, "blue" ], [ level - 1, "red" ] ];
	for ( const [playerLevel, face] of faces ) {
		const hud = questPage( t, [ quest( refId ) ], playerLevel );
		assert.equal( hud.art( `${QUEST_ART}qst_contentview${face}_button.texture` ), 1, `level ${playerLevel}` );
	}
	const hud = questPage( t, [ quest( QUEST ) ] );
	hud.press( `quest-list-content:${QUEST}` );
	assert.ok( hud.control( "quest-details-close" ) );
});

test("the wheel, the arrows and the thumb scroll a long page and stop at its ends", t => {
	const quests = PUBLISHED.slice( 0, PAGE_ROWS + 3 ).map( ( { refId } ) => quest( refId ) );
	const hud = questPage( t, quests );
	const top = () => quests.findIndex( ( { refId } ) => hud.control( `quest-page-track:${refId}` ) );
	const [x, y] = defined( hud.control( `quest-page-track:${quests[0]?.refId}` ) ).rect;
	const wheel = delta => {
		hud.f.ui.event( { kind: "scroll", x, y, delta } );
		hud.draw();
	};
	wheel( 1 );
	assert.equal( top(), 1 );
	hud.press( "quest-scroll-down" );
	assert.equal( top(), 2 );
	for ( let i = 0; i < quests.length; i++ ) wheel( 1 );
	assert.equal( top(), quests.length - PAGE_ROWS, "the last row is the end" );
	hud.f.ui.event( { kind: "drag", id: "quest-scroll-thumb", dx: 0, dy: -1000 } );
	hud.draw();
	assert.equal( top(), 0, "the thumb goes back to the first row" );
});

test("the Menu button closes the original page and opens it again", t => {
	const hud = questPage( t, [ quest( QUEST ) ] );
	hud.press( MENU );
	assert.equal( hud.f.ui.stats().panel, "" );
	hud.press( MENU );
	assert.equal( hud.f.ui.stats().panel, "Quests" );
	assert.ok( hud.control( BAG_TAB ), "the page has the popup's tabs" );
});
