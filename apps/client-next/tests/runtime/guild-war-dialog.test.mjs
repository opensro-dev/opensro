/*
===========================================================================

guild-war-dialog.test.mjs - the guild war's request, answer and result boxes

The boxes run with painters that only note what they are asked to draw. The
request shows what is chosen and its open list. The confirmation and the
answer read the same terms back. An offer takes precedence over a request,
and nobody accepts a stake above the gold they carry.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { defined } from "../helpers/defined.mjs";
import { layout, node, painted } from "../helpers/noted-paint.mjs";
const { drawGuildWarDialog, drawGuildWarResult, surrenderQuestion } = await import(
	"../../src/engine/runtime/ui/hud/guild-war-dialog.ts"
);
const { createGuildWarHud } = await import( "../../src/engine/runtime/ui/hud/guild-war-hud.ts" );
const { packWarPeriod, warPeriodParts, warScoreLimits, WAR_UNLIMITED } = await import(
	"../../src/engine/foundation/gameplay/guild-war.ts"
);
const { WAR_DAYS, WAR_HOURS, WAR_MINUTES, WAR_SCORE, warList } = await import(
	"../../src/engine/foundation/ui/guild-war-list.ts"
);

const REQUEST_IDS = [ 5, 6, 10, 23, 24, 25, 26, 28, 29, 30, 31, 32, 40, 55, 56 ];
const TERMS_IDS = [ 5, 6, 10, 11, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 40 ];
const QUESTION = 10, SCORE = 31, PERIOD = 32, STAKE = 40;
const UNLIMITED = "UIIT_CTL_GUILDWAR_UNLIMITED";
// The closed selectors are twenty high.
const words = id => id === QUESTION ? { text: "War with %s?" } : {};
const terms = ids => layout( ...ids.map( id => node( id, { rect: [ id, 0, 100, 20 ], ...words( id ) } ) ) );
const WINDOWS = {
	ifguildwarrequest: terms( REQUEST_IDS ),
	ifguildwarconfirm: terms( TERMS_IDS ),
	ifguildwaragree: terms( TERMS_IDS )
};
const OFFER = { name: "Blue", mode: 0, period: packWarPeriod( 3, 5, 2 ), scoreIndex: 2, stake: 1200 };
const MASTER = /** @type {any} */ ({
	localName: "Master",
	guild: { name: "Holders", members: [ { name: "Master", grade: 0 } ] }
});

/*
================
request

A war request after the master's clicks.
================
*/
function request( ...clicks ) {
	const hud = createGuildWarHud();
	for ( const id of [ "war-declare", ...clicks ] ) hud.command( id, MASTER );
	return hud;
}

/*
================
box
================
*/
function box( hud, more = {} ) {
	/** @type {any[]} */ const edits = [];
	const shown = painted( ( frame, draw ) =>
		drawGuildWarDialog( frame, draw, {
			root: /** @type {any} */ (node( 1 )),
			windows: WINDOWS,
			war: hud.state(),
			invite: undefined,
			gold: 5000,
			edit: spec => edits.push( spec ),
			...more
		} )
	);
	const answers = shown.calls.authoredLabeledButton;
	return {
		...shown,
		edits,
		page: shown.calls.nativePage[0].layout,
		window: shown.calls.nativeFrame[0],
		answer: id => defined( answers.find( b => b.id === id ) ),
		values: shown.frame.controls.filter( c => c.id.startsWith( "war-choice:" ) )
	};
}

