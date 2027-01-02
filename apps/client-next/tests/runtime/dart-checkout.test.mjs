/*
===========================================================================
dart-checkout.test.mjs - verify Black Gull double-out advice against visits.
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { boardChoices, checkoutRoute } = await import( "../../src/engine/runtime/platform/black-gull-darts.ts" );
const { visit } = await import( "../../src/engine/foundation/gameplay/darts.ts" );

test("Black Gull shows the shortest legal finish within the remaining throws", () => {
	assert.equal( checkoutRoute( 170, 3 ), "T20 → T20 → Bull" );
	assert.equal( checkoutRoute( 170, 2 ), "" );
	assert.equal( checkoutRoute( 169, 3 ), "" );
	assert.equal( checkoutRoute( 50, 1 ), "Bull" );
	assert.equal( checkoutRoute( 2, 1 ), "D1" );
	for ( let score = 1; score <= 501; score++ ) {
		const route = checkoutRoute( score, 3 );
		if ( !route ) continue;
		const darts = route.split( " → " ).map( label => {
			assert.match( label, /^(?:Bull|25|[TD]?(?:[1-9]|1\d|20))$/ );
			const points = label === "Bull" ?
				50 :
				Number( label.replace( /^[TD]/, "" ) ) *
				(label.startsWith( "T" ) ? 3 : label.startsWith( "D" ) ? 2 : 1);
			return { points, label, double: label === "Bull" || label.startsWith( "D" ) };
		} );
		assert.ok( visit( score, darts ).win, route );
		assert.equal( checkoutRoute( score, darts.length - 1 ), "" );
	}
});
test("the public board offers joining to other players and cancellation only to its host", () => {
	const a = { GID: 11, Name: "Kresko" }, b = { GID: 12, Name: "Deckhand" }, c = { GID: 13, Name: "Patron" };
	const room = {
		Mine: { Name: a.Name, Best: 0, Wins: 0, Losses: 0, Secret: false, Finished: false },
		Solo: null,
		Pvp: null,
		Room: 1,
		People: [ a, b, c ],
		Game: null,
		Invite: null,
		Host: null
	};
	const menu = boardChoices( room, a.GID );
	assert.equal( menu.host, true );
	assert.equal( menu.solo, true );
	assert.deepEqual( menu.rivals, [ b, c ] );
	const open = { ...room, Host: a };
	const owner = boardChoices( open, a.GID ), joiner = boardChoices( open, b.GID );
	assert.equal( owner.join, undefined );
	assert.ok( owner.cancel );
	assert.equal( joiner.join, a );
	assert.equal( joiner.cancel, false );
	assert.equal( joiner.solo, false );
	assert.deepEqual( joiner.rivals, [] );
	const challenge = { ...room, Invite: { From: b.GID, To: a.GID } };
	assert.equal( boardChoices( challenge, a.GID ).invited, b );
	assert.equal( boardChoices( challenge, c.GID ).invited, undefined );
	assert.equal( boardChoices( challenge, c.GID ).host, false );
	const solo = {
		...room,
		Game: {
			Scores: [ 501, 501 ],
			Legs: /** @type {[number,number]} */ ([ 0, 0 ]),
			LegWon: false,
			Turn: 0,
			Count: 0,
			Visit: 0,
			Hits: null,
			Serial: 0,
			Thrower: 0,
			Players: [ a ],
			Result: ""
		}
	};
	assert.deepEqual( boardChoices( solo, c.GID ).rivals, [ a ] );
	const occupied = {
		...room,
		Game: {
			Scores: [ 501, 501 ],
			Legs: /** @type {[number,number]} */ ([ 0, 0 ]),
			LegWon: false,
			Turn: 0,
			Count: 0,
			Visit: 0,
			Hits: null,
			Serial: 0,
			Thrower: 0,
			Players: [ a, b ],
			Result: ""
		}
	};
	assert.deepEqual( boardChoices( occupied, c.GID ).rivals, [] );
	assert.equal( boardChoices( occupied, c.GID ).host, false );
	assert.ok( boardChoices( { ...occupied, Game: { ...occupied.Game, Result: "Won" } }, c.GID ).host );
});
