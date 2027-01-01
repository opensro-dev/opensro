/*
===========================================================================

pvp-duel.test.mjs - the ranked duel's events, decoded

The worker decodes every 0x3FE1 event whole or not at all. The bytes
are the server's frozen layouts (apps/server/internal/game/item/wire/
pvpduel_test.go TestPvpDuelFramesAreFrozen), so a layout change on
either side fails one of the two tests. Port-only, custom.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const {
	createPvpDuel,
	OP_PVP_DUEL_EVENT,
	OP_PVP_DUEL_REQUEST,
	PVP_DUEL_MATCHES,
	pvpDuelRequest,
	PVP_DUEL_BOARD,
	PVP_DUEL_JOIN,
	PVP_DUEL_STATUS,
	PVP_DUEL_STATUS_LOBBY,
	PVP_DUEL_STATUS_READY
} = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/pvp-duel/pvp-duel.ts"
);

// The wall clock the decoder reads instants against.
const NOW_MS = 1_000_000;

// The server's frozen frames (wire/pvpduel_test.go).
const STATUS = [
	1,
	1,
	1,
	0,
	0,
	0,
	2,
	0,
	0,
	0,
	0xe8,
	0x03,
	3,
	0,
	0,
	0,
	4,
	0,
	0,
	0,
	5,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0
];
const DUEL = [
	3,
	1,
	2,
	2,
	1,
	0,
	0xe8,
	0x03,
	0,
	0,
	0x60,
	0x64,
	0,
	0,
	0x80,
	0x3f,
	0,
	0,
	0,
	0x40,
	0xf4,
	0x01,
	1,
	1,
	2,
	65,
	108,
	0xe8,
	0x03
];
const LEASH = [ 4, 1, 0x88, 0x13, 0, 0 ];
const RESULT = [ 5, 1, 0xf0, 0xff, 0xf8, 0x03 ];
const BOARD = [
	6,
	2,
	0,
	0,
	1,
	0,
	1,
	0,
	0,
	0,
	1,
	2,
	0,
	0,
	0,
	2,
	66,
	111,
	80,
	0,
	0xf8,
	0x03,
	1,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	1,
	2,
	0,
	0,
	0,
	2,
	66,
	111,
	80,
	0,
	0xf8,
	0x03,
	1,
	0,
	0,
	0,
	0,
	0,
	0,
	0
];
const REFUSAL = [ 2, 11 ];
const LOBBY = [ 7, 3, 0, 4, 0, 2, 1 ];

/*
================
frame
================
*/
function frame( bytes ) {
	return { opcode: OP_PVP_DUEL_EVENT, payload: new Uint8Array( bytes ) };
}

/*
================
must
================
*/
function must( value ) {
	assert.ok( value );
	return value;
}

test("nothing of the duel exists before the shard answers a status ask", () => {
	const duel = createPvpDuel();
	assert.equal( duel.current(), null );
	assert.equal( duel.receive( { opcode: 0x3fdc, payload: new Uint8Array( 0 ) } ), false );
});

test("the status names the queue, its wait and both standings", () => {
	const duel = createPvpDuel();
	assert.equal( duel.receive( frame( STATUS ), NOW_MS ), true );
	const feed = must( duel.current() );
	assert.deepEqual( feed.queue, { mode: 1, sinceMs: NOW_MS - 1, estimateMs: 2 } );
	assert.deepEqual( feed.standings[0], { rating: 1000, wins: 3, losses: 4, rank: 5 } );
	assert.equal( feed.standings[1].rating, 0 );
});

test("a duel state ends the queue and counts its phase from now", () => {
	const duel = createPvpDuel();
	duel.receive( frame( STATUS ), NOW_MS );
	duel.receive( frame( DUEL ), NOW_MS );
	const feed = must( duel.current() );
	assert.equal( feed.queue, null );
	const match = must( feed.match );
	assert.equal( match.phase, "fight" );
	assert.equal( match.round, 2 );
	assert.equal( match.phaseEndsAtMs, NOW_MS + 1000 );
	assert.deepEqual( [ match.region, match.x, match.z, match.radius ], [ 0x6460, 1, 2, 500 ] );
	assert.deepEqual( match.fighters, [ { ours: false, name: "Al", rating: 1000 } ] );
});

