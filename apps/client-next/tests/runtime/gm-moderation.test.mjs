/*
===========================================================================

gm-moderation.test.mjs - the port's GM moderation commands

/MUTE, /UNMUTE, /SHADOWMUTE, /UNSHADOWMUTE, /BLOCKLOGOUT and /ALLOWLOGOUT
compose subcommands 0xF5..0xFA; /TRADEBLOCK and /UNTRADEBLOCK (#5746)
take 0xEE/0xEF. The server's replies carry a text on
both results. The byte layouts are the server's decoder
(apps/server/internal/game/gmcommand/wire.go).

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";

const { gmRequest, gmReply } = await import( "../../src/engine/foundation/gameplay/gm-command.ts" );

/*
================
sized

u16 length + UTF-8 bytes.
================
*/
function sized( text ) {
	const bytes = new TextEncoder().encode( text );
	return [ bytes.length & 255, bytes.length >> 8, ...bytes ];
}

test("/MUTE sends name, minutes, clause and the rejoined reason", () => {
	const frame = gmRequest( "/mute Loud 30 C1 spamming   trade chat" );
	assert.equal( frame?.opcode, 0x75b6 );
	assert.deepEqual( [ ...frame.payload ], [
		0xf5,
		...sized( "Loud" ),
		30,
		0,
		...sized( "C1" ),
		...sized( "spamming trade chat" )
	] );
	// No reason, a zero or non-numeric duration, or one past u16 sends nothing.
	for (
		const line of [
			"/MUTE Loud 30 C1",
			"/MUTE Loud 0 C1 spam",
			"/MUTE Loud ten C1 spam",
			"/MUTE Loud 65536 C1 spam"
		]
	) {
		assert.equal( gmRequest( line ), null, line );
	}
});

test("/TRADEBLOCK sends /MUTE's layout at 0xEE; /UNTRADEBLOCK is name-only", () => {
	const frame = gmRequest( "/tradeblock Loud 30 C1 rmt   trade spam" );
	assert.equal( frame?.opcode, 0x75b6 );
	assert.deepEqual( [ ...frame.payload ], [
		0xee,
		...sized( "Loud" ),
		30,
		0,
		...sized( "C1" ),
		...sized( "rmt trade spam" )
	] );
	for (
		const line of [
			"/TRADEBLOCK Loud 30 C1",
			"/TRADEBLOCK Loud 0 C1 spam",
			"/TRADEBLOCK Loud ten C1 spam",
			"/TRADEBLOCK Loud 65536 C1 spam"
		]
	) {
		assert.equal( gmRequest( line ), null, line );
	}
	const unblock = gmRequest( "/UNTRADEBLOCK Loud" );
	assert.deepEqual( [ ...(unblock?.payload ?? []) ], [ 0xef, ...sized( "Loud" ) ] );
	assert.equal( gmRequest( "/UNTRADEBLOCK Loud extra" ), null );
	assert.equal( gmRequest( "/UNTRADEBLOCK" ), null );
});

test("/SHADOWMUTE carries an optional note; the name-only commands take exactly one name", () => {
	assert.deepEqual( [ ...(gmRequest( "/SHADOWMUTE Loud rmt spam" )?.payload ?? []) ], [
		0xf7,
		...sized( "Loud" ),
		...sized( "rmt spam" )
	] );
	assert.deepEqual( [ ...(gmRequest( "/shadowmute Loud" )?.payload ?? []) ], [ 0xf7, ...sized( "Loud" ), 0, 0 ] );
	const named = { "/UNMUTE": 0xf6, "/unshadowmute": 0xf8, "/BlockLogout": 0xf9, "/ALLOWLOGOUT": 0xfa };
	for ( const [word, code] of Object.entries( named ) ) {
		assert.deepEqual( [ ...(gmRequest( `${word} Loud` )?.payload ?? []) ], [ code, ...sized( "Loud" ) ], word );
		assert.equal( gmRequest( `${word} Loud extra` ), null, word );
		assert.equal( gmRequest( word ), null, word );
	}
});

test("moderation replies print the server's text on both results", () => {
	const reply = ( result, code, text ) => Uint8Array.of( result, code, ...sized( text ) );
	assert.deepEqual( gmReply( reply( 1, 0xf5, "Loud muted until 2026-11-23 13:53 UTC" ) ), {
		console: true,
		text: "-> Loud muted until 2026-11-23 13:53 UTC"
	} );
	assert.deepEqual( gmReply( reply( 2, 0xf9, "OtherGm is a GM" ) ), {
		console: true,
		text: "Failed. -> OtherGm is a GM"
	} );
	assert.deepEqual( gmReply( reply( 1, 0xee, "Loud trade-blocked until 2026-11-23 13:53 UTC" ) ), {
		console: true,
		text: "-> Loud trade-blocked until 2026-11-23 13:53 UTC"
	} );
	assert.throws( () => gmReply( Uint8Array.of( 2, 0xf7 ) ) );
});
