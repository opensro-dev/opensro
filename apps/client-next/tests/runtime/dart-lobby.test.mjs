import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { boardChoices, boardProgress } = await import( "../../src/engine/runtime/platform/black-gull-darts.ts" );
const a = { Name: "Host", GID: 1 }, b = { Name: "Guest", GID: 2 };
const board = {
	Mine: { Name: a.Name, Best: 0, Wins: 0, Losses: 0, Secret: false, Finished: false },
	Solo: null,
	Pvp: null,
	People: [ a, b ],
	Room: 1,
	Game: null,
	Invite: null
};
test("Open 501 offers withdrawal to the host and a join action to the guest", () => {
	assert.equal( boardChoices( board, 1 ).host, true );
	const open = { ...board, Host: a };
	assert.equal( boardChoices( open, 1 ).cancel, true );
	assert.equal( boardChoices( open, 1 ).join, undefined );
	assert.deepEqual( boardChoices( open, 2 ).join, a );
	assert.equal( boardChoices( open, 2 ).solo, false );
	assert.deepEqual( boardChoices( open, 2 ).rivals, [] );
});
test("Direct challenges are addressed and a live match cannot be joined", () => {
	const direct = { ...board, Invite: { From: 1, To: 2 } };
	assert.equal( boardChoices( direct, 1 ).invited, undefined );
	assert.deepEqual( boardChoices( direct, 2 ).invited, a );
	assert.equal( boardChoices( direct, 2 ).host, false );
	const live = boardChoices( {
		...board,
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
	}, 3 );
	assert.equal( live.host, false );
	assert.equal( live.join, undefined );
	assert.deepEqual( live.rivals, [] );
});
test("Diners can watch, but cannot take a turn or receive a challenge", () => {
	const dining = { ...board, People: [ a, { ...b, Seated: true } ] };
	const menu = boardChoices( dining, 2 );
	assert.equal( menu.spectator, true );
	assert.equal( menu.solo, false );
	assert.equal( menu.host, false );
	assert.deepEqual( menu.rivals, [] );
	assert.deepEqual( boardChoices( dining, 1 ).rivals, [] );
	assert.equal( boardChoices( { ...dining, Host: a }, 2 ).join, undefined );
	assert.equal( boardChoices( board, 2 ).spectator, false );
});

test("501 shows a fresh visit after a two-dart checkout even if the winner opens again", () => {
	/** @type {import("../../src/engine/foundation/gameplay/darts").Round} */
	const game = {
		Serial: 1,
		Players: [ a, b ],
		Turn: 1,
		Count: 25,
		Scores: [ 501, 501 ],
		Legs: [ 0, 1 ],
		LegWon: true,
		Thrower: 2,
		Result: "",
		Hits: [ { X: 0, Y: 0, Points: 20, Label: "20" }, { X: 0, Y: 0, Points: 16, Label: "D8" } ],
		Visit: 36
	};
	const winner = boardProgress( game, b.GID );
	assert.equal( winner.remaining, 3 );
	assert.equal( winner.heading, "501 · Leg 2 of 3" );
	assert.equal( winner.transition, "You won leg 1" );
	assert.equal( winner.status, "You open leg 2 · 3 left" );
	const spectator = boardProgress( game, 3 );
	assert.equal( spectator.transition, "Guest won leg 1" );
	assert.equal( spectator.status, "Guest opens leg 2 · 3 left" );
	const next = boardProgress( {
		...game,
		LegWon: false,
		Count: 26,
		Hits: [ { X: 0, Y: 0, Points: 20, Label: "20" } ],
		Visit: 20
	}, 3 );
	assert.equal( next.transition, "" );
	assert.equal( next.remaining, 2 );
});

test("501 shows the deciding leg, preserves final results, and leaves solo visits unchanged", () => {
	/** @type {import("../../src/engine/foundation/gameplay/darts").Round} */
	const game = {
		Serial: 1,
		Players: [ a, b ],
		Turn: 0,
		Count: 53,
		Scores: [ 501, 501 ],
		Legs: [ 1, 1 ],
		LegWon: true,
		Thrower: 2,
		Result: "",
		Hits: [ { X: 0, Y: 0, Points: 50, Label: "Bull" } ],
		Visit: 50
	};
	const deciding = boardProgress( game, 3 );
	assert.equal( deciding.heading, "501 · Deciding leg" );
	assert.equal( deciding.transition, "Guest won leg 2" );
	assert.equal( deciding.status, "Host opens leg 3 · 3 left" );
	for ( const legs of [ [ 2, 0 ], [ 2, 1 ] ] ) {
		const result = "Host won " + legs.join( "-" );
		const end = boardProgress( { ...game, Legs: [ legs[0], legs[1] ], Scores: [ 0, 40 ], Result: result }, 3 );
		assert.equal( end.status, result );
		assert.equal( end.transition, "" );
		assert.equal( end.heading, legs[1] ? "501 · Deciding leg" : "501 · Leg 2 of 3" );
	}
	const solo = boardProgress( { ...game, Players: [ a ], Thrower: 1, Count: 7, LegWon: false }, 1 );
	assert.equal( solo.heading, "Solo · 7 / 20" );
	assert.equal( solo.status, "Your throw" );
	assert.equal( solo.remaining, 2 );
});
