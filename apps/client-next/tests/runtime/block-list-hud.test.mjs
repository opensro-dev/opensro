/*
===========================================================================

block-list-hud.test.mjs - the Block List window's own state

What a click, a typed name and a wheel step do to the two lists, and what
each sends or saves.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";

const { BLOCK_LIST_ROWS, BLOCK_NAME_ID, createBlockListHud } = await import(
	"../../src/engine/runtime/ui/hud/block-list-hud.ts"
);
const { creationNameRules } = await import( "../../src/engine/foundation/ui/character-create.ts" );

const LISTED = 14;
const NAME_FILTER = "#ALLOW_ID_TABLE\t0x0061\t0x007A\nrude\t2\n";

/*
================
blockList

The window over fourteen names the server blocks for this character.
================
*/
function blockList(
	{ chat = {}, nameRules = creationNameRules( new TextEncoder().encode( NAME_FILTER ).buffer ) } = {}
) {
	/** @type {object[]} */
	const sent = [];
	/** @type {string[][]} */
	const saved = [];
	/** @type {string[]} */
	const lines = [];
	const disk = { full: false };
	const blocked = Array.from( { length: LISTED }, ( _, i ) => "player" + String.fromCharCode( 97 + i ) );
	const hud = createBlockListHud( {
		chat: () => /** @type {any} */ ({ blocked, blockPending: false, ...chat }),
		nameRules: () => nameRules ?? undefined,
		send: command => sent.push( command ),
		save: names => {
			if ( disk.full ) throw Error( "disk full" );
			saved.push( [ ...names ] );
		},
		notice: key => lines.push( key ),
		warn: text => lines.push( text )
	} );
	return { hud, sent, saved, lines, disk, blocked };
}

test("adding a name asks for it, sends it and gives the keyboard back", () => {
	const { hud, sent } = blockList();
	assert.deepEqual( hud.activate( "blocking-add" ), { focus: BLOCK_NAME_ID } );
	hud.edit( "someonewithalongname" );
	assert.equal( hud.state().input, "someonewithal" );
	assert.deepEqual( hud.activate( "blocking-ok" ), { focus: null } );
	assert.deepEqual( sent, [ { kind: "whisper-block", name: "someonewithal", blocked: true } ] );
	assert.equal( hud.state().question, null );
});

test("removing needs a selected name, and none while the server has not answered", () => {
	const { hud, sent } = blockList();
	hud.activate( "blocking-remove" );
	assert.equal( hud.state().question, null );
	hud.activate( "blocking-row:2" );
	hud.activate( "blocking-remove" );
	hud.edit( "ignored" );
	hud.activate( "blocking-ok" );
	assert.deepEqual( sent, [ { kind: "whisper-block", name: "playerc", blocked: false } ] );
	const waiting = blockList( { chat: { blockPending: true } } );
	waiting.hud.activate( "blocking-add" );
	assert.equal( waiting.hud.state().question, null );
	waiting.hud.activate( "blocking-tab:1" );
	waiting.hud.activate( "blocking-add" );
	assert.equal( waiting.hud.state().question, "add", "the browser's own list never waits" );
});

test("a refused name is named and not sent", () => {
	const { hud, sent, lines } = blockList();
	hud.activate( "blocking-add" );
	hud.edit( "veryrude" );
	hud.activate( "blocking-ok" );
	assert.deepEqual( sent, [] );
	assert.equal( lines.length, 1 );
	assert.equal( hud.state().question, null );
});

test("the all-chat list is saved in the browser, and a failed save keeps the question open", () => {
	const { hud, sent, saved, lines, disk } = blockList();
	hud.load( [ "noisy" ] );
	hud.activate( "blocking-tab:1" );
	hud.activate( "blocking-add" );
	hud.edit( "louder" );
	disk.full = true;
	assert.deepEqual( hud.activate( "blocking-ok" ), {} );
	assert.equal( hud.state().question, "add" );
	assert.match( lines[0], /disk full/ );
	disk.full = false;
	hud.activate( "blocking-ok" );
	hud.activate( "blocking-row:0" );
	hud.activate( "blocking-remove" );
	hud.activate( "blocking-ok" );
	assert.deepEqual( saved, [ [ "noisy", "louder" ], [] ] );
	assert.deepEqual( sent, [] );
});

test("the list stops at its last page, and a name that left it is not selected", () => {
	const { hud, blocked } = blockList();
	hud.activate( "blocking-row:0" );
	hud.scroll( LISTED );
	assert.equal( hud.page( BLOCK_LIST_ROWS ), LISTED - BLOCK_LIST_ROWS );
	assert.equal( hud.state().selected, "playera" );
	blocked.splice( 0, LISTED - 1 );
	assert.equal( hud.page( BLOCK_LIST_ROWS ), 0 );
	assert.equal( hud.state().selected, "" );
});

test("closing drops the question and the choice, and other windows' controls are not taken", () => {
	const { hud } = blockList();
	hud.activate( "blocking-row:3" );
	hud.activate( "blocking-add" );
	hud.edit( "someone" );
	hud.close();
	assert.deepEqual( hud.state(), { tab: 0, offset: 0, selected: "", question: null, asked: "", input: "", own: [] } );
	assert.equal( hud.activate( "blocking-ok" ), null );
	assert.equal( hud.activate( "friend-accept" ), null );
	assert.deepEqual( hud.activate( "blocking-up" ), {} );
});

test("a question stays about the name it asked for", () => {
	const { hud, sent } = blockList();
	hud.activate( "blocking-row:0" );
	hud.activate( "blocking-remove" );
	hud.activate( "blocking-row:1" );
	assert.equal( hud.state().asked, "playera" );
	hud.activate( "blocking-ok" );
	assert.deepEqual( sent, [ { kind: "whisper-block", name: "playera", blocked: false } ] );
});

test("turning to the other list withdraws the question", () => {
	const { hud, sent, saved } = blockList();
	hud.activate( "blocking-tab:1" );
	hud.activate( "blocking-add" );
	hud.edit( "louder" );
	assert.deepEqual( hud.activate( "blocking-tab:0" ), { focus: null } );
	assert.equal( hud.activate( "blocking-ok" ), null );
	assert.deepEqual( [ sent, saved ], [ [], [] ] );
	assert.deepEqual( hud.activate( "blocking-tab:1" ), {}, "no question, so the keyboard stays where it is" );
});

test("a name that left the list is not asked about any longer", () => {
	for ( const look of [ "page", "sync", "confirm" ] ) {
		const { hud, sent, blocked } = blockList();
		hud.activate( "blocking-row:0" );
		hud.activate( "blocking-remove" );
		blocked.shift();
		if ( look === "page" ) hud.page( BLOCK_LIST_ROWS );
		if ( look === "sync" ) hud.sync( { blockOffset: 0, blockSelected: "" } );
		hud.activate( "blocking-ok" );
		assert.equal( hud.state().question, null, look );
		assert.deepEqual( sent, [], look );
	}
});