test("the request shows what is chosen", () => {
	const hud = request( "war-combo:26", "war-choice:3" );
	hud.type( "war-name", "Blue", 0 );
	const shown = box( hud );
	assert.equal( shown.page, WINDOWS.ifguildwarrequest );
	assert.deepEqual( shown.calls.comboBox.map( c => [ c.id, c.value ] ), [
		[ "war-combo:23", String( warScoreLimits()[2] ) ],
		[ "war-combo:24", "1 PARAM_DAY" ],
		[ "war-combo:25", "0 UIIT_STT_HOUR" ],
		[ "war-combo:26", "30 UIIT_STT_MINUTE" ]
	] );
	assert.deepEqual( shown.edits.map( e => [ e.id, e.value, e.maxLength ] ), [ [ "war-name", "Blue", 12 ] ] );
	assert.equal( shown.calls.authoredButton[0].id, "war-money-open" );
	assert.equal( shown.values.length, 0 );
	assert.ok( !shown.answer( "war-confirm" ).disabled );
});

test("the request shows its stake and needs a length", () => {
	const hud = request( "war-money-open" );
	hud.type( "war-money", "750", 5000 );
	hud.command( "war-money-ok", MASTER );
	assert.equal( box( hud ).texts[STAKE], "750" );
	for ( const id of [ "war-combo:24", "war-choice:0" ] ) hud.command( id, MASTER );
	const shown = box( hud );
	assert.equal( shown.answer( "war-confirm" ).disabled, true );
	assert.ok( !shown.answer( "war-cancel" ).disabled );
});

test("the longest choice makes the whole war unlimited", () => {
	const shown = box( request( "war-combo:25", "war-choice:24" ) );
	assert.deepEqual( shown.calls.comboBox.slice( 1 ).map( c => c.value ), [ UNLIMITED, UNLIMITED, UNLIMITED ] );
});

test("the open score list shows every score without a scroll bar", () => {
	const shown = box( request( "war-combo:23" ) ), scores = warScoreLimits().slice( 1 ).map( String );
	assert.deepEqual( shown.values.map( c => c.label ), [ UNLIMITED, ...scores ] );
	assert.equal( shown.control( "war-combo-thumb" ), undefined );
	const [list] = shown.frame.blocks, last = defined( shown.values.at( -1 ) ).rect;
	assert.equal( last[1] + last[3], list[1] + list[3] );
	assert.equal( last[2], list[2] );
});

test("a time list scrolls from its offset and leaves room for its bar", () => {
	const hud = request( "war-combo:24" ), { count, visible } = warList( WAR_DAYS );
	assert.equal( box( hud ).values[0].id, "war-choice:0" );
	hud.scroll( "combo", 100, count, visible );
	const shown = box( hud ), last = defined( shown.values.at( -1 ) );
	assert.equal( shown.values.length, visible );
	assert.deepEqual( [ last.id, last.label ], [ "war-choice:31", UNLIMITED ] );
	const bar = defined( shown.control( "war-combo-thumb" ) ).rect;
	assert.equal( last.rect[0] + last.rect[2], bar[0] );
	assert.equal( shown.values[0].rect[1], shown.frame.blocks[0][1] );
});

test("the open list hangs under its own selector", () => {
	const left = [ WAR_SCORE, WAR_DAYS, WAR_HOURS, WAR_MINUTES ].map( selector => {
		const shown = box( request( "war-combo:" + selector ) );
		const closed = shown.calls.comboBox.find( c => c.id === "war-combo:" + selector ).r;
		assert.deepEqual( shown.frame.blocks[0].slice( 0, 2 ), [ closed[0], closed[1] + closed[3] ] );
		return closed[0];
	} );
	assert.equal( new Set( left ).size, 4 );
});

test("the confirmation reads the request back", () => {
	const hud = request( "war-combo:25", "war-choice:5" );
	hud.type( "war-name", "Blue", 0 );
	hud.command( "war-confirm", MASTER );
	assert.equal( hud.state().mode, "confirm" );
	const shown = box( hud );
	assert.equal( shown.page, WINDOWS.ifguildwarconfirm );
	assert.equal( shown.texts[QUESTION], "War with Blue?" );
	assert.equal( shown.texts[PERIOD], "1 PARAM_DAY 5 UIIT_STT_HOUR 0 UIIT_STT_MINUTE" );
	assert.equal( shown.window.closeId, "war-close" );
	assert.ok( !shown.answer( "war-confirm" ).disabled && !shown.answer( "war-cancel" ).disabled );
	assert.deepEqual( shown.calls.authoredChrome.map( c => c.node.id ), [ 23, 24, 25, 26 ] );
});

