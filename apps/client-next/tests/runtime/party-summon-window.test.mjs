/*
===========================================================================

party-summon-window.test.mjs - the leader's party summon window, drawn

The window runs with painters that only note what they are asked to draw. It
says who may be summoned and the entry limits, and with the later client's
layout it hands the same rows to that window.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { painted, PLACED } from "../helpers/noted-paint.mjs";
const { drawPartySummonWindow } = await import( "../../src/engine/runtime/ui/hud/party-summon-window.ts" );

const POSSIBLE = 2, IMPOSSIBLE = 3;
const WHITE = "white";
const GREEN = [ 0x02 / 255, 0xda / 255, 0x11 / 255, 1 ], GREY = [ 0x99 / 255, 0x99 / 255, 0x99 / 255, 1 ];
const COPY = { UIIT_STT_PARTY_SUMMON: "Allowed: 1-%d", UIIT_STT_PARTY_SUMMON_PERSONNEL: "Summoned: %d" };
const row = ( gid, eligibility, more = {} ) => ({ gid, eligibility, entered: false, remaining: 5, ...more });
const ROWS = [ row( 1, POSSIBLE ), row( 2, IMPOSSIBLE ), row( 3, POSSIBLE, { entered: true } ), row( 4, POSSIBLE ) ];
const MEMBERS = [ { id: 1, name: "Ann $&", level: 90 }, { id: 2, name: "Bob", level: 91 }, {
	id: 3,
	name: "Cy",
	level: 7
} ];

/*
================
opened

Draws the window. Returns its lines in their order, the noted calls and what
the later client's window was handed.
================
*/
function opened( { summon = {}, later = null } = {} ) {
	/** @type {any[]} */ const handed = [];
	const view = layout => ({ draw: ( _, input ) => handed.push( { layout, ...input } ) });
	const { calls, frame, control } = painted( ( at, paint ) => {
		at.white = WHITE;
		at.text.quads = ( value, rect, _, color, style ) => [ { value, rect, color, style } ];
		drawPartySummonWindow( at, paint, {
			summon: { answer: 1, allowed: 8, summoned: 2, limitSeconds: 605, rows: ROWS, ...summon },
			members: /** @type {any} */ (MEMBERS),
			copy: key => COPY[key] ?? key,
			later,
			views: /** @type {any} */ ({ view })
		} );
	} );
	return { calls, frame, control, handed, lines: frame.quads.map( q => q.value ) };
}

test("the window says who may be summoned and what the entry allows", () => {
	const { lines, calls } = opened();
	assert.deepEqual( lines, [
		"Allowed: 1-8",
		"Summoned: 2",
		"UIIT_STT_PARTY_SUMMON_LIMIT_TIME: 10:05",
		"UIIT_STT_PARTY_SUMMON_LIMIT_COUNT: 5",
		"UIIT_STT_PARTY_SUMMON_MEMBER_NAME",
		"UIIT_STT_PARTY_SUMMON_ENTRANCE",
		"Ann $&",
		"UIIT_CTL_PARTY_SUMMON_POSSILBE",
		"Bob",
		"UIIT_CTL_PARTY_SUMMON_IMPOSSILBE",
		"Cy",
		"UIIT_CTL_PARTY_SUMMON_POSSILBE",
		"4",
		"UIIT_CTL_PARTY_SUMMON_POSSILBE"
	] );
	assert.equal( calls.messageChrome[0][1], "UIIT_PAG_PARTY_SUMMON" );
	assert.deepEqual( calls.button.map( b => [ b.id, b.value, b.width ] ), [
		[ "party-summon", "UIIT_CTL_PARTY_SUMMON", 96 ],
		[ "party-summon-close", "UIIT_CTL_LETTER_WINDOWSCLOSE", 76 ]
	] );
});

test("no time limit is a dash, and an empty roster counts what is left", () => {
	const { lines } = opened( { summon: { limitSeconds: 0, rows: [] } } );
	assert.deepEqual( lines.slice( 2, 4 ), [
		"UIIT_STT_PARTY_SUMMON_LIMIT_TIME: -",
		"UIIT_STT_PARTY_SUMMON_LIMIT_COUNT: 6"
	] );
	assert.equal( opened( { summon: { summoned: 9, rows: [] } } ).lines[3], "UIIT_STT_PARTY_SUMMON_LIMIT_COUNT: 0" );
});

test("who may come is green, who is inside grey, the rest white", () => {
	const { frame } = opened();
	const states = frame.quads.slice( 6 ).filter( ( _, i ) => i % 2 );
	assert.deepEqual( states.map( q => q.color ), [ GREEN, WHITE, GREY, GREEN ] );
	const others = frame.quads.filter( q => !states.includes( q ) );
	assert.ok( others.every( q => q.color === WHITE ) );
	assert.ok( frame.quads.every( q => q.style.vAlign === 0 ) );
});

test("the window opens in the middle and its body takes the clicks", () => {
	const { calls, frame, control } = opened();
	assert.deepEqual( calls.windowOrigin[0].initial, [ 640, 337, 320, 226 ] );
	assert.deepEqual( frame.blocks, [ PLACED ] );
	assert.deepEqual( control( "party-summon-window-body" ).rect, PLACED );
	assert.equal( calls.endWindow[0], "party-summon" );
	const [x, y] = PLACED, first = frame.quads[0].rect;
	assert.deepEqual( [ first[0] - x, first[1] - y ], [ 12, 44 ], "its parts stand where it was placed" );
	const columns = frame.quads.slice( 4, 8 ).map( q => q.rect[0] );
	assert.deepEqual( columns.slice( 0, 2 ), columns.slice( 2 ), "a caption stands over its column" );
	assert.ok( columns[1] > columns[0] );
	const [summon, close] = calls.button;
	assert.deepEqual( [ summon.x - x, close.x - x ], [ 12, PLACED[2] - 88 ] );
	assert.deepEqual( [ summon.y - y, close.y - y ], [ PLACED[3] - 36, PLACED[3] - 36 ] );
});

test("the later client's window gets the same rows, at most eight, and a place of its own", () => {
	const later = /** @type {any} */ ({ root: { rect: [ 5, 6, 496, 320 ] } });
	const many = Array.from( { length: 9 }, ( _, i ) => row( i + 1, POSSIBLE ) );
	const { calls, handed, lines } = opened( { later } );
	const [{ layout, x, y, rows }] = handed;
	assert.equal( layout, later );
	assert.deepEqual( [ x, y ], PLACED.slice( 0, 2 ) );
	assert.deepEqual( rows[0], {
		name: "Ann $&",
		state: "UIIT_CTL_PARTY_SUMMON_POSSILBE",
		stateColor: GREEN,
		level: "90",
		limit: "10:05"
	} );
	assert.deepEqual( [ rows[3].name, rows[3].level ], [ "4", "" ], "someone who just left the party" );
	assert.deepEqual( lines, [], "nothing of the standard window" );
	assert.deepEqual( calls.windowOrigin[0].initial, [ 552, 290, 496, 320 ] );
	assert.notEqual( calls.windowOrigin[0].id, opened().calls.windowOrigin[0].id );
	assert.equal( calls.closeButton[0], "party-summon-close" );
	assert.equal( opened( { later, summon: { rows: many } } ).handed[0].rows.length, 8 );
});
