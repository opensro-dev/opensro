/*
===========================================================================

duel-arena-windows.test.mjs - what the PvP and Battle Arena windows ask for

Each window names its remembered place, its size and what it shows. The duel
queue reads the party: alone, a member, and the leader of two. The Kings board
falls back to the feed's single board. Every arena page keeps its own place.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
const { pvpKingsWindow, pvpQueueWindow } = await import( "../../src/engine/runtime/ui/hud/pvp-windows.ts" );
const { battleArenaWindow } = await import( "../../src/engine/runtime/ui/hud/battle-arena-window.ts" );

const FRAME = /** @type {any} */ ({ w: 1920, h: 1080, text: { run: value => ({ width: value.length * 6 }) } });
const ORIGIN = /** @type {const} */ ([ 0, 0 ]);
const NOW = 1_000_000;
const copy = key => key;
const RANKED = { rating: 1016, wins: 3, losses: 1, rank: 2 };
const FEED = /** @type {any} */ ({
	available: true,
	standings: [ RANKED, RANKED ],
	queue: null,
	match: null,
	leashForfeitAtMs: null,
	result: null
});

/*
================
queueShapes

The queue window's shapes for a player in this party.
================
*/
function queueShapes( social ) {
	const game = /** @type {any} */ ({ social });
	return pvpQueueWindow( FRAME, { feed: FEED, rankPages: { 1: 0, 2: 0 }, game, now: NOW, copy } ).view( ORIGIN );
}

/*
================
party
================
*/
function party( self, leader ) {
	return { self, leader, members: [ { id: 1, name: "One" }, { id: 2, name: "Two" } ] };
}

test("the duel windows open at their own place and size", () => {
	const queue = pvpQueueWindow( FRAME, { feed: null, rankPages: { 1: 0, 2: 0 }, game: null, now: NOW, copy } );
	assert.deepEqual( [ queue.name, queue.place, queue.size ], [ "PvP Queue", [ 606, 646 / 3 ], [ 708, 434 ] ] );
	const kings = pvpKingsWindow( FRAME, { feed: null, mode: 1, page: 0, copy } );
	assert.deepEqual( [ kings.name, kings.place, kings.size ], [ "PvP Kings", [ 700, 604 / 3 ], [ 520, 476 ] ] );
});

test("only the leader of two is offered the pair duel", () => {
	const alone = queueShapes( { self: 1, leader: 0, members: [] } );
	const member = queueShapes( party( 1, 2 ) ), leader = queueShapes( party( 1, 1 ) );
	assert.notDeepEqual( leader, member );
	assert.notDeepEqual( leader, alone );
	assert.deepEqual( queueShapes( undefined ), alone );
});

test("the Kings board shows the chosen mode's board, else the feed's only one", () => {
	const row = name => ({ rank: 1, name, level: 90, rating: 1200, wins: 5, losses: 0 });
	const board = name => ({ mode: 1, page: 0, pages: 1, total: 1, rows: [ row( name ) ], own: null });
	const shown = feed =>
		JSON.stringify(
			pvpKingsWindow( FRAME, { feed: { ...FEED, ...feed }, mode: 1, page: 0, copy } ).view( ORIGIN )
		);
	const both = shown( { boards: { 1: board( "Solo" ) }, board: board( "Only" ) } );
	assert.ok( both.includes( "Solo" ) && !both.includes( "Only" ) );
	assert.ok( shown( { board: board( "Only" ) } ).includes( "Only" ) );
});

test("every arena page remembers its own place", () => {
	const name = page => battleArenaWindow( FRAME, { state: /** @type {any} */ ({ page }), guild: null, copy } ).name;
	assert.deepEqual( [ null, "rule", "roster" ].map( name ), [
		"Battle Arena:rule",
		"Battle Arena:rule",
		"Battle Arena:roster"
	] );
});
