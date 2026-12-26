/*
===========================================================================

party-matching-hud.test.mjs - the Party Matching window's own state

What a click, a wheel step, a typed value and a new level cap do to the
list, and which command each sends.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";

const { createPartyMatchingHud, PARTY_MATCHING_ROWS } = await import(
	"../../src/engine/runtime/ui/hud/party-matching-hud.ts"
);

const LISTED = 20;

/*
================
matching

The state over twenty listings of the second of three pages.
================
*/
function matching( overrides = {} ) {
	const rows = Array.from( { length: LISTED }, ( _, i ) => ({
		id: 1 + i,
		party: 0,
		name: "Leader" + (LISTED - i),
		race: i & 1,
		members: 1,
		type: 0,
		purpose: i & 1,
		min: 1,
		max: 90,
		title: "Row"
	}) );
	const listings = {
		auto: [],
		page: 2,
		pages: 3,
		rows,
		own: null,
		request: null,
		pending: null,
		result: null,
		...overrides
	};
	/** @type {object[]} */
	const sent = [];
	/** @type {string[]} */
	const whispers = [];
	const hud = createPartyMatchingHud( {
		listings: () => listings,
		send: command => sent.push( command ),
		whisper: name => whispers.push( name )
	} );
	return { hud, listings, sent, whispers, first: () => hud.page( "" ).rows[0]?.id };
}

test("join and whisper need a selected listing", () => {
	const { hud, sent, whispers } = matching();
	hud.activate( "party-match:15" );
	hud.activate( "party-match:16" );
	assert.deepEqual( [ sent, whispers ], [ [], [] ] );
	hud.activate( "party-match-row:3" );
	hud.activate( "party-match:15" );
	hud.activate( "party-match:16" );
	assert.deepEqual( sent, [ { kind: "party-match-join", id: 3 } ] );
	assert.deepEqual( whispers, [ "Leader18" ] );
});

test("a listing that left the page can no longer be joined or whispered to", () => {
	const { hud, listings, sent, whispers } = matching();
	hud.activate( "party-match-row:3" );
	listings.rows = listings.rows.filter( row => row.id !== 3 );
	assert.equal( hud.state().selection, 0 );
	hud.activate( "party-match:15" );
	hud.activate( "party-match:16" );
	assert.deepEqual( [ sent, whispers ], [ [], [] ] );
});

test("another page starts with nothing selected, the same one keeps the choice", () => {
	const { hud } = matching();
	hud.activate( "party-match-row:3" );
	hud.activate( "party-match:56" );
	assert.equal( hud.state().selection, 3 );
	hud.activate( "party-match-next" );
	assert.equal( hud.state().selection, 0 );
});

test("the list scrolls to its last page and no further", () => {
	const { hud, first } = matching();
	hud.scroll( LISTED );
	assert.equal( first(), 1 + LISTED - PARTY_MATCHING_ROWS );
	hud.activate( "party-match-scroll-up" );
	assert.equal( first(), LISTED - PARTY_MATCHING_ROWS );
	hud.drag( -1000 );
	assert.equal( first(), 1 );
});

test("the current party's listing stays on the first row", () => {
	const { hud } = matching();
	hud.scroll( 3 );
	const page = hud.page( "Leader1" );
	assert.deepEqual( page.rows.slice( 0, 2 ).map( row => row.id ), [ LISTED, 4 ] );
	assert.equal( page.rows.length, PARTY_MATCHING_ROWS );
});

test("a header sorts by its column, and a second press turns the order around", () => {
	const { hud, first } = matching();
	hud.activate( "party-match-row:3" );
	hud.activate( "party-match:60" );
	assert.equal( first(), LISTED );
	assert.equal( hud.state().selection, 0 );
	hud.activate( "party-match:66" );
	hud.activate( "party-match:60" );
	assert.equal( first(), 1 );
	assert.equal( hud.activate( "party-match:64" ), false, "the title's header sorts nothing" );
});

test("a page request starts its list at the top, and waits for the last one", () => {
	const { hud, sent, first } = matching();
	hud.scroll( 3 );
	hud.activate( "party-match-next" );
	assert.deepEqual( sent, [ { kind: "party-match-page", page: 3 } ] );
	assert.equal( first(), 1 );
	const waiting = matching( { pending: "page" } );
	waiting.hud.open();
	waiting.hud.activate( "party-match-prev" );
	assert.deepEqual( waiting.sent, [] );
});

test("a search takes the typed form, and a new level cap starts it over", () => {
	const { hud, sent } = matching();
	hud.edit( "party-search-min", "3x5" );
	hud.edit( "party-search-max", "20" );
	hud.activate( "party-match:55" );
	assert.deepEqual( sent, [], "35 to 20 is no range" );
	hud.edit( "party-search-max", "40" );
	hud.activate( "party-match:purpose" );
	hud.activate( "party-purpose:1" );
	hud.activate( "party-match:55" );
	assert.deepEqual( sent, [ { kind: "party-match-search", filter: { name: "", purpose: 1, min: 35, max: 40 } } ] );
	assert.equal( hud.listed().length, LISTED / 2 );
	assert.equal( hud.state().purposeOpen, false );
	assert.equal( hud.useCap( 100 ), true );
	assert.equal( hud.useCap( 100 ), false );
	assert.equal( hud.state().draft.max, "100" );
	assert.equal( hud.listed().length, LISTED );
});

test("other windows' controls are not taken", () => {
	const { hud } = matching();
	assert.equal( hud.activate( "party-match:18" ), false );
	assert.equal( hud.edit( "party-form-title", "x" ), false );
	assert.equal( hud.showCard( "academy-match-row:1" ), false );
});
