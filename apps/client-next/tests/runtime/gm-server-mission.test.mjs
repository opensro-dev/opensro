/*
===========================================================================

gm-server-mission.test.mjs - the port's GM /MISSION (Server Mission Engine
tooling)

Port-only, custom (SRO_SERVER_MISSIONS). /MISSION <words> composes
subcommand 0xED with the u16-sized rejoined tail; a bare /MISSION asks for
the status, and a non-ASCII or oversized tail sends nothing. The server's
reply carries a text on both results. The byte layout is the server's
decoder (apps/server/internal/game/gmcommand/wire.go, SubServerMission).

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

test("/MISSION sends its rejoined tail in any case", () => {
	assert.equal( gmRequest( "/MISSION status" )?.opcode, 0x75b6 );
	assert.deepEqual( [ ...(gmRequest( "/mission   cancel   12 " )?.payload ?? []) ], [
		0xed,
		...sized( "cancel 12" )
	] );
	assert.deepEqual( [ ...(gmRequest( "/Mission" )?.payload ?? []) ], [ 0xed, ...sized( "status" ) ] );
});

test("/MISSION past the bound, or not ASCII, sends nothing", () => {
	assert.equal( gmRequest( "/MISSION start " + "x".repeat( 64 ) ), null );
	assert.equal( gmRequest( "/MISSION start défi" ), null );
});

test("the /MISSION replies print the server's text on both results", () => {
	const reply = ( result, text ) => Uint8Array.of( result, 0xed, ...sized( text ) );
	assert.deepEqual( gmReply( reply( 1, "mission 2 failed; mission 3 (m1) started" ) ), {
		console: true,
		text: "-> mission 2 failed; mission 3 (m1) started"
	} );
	assert.deepEqual( gmReply( reply( 2, "server missions are off (SRO_SERVER_MISSIONS)" ) ), {
		console: true,
		text: "Failed. -> server missions are off (SRO_SERVER_MISSIONS)"
	} );
});