test("the leash, the verdict, a refusal and a board page decode", () => {
	const duel = createPvpDuel();
	duel.receive( frame( STATUS ), NOW_MS );
	duel.receive( frame( LEASH ), NOW_MS );
	assert.equal( must( duel.current() ).leashForfeitAtMs, NOW_MS + 5000 );
	duel.receive( frame( RESULT ), NOW_MS );
	assert.deepEqual( must( duel.current() ).result, { outcome: "win", delta: -16, rating: 1016 } );
	duel.takeNotices();
	duel.receive( frame( REFUSAL ), NOW_MS );
	assert.deepEqual( duel.takeNotices().map( notice => notice.text ), [ "You cannot leave a PvP match that way." ] );
	assert.deepEqual( duel.takeNotices(), [] );
	duel.receive( frame( BOARD ), NOW_MS );
	const board = must( must( duel.current() ).board );
	assert.equal( board.mode, 2 );
	assert.equal( board.total, 1 );
	assert.deepEqual( board.rows[0], { rank: 2, name: "Bo", level: 80, rating: 1016, wins: 1, losses: 0 } );
	assert.deepEqual( board.own, board.rows[0] );
	const solo = BOARD.slice();
	solo[1] = 1;
	duel.receive( frame( solo ), NOW_MS );
	const both = must( duel.current() ).boards;
	assert.equal( both?.[1]?.mode, 1 );
	assert.equal( both?.[2], board );
});

test("the lobby word counts each mode's queue and the matches, and alone makes the feed available", () => {
	const duel = createPvpDuel();
	duel.receive( frame( LOBBY ), NOW_MS );
	assert.deepEqual( must( duel.current() ).lobby, { queued: [ 3, 4 ], matches: 0x102 } );
	assert.throws( () => duel.receive( frame( LOBBY.slice( 0, -1 ) ), NOW_MS ) );
	duel.clear();
	assert.equal( duel.current(), null, "a new character forgets the lobby" );
});

test("a malformed event is a protocol error, never a partial feed", () => {
	const duel = createPvpDuel();
	for (
		const bad of [ [], [ 9 ], STATUS.slice( 0, -1 ), DUEL.slice( 0, -1 ), BOARD.slice( 0, -1 ), [
			5,
			7,
			0,
			0,
			0,
			0
		] ]
	) {
		assert.throws( () => duel.receive( frame( bad ), NOW_MS ) );
	}
	assert.equal( duel.current(), null );
});

test("the requests carry the server's command layouts", () => {
	assert.deepEqual( [ ...pvpDuelRequest( PVP_DUEL_JOIN, 2 ) ], [ 1, 2 ] );
	// The status ask sets the lobby flag: the shard sends the lobby word
	// only to askers that can read it.
	assert.deepEqual( [ ...pvpDuelRequest( PVP_DUEL_STATUS ) ], [ 3, PVP_DUEL_STATUS_LOBBY | PVP_DUEL_STATUS_READY ] );
	assert.deepEqual( [ ...pvpDuelRequest( PVP_DUEL_BOARD, 1, 258 ) ], [ 4, 1, 2, 1 ] );
});

/*
================
duelBytes

A duel state in the server's layout, with no fighters.
================
*/
function duelBytes( phase, round, ours, theirs, leftMs ) {
	const bytes = new Uint8Array( 23 ), view = new DataView( bytes.buffer );
	bytes.set( [ 3, 1, phase, round, ours, theirs ] );
	view.setUint32( 6, leftMs, true );
	return [ ...bytes ];
}

test("a late arrival never announces five seconds as the protection duration", () => {
	const duel = createPvpDuel();
	duel.receive( frame( duelBytes( 1, 1, 0, 0, 5_000 ) ), NOW_MS );
	assert.deepEqual( duel.takeNotices().map( n => n.text ), [ "Round 1 - buff up until Fight!" ] );
});

test("a held warmup decodes as held, and its start and each round's warmup are announced", () => {
	const duel = createPvpDuel();
	const said = () => duel.takeNotices().map( notice => notice.text );
	duel.receive( frame( STATUS ), NOW_MS );
	// The shard holds the first warmup (no time left) until both arrive.
	duel.receive( frame( duelBytes( 1, 1, 0, 0, 0 ) ), NOW_MS );
	assert.equal( must( must( duel.current() ).match ).held, true );
	assert.deepEqual( said(), [ "Match found! Waiting for both fighters." ] );
	duel.receive( frame( duelBytes( 1, 1, 0, 0, 30_000 ) ), NOW_MS );
	assert.equal( must( must( duel.current() ).match ).held, false );
	assert.deepEqual( said(), [ "Round 1 - buff up until Fight!" ] );
	duel.receive( frame( duelBytes( 2, 1, 0, 0, 90_000 ) ), NOW_MS );
	duel.receive( frame( duelBytes( 3, 2, 1, 0, 5_000 ) ), NOW_MS );
	said();
	// The pause's end: everyone up, the next round's warmup.
	duel.receive( frame( duelBytes( 1, 2, 1, 0, 30_000 ) ), NOW_MS );
	assert.deepEqual( said(), [ "Round 2 - buff up until Fight!" ] );
});

