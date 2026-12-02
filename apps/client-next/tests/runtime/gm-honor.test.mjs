/*
===========================================================================

gm-honor.test.mjs - the port's GM /HONOR (Activity Honor tooling)

Port-only, not native (SRO_ACTIVITY_HONOR). /HONOR eval | <name> [points]
composes subcommand 0xFE with the u16-sized rejoined tail; an empty or
non-ASCII tail sends nothing. The server's reply carries a text on both
results. The byte layout is the server's decoder
(apps/server/internal/game/gmcommand/wire.go, SubHonor).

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

test("/HONOR sends its rejoined tail in any case", () => {
	assert.equal( gmRequest( "/HONOR eval" )?.opcode, 0x75b6 );
	assert.deepEqual( [ ...(gmRequest( "/honor   Hero   250 " )?.payload ?? []) ], [ 0xfe, ...sized( "Hero 250" ) ] );
	assert.deepEqual( [ ...(gmRequest( "/Honor eval" )?.payload ?? []) ], [ 0xfe, ...sized( "eval" ) ] );
});

test("/HONOR without a tail, or past the bound, sends nothing", () => {
	assert.equal( gmRequest( "/HONOR" ), null );
	assert.equal( gmRequest( "/HONOR " + "x".repeat( 161 ) ), null );
	assert.equal( gmRequest( "/HONOR Héros 5" ), null );
});

test("the /HONOR replies print the server's text on both results", () => {
	const reply = ( result, text ) => Uint8Array.of( result, 0xfe, ...sized( text ) );
	assert.deepEqual( gmReply( reply( 1, "Hero +250: week 250, balance 250" ) ), {
		console: true,
		text: "-> Hero +250: week 250, balance 250"
	} );
	assert.deepEqual( gmReply( reply( 2, "activity honor is off (SRO_ACTIVITY_HONOR)" ) ), {
		console: true,
		text: "Failed. -> activity honor is off (SRO_ACTIVITY_HONOR)"
	} );
});