test("an offer takes precedence and shows its own terms", () => {
	const shown = box( request( "war-combo:23" ), { invite: OFFER } );
	assert.equal( shown.page, WINDOWS.ifguildwaragree );
	assert.equal( shown.texts[QUESTION], "War with Blue?" );
	assert.equal( shown.texts[SCORE], String( warScoreLimits()[2] ) );
	assert.equal( shown.texts[STAKE], "1200" );
	assert.equal( shown.texts[PERIOD], "3 PARAM_DAY 5 UIIT_STT_HOUR 20 UIIT_STT_MINUTE" );
	assert.equal( shown.window.closeId, "invite-close" );
	assert.ok( shown.answer( "invite-refuse" ) );
	assert.equal( shown.values.length, 0 );
	const unlimited = box( request(), { invite: { ...OFFER, period: WAR_UNLIMITED, scoreIndex: 0 } } );
	assert.deepEqual( [ unlimited.texts[SCORE], unlimited.texts[PERIOD] ], [ UNLIMITED, UNLIMITED ] );
});

test("an offer needs its stake in gold", () => {
	const refused = gold => box( request(), { invite: OFFER, gold } ).answer( "invite-accept" ).disabled;
	assert.deepEqual( [ 0, 1199, 1200, 9999 ].map( refused ), [ true, true, false, false ] );
});

test("a period comes back as it was packed", () => {
	assert.deepEqual( warPeriodParts( packWarPeriod( 30, 23, 5 ) ), { days: 30, hours: 23, minutes: 5 } );
	assert.deepEqual( warPeriodParts( packWarPeriod( 0, 1, 0 ) ), { days: 0, hours: 1, minutes: 0 } );
});

test("each list tells its values, rows and thumb travel", () => {
	assert.deepEqual( warList( WAR_SCORE ), { count: warScoreLimits().length, visible: 8, travel: 96 } );
	assert.deepEqual( [ WAR_DAYS, WAR_HOURS, WAR_MINUTES ].map( id => warList( id ).count ), [ 32, 25, 7 ] );
	assert.deepEqual( warList( 0 ), { count: 0, visible: 7, travel: 78 } );
});

test("every box stands in the middle of the screen", () => {
	const confirm = request();
	confirm.command( "war-confirm", MASTER );
	for ( const shown of [ box( request() ), box( confirm ), box( request(), { invite: OFFER } ) ] ) {
		const { node: frame, px, py } = shown.window, [, , width, height] = frame.rect;
		assert.deepEqual( [ px, py ], [ Math.floor( (1600 - width) / 2 ), Math.floor( (900 - height) / 2 ) ] );
	}
});

test("the surrender question names the enemy", () => {
	const copy = key => key.endsWith( "_01" ) ? "Give in to %s?" : key;
	const { question, yes, no } = /** @type {any} */ (surrenderQuestion( copy, "Blue" ));
	assert.equal( question.lines[0], "Give in to Blue?" );
	assert.deepEqual( [ yes, no ], [ "war-confirm", "war-cancel" ] );
});

test("the result has its second line only when there is one", () => {
	const lines = result => {
		const shown = painted( ( frame, draw ) => drawGuildWarResult( frame, draw, result ) );
		assert.equal( shown.calls.button[0].id, "war-result-close" );
		return shown.frame.quads.map( q => q.value );
	};
	const won = { sequence: 1, key: "%s lost", names: [ "Blue" ] };
	assert.deepEqual( lines( won ), [ "Blue lost" ] );
	assert.deepEqual( lines( { ...won, additionalKey: "Gold paid" } ), [ "Blue lost", "Gold paid" ] );
});