test("the match's news reaches the banner once each", () => {
	const duel = createPvpDuel();
	const said = () => duel.takeNotices().map( notice => notice.text );
	duel.receive( frame( duelBytes( 1, 1, 0, 0, 30_000 ) ), NOW_MS );
	assert.deepEqual( said(), [ "Round 1 - buff up until Fight!" ] );
	duel.receive( frame( duelBytes( 1, 1, 0, 0, 19_000 ) ), NOW_MS );
	duel.receive( frame( duelBytes( 2, 1, 0, 0, 90_000 ) ), NOW_MS );
	assert.deepEqual( said(), [ "Round 1 - fight!" ] );
	duel.receive( frame( duelBytes( 3, 1, 1, 0, 5_000 ) ), NOW_MS );
	assert.deepEqual( said(), [ "You won round 1." ] );
	duel.receive( frame( duelBytes( 2, 2, 1, 0, 90_000 ) ), NOW_MS );
	duel.receive( frame( duelBytes( 3, 2, 1, 0, 5_000 ) ), NOW_MS );
	assert.deepEqual( said(), [ "Round 2 - fight!", "Round 2 is a draw. Fight it again!" ] );
	duel.receive( frame( LEASH ), NOW_MS );
	duel.receive( frame( LEASH ), NOW_MS );
	assert.deepEqual( said(), [ "Return to the fight or you forfeit!" ] );
	duel.receive( frame( RESULT ), NOW_MS );
	assert.deepEqual( said(), [ "Victory! Your rating is now 1016." ] );
});

test("scene loading holds only the latest duel reads and never replays actions", async () => {
	const { createGameplay } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
	);
	const sent = /** @type {number[][]} */ ([]);
	const g = createGameplay( frame => {
		if ( frame.opcode === OP_PVP_DUEL_REQUEST ) sent.push( Array.from( frame.payload ) );
	} );
	const local = /** @type {Parameters<typeof g.seed>[0]} */ ({ gid: 1, regionId: 1, x: 0, y: 0, z: 0, heading: 0 });
	g.bootstrap( {} );
	g.seed( local );
	for ( let page = 0; page < 12; page++ ) {
		g.command( { kind: "pvp-duel-status" }, 0, undefined );
		g.command( { kind: "pvp-duel-board", mode: 1, page }, 0, undefined );
		g.command( { kind: "pvp-duel-board", mode: 2, page: 0 }, 0, undefined );
		g.command( { kind: "pvp-duel-matches", page }, 0, undefined );
	}
	g.command( { kind: "pvp-duel-join", mode: 1 }, 0, undefined );
	g.command( { kind: "pvp-duel-leave" }, 0, undefined );
	g.command( { kind: "pvp-duel-watch", id: 8 }, 0, undefined );
	g.command( { kind: "pvp-duel-unwatch" }, 0, undefined );
	assert.equal( sent.length, 0 );
	g.worldReady();
	g.worldReady();
	assert.deepEqual( sent, [
		[ PVP_DUEL_STATUS, PVP_DUEL_STATUS_LOBBY | PVP_DUEL_STATUS_READY ],
		[ PVP_DUEL_BOARD, 1, 11, 0 ],
		[ PVP_DUEL_BOARD, 2, 0, 0 ],
		[ PVP_DUEL_MATCHES, 11, 0 ]
	] );
	g.command( { kind: "pvp-duel-join", mode: 2 }, 0, undefined );
	assert.deepEqual( sent.at( -1 ), [ PVP_DUEL_JOIN, 2 ] );
	g.bootstrap( {} );
	g.seed( local );
	g.command( { kind: "pvp-duel-status" }, 0, undefined );
	g.bootstrap( {} );
	g.seed( local );
	g.worldReady();
	assert.equal( sent.length, 5, "a replaced scene cannot flush stale requests" );
	g.dispose();
});
