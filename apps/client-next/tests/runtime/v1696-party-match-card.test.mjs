/*
===========================================================================

v1696-party-match-card.test.mjs - the v1.696 party match member card

Port-only (SRO_V1696_SOCIAL). A right-click on a listing asks for its
members only while the v1.696 interface option is on and the shard
publishes v1696Social; the reply draws party_tooltip_ptinfo's rows.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const LISTBAR = "/pt_tooltip_listbar.texture";

/*
================
listing
================
*/
function listing( id ) {
	return {
		id,
		party: 0,
		name: "P" + id,
		race: 0,
		members: 2,
		type: 0,
		purpose: 0,
		min: 1,
		max: 90,
		title: "Row " + id
	};
}

/*
================
member
================
*/
function member( id, level, country ) {
	return {
		id,
		name: "M" + id,
		model: 1907,
		level,
		status: 0xaa,
		region: 1,
		x: 0,
		y: 0,
		z: 0,
		war: 0,
		country,
		primaryMastery: 257,
		secondaryMastery: 258
	};
}

/*
================
openMatching

Opens the matching window with two listings under the given switches.
================
*/
function openMatching( on, social ) {
	/** @type {any[]} */
	const sent = [];
	const f = uiFixture( command => sent.push( command ) );
	Object.assign( f.state.gameplay, {
		...(social ? { v1696Social: true } : {}),
		partyMatching: {
			auto: [],
			page: 1,
			pages: 1,
			rows: [ listing( 7 ), listing( 8 ) ],
			own: null,
			request: null,
			pending: null,
			result: null
		}
	} );
	f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: on } }) );
	let now = 1000, semantics = null;
	const draw = ( steps = 30 ) => {
		for ( let i = 0; i < steps; i++ ) semantics = f.ui.step( f.state, now += 50 ) ?? semantics;
		assert.ok( semantics );
		return semantics;
	};
	draw();
	f.ui.event( { kind: "activate", id: "open-window:Party Matching" } );
	draw();
	return { f, sent, draw };
}

for ( const [on, social] of [ [ false, false ], [ false, true ], [ true, false ], [ true, true ] ] ) {
	test(`a listing right-click asks for its members only with both switches (skin ${on}, shard ${social})`, t => {
		const { f, sent, draw } = openMatching( on, social );
		t.after( () => f.dispose() );
		const row = draw().controls.find( c => c.id === "party-match-row:8" );
		assert.ok( row );
		assert.equal( !!row.rightActivate, on && social );
		sent.length = 0;
		f.ui.event( { kind: "right-activate", id: "party-match-row:8" } );
		assert.equal(
			sent.some( c => c.kind === "gameplay" && c.command.kind === "party-match-card" && c.command.id === 8 ),
			on && social
		);
	});
}

test("the member card draws one row per member under the clicked listing and closes on a click", t => {
	const { f, sent, draw } = openMatching( true, true );
	t.after( () => f.dispose() );
	const row = draw().controls.find( c => c.id === "party-match-row:8" );
	assert.ok( row );
	f.state.gameplay = {
		...f.state.gameplay,
		partyMatching: {
			...f.state.gameplay.partyMatching,
			card: { listing: 8, members: [ member( 1, 102, 1 ), member( 2, 40, 0 ) ] }
		}
	};
	draw();
	const quads = f.scenes.at( -1 )?.quads ?? [];
	const bars = quads.filter( q => q.texture.endsWith( LISTBAR ) );
	assert.equal( bars.length, 2 );
	assert.ok( bars.every( q => q.rect[1] > row.rect[1] + row.rect[3] ), "under the clicked row" );
	assert.equal( bars[1].rect[1] - bars[0].rect[1], 28 );
	assert.ok( quads.some( q => q.texture.endsWith( "/com_kindred_europe.texture" ) ) );
	assert.ok( quads.some( q => q.texture.endsWith( "/com_kindred_china.texture" ) ) );
	// Both masteries of both members, in the 24-pixel cells.
	const masteries = quads.filter( q => /\/skillmastery\//i.test( q.texture ) );
	assert.equal( masteries.length, 4 );
	assert.ok( masteries.every( q => q.rect[2] === 24 && q.rect[3] === 24 ) );
	assert.ok( f.hasText( "Lv 102" ) || f.hasText( "Lv 102", "1" ) );
	assert.ok( f.hasText( "Lv 40" ) || f.hasText( "Lv 40", "1" ) );
	// The port's name column (not in v1.696): each member's name, and the card
	// widened to hold it.
	assert.ok( f.hasText( "M1" ) || f.hasText( "M1", "1" ) );
	assert.ok( f.hasText( "M2" ) || f.hasText( "M2", "1" ) );
	assert.equal( bars[0].rect[2], 141 + 90 );
	sent.length = 0;
	f.ui.event( { kind: "activate", id: "party-match-row:7" } );
	assert.ok( sent.some( c => c.kind === "gameplay" && c.command.kind === "party-match-card-close" ) );
});
