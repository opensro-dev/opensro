/*
===========================================================================

chat-reentry.test.mjs - a re-entry keeps the log the player was away from

An idle session that is lost and enters the world again as the same
character keeps its chat, whispers included (#3435). The server's public
replay adds only the lines the log does not hold. Another character, or a
reset that does not keep the chat, starts from nothing.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { CHAT_HISTORY_CONTROL } = await import( "../../src/engine/foundation/gameplay/commerce-controls.ts" );
const { reentryKeepsChat } = await import( "../../src/engine/runtime/simulation/worker/session/world/world.ts" );
const NOON_UTC = Date.UTC( 2026, 0, 15, 12, 0, 0 );
const WHISPER = 2, GLOBAL = 6;

/*
================
lineBody

A named 0x3667 body: [u8 channel][u16 sender][sender][u16 chars][utf16 text].
================
*/
function lineBody( channel, name, text ) {
	const sender = Buffer.from( name, "utf8" ), message = Buffer.from( text, "utf16le" );
	const body = Buffer.alloc( 5 + sender.length + message.length );
	body[0] = channel;
	body.writeUInt16LE( sender.length, 1 );
	sender.copy( body, 3 );
	body.writeUInt16LE( text.length, 3 + sender.length );
	message.copy( body, 5 + sender.length );
	return body;
}

/*
================
historyFrame

The server's version 2 public replay: [u8 2][u8 count] then per line
[u64 sentAt][u16 size][0x3667 body].
================
*/
function historyFrame( rows ) {
	const parts = [ Buffer.from( [ 2, rows.length ] ) ];
	for ( const row of rows ) {
		const body = lineBody( row.channel, row.name, row.text ), head = Buffer.alloc( 10 );
		head.writeBigUInt64LE( BigInt( row.sentAt ), 0 );
		head.writeUInt16LE( body.length, 8 );
		parts.push( head, body );
	}
	return { opcode: CHAT_HISTORY_CONTROL, payload: Buffer.concat( parts ) };
}

/*
================
fixture
================
*/
function fixture() {
	const game = createGameplay( () => {} );
	const enter = name => game.bootstrap( { simulationProtocolVersion: 1, character: { name } } );
	const say = ( channel, name, text ) =>
		game.receive( { opcode: 0x3667, payload: lineBody( channel, name, text ) }, 1 );
	const texts = () => game.take()?.chat?.lines.map( line => line.text ) ?? [];
	return { game, enter, say, texts };
}

test("a re-entry of the same character keeps its whispers and public lines", () => {
	mock.method( Date, "now", () => NOON_UTC );
	const f = fixture();
	try {
		f.enter( "Local" );
		f.say( GLOBAL, "Peer", "selling blades" );
		f.say( WHISPER, "Friend", "are you there?" );
		f.game.reset( true );
		f.enter( "Local" );
		assert.deepEqual( f.texts(), [ "selling blades", "are you there?" ] );
	} finally {
		f.game.dispose();
		mock.restoreAll();
	}
});

test("another character, or a reset that does not keep the chat, starts from nothing", () => {
	mock.method( Date, "now", () => NOON_UTC );
	const f = fixture();
	try {
		f.enter( "Local" );
		f.say( WHISPER, "Friend", "are you there?" );
		f.game.reset( true );
		f.enter( "Other" );
		assert.deepEqual( f.texts(), [], "another character inherits nothing" );
		f.say( WHISPER, "Friend", "hello" );
		f.game.reset();
		f.enter( "Other" );
		assert.deepEqual( f.texts(), [], "a departure's reset clears the log" );
	} finally {
		f.game.dispose();
		mock.restoreAll();
	}
});

test("the public replay after a re-entry adds only the lines the log does not hold", () => {
	mock.method( Date, "now", () => NOON_UTC );
	const f = fixture();
	try {
		f.enter( "Local" );
		f.say( GLOBAL, "Peer", "selling blades" );
		f.game.reset( true );
		f.enter( "Local" );
		// The server's clock runs 20 s ahead of this client's.
		f.game.receive(
			historyFrame( [
				{ channel: GLOBAL, name: "Peer", text: "selling blades", sentAt: NOON_UTC + 20_000 },
				{ channel: GLOBAL, name: "Peer", text: "said while away", sentAt: NOON_UTC + 60_000 },
				{ channel: GLOBAL, name: "Peer", text: "said while away", sentAt: NOON_UTC + 70_000 }
			] ),
			2
		);
		assert.deepEqual(
			f.texts(),
			[ "selling blades", "said while away", "said while away" ],
			"the retained line is not repeated; the replay's own repeat stays"
		);
	} finally {
		f.game.dispose();
		mock.restoreAll();
	}
});

test("only the same character on the same shard keeps the chat across an entry", () => {
	const last = { character: "Local", division: "shard" };
	assert.equal( reentryKeepsChat( last, "Local", "shard" ), true, "a re-entry keeps the log" );
	assert.equal( reentryKeepsChat( last, "Local", "other" ), false, "another shard: someone else" );
	assert.equal( reentryKeepsChat( last, "Other", "shard" ), false, "another character starts from nothing" );
	assert.equal(
		reentryKeepsChat( { character: "", division: "" }, "Local", "shard" ),
		false,
		"a first entry clears"
	);
});

/*
================
announcement

Version three repeats a timestamped channel-seven body in the same envelope.
================
*/
function announcement( text ) {
	const body = Buffer.from( text, "utf16le" );
	const head = Buffer.alloc( 15 );
	head.set( [ 3, 1 ] );
	head.writeBigUInt64LE( BigInt( NOON_UTC ), 2 );
	head.writeUInt16LE( body.length + 3, 10 );
	head[12] = 7;
	head.writeUInt16LE( text.length, 13 );
	return { opcode: CHAT_HISTORY_CONTROL, payload: Buffer.concat( [ head, body ] ) };
}

test("a new login receives dated notices in order without playing a banner", () => {
	const f = fixture();
	try {
		f.enter( "Local" );
		f.game.receive(
			historyFrame( [ { channel: GLOBAL, name: "Peer", text: "after", sentAt: NOON_UTC + 100 } ] ),
			1
		);
		f.game.receive( announcement( "Skills refunded" ), 1 );
		const result = f.game.take();
		assert.deepEqual( result?.chat?.lines.map( l => [ l.channel, l.text, l.history ] ), [ [
			7,
			"Skills refunded",
			true
		], [ 6, "after", true ] ] );
		assert.equal( result?.chat?.lines[0].sentAt, NOON_UTC );
		assert.ok( !result?.notices?.some( n => n.text === "Skills refunded" ) );
	} finally {
		f.game.dispose();
	}
});

test("a page refresh retains a live notice exactly once after server replay", async () => {
	const { storedChatLines } = await import( "../../src/engine/foundation/gameplay/chat-history.ts" );
	mock.method( Date, "now", () => NOON_UTC + 200 );
	const first = fixture(), second = fixture();
	try {
		first.enter( "Local" );
		const row = announcement( "Welcome" );
		first.game.receive( { opcode: 0x3667, payload: row.payload.subarray( 12 ) }, 1 );
		const kept = storedChatLines( first.game.take()?.chat?.lines ?? [] );
		assert.equal( kept.length, 1 );
		second.game.chatHistory( "Local", kept );
		second.enter( "Local" );
		second.game.receive( row, 1 );
		assert.deepEqual( second.texts(), [ "Welcome" ] );
	} finally {
		first.game.dispose();
		second.game.dispose();
		mock.restoreAll();
	}
});
