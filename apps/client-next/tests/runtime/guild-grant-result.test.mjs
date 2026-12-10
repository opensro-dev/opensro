/*
===========================================================================

guild-grant-result.test.mjs - the nickname grant answer (0xB2BC)

768690, result 1: the roster member takes the nickname and a Confirm box
says "You have designated [member] as [title]." Result 2 goes to the
category-0x10 notice like every guild refusal.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { socialPacket, emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

const socialPacketOf = ( state, frame ) => defined( socialPacket( state, frame ), "social frame" );
const u32 = n => {
	const b = Buffer.alloc( 4 );
	b.writeUInt32LE( n );
	return [ ...b ];
};
const str = s => [ Buffer.byteLength( s ), 0, ...Buffer.from( s ) ];

/*
================
guilded

A guild state holding members 1 (master) and 2.
================
*/
function guilded() {
	const member = ( id, name ) => ({
		id,
		name,
		grade: 1,
		level: 20,
		donated: 0,
		permissions: 0,
		grant: "",
		model: 1907,
		role: 0,
		offline: 0
	});
	return {
		...emptySocial( "Echo" ),
		guild: {
			id: 7,
			name: "Alpha",
			level: 2,
			gp: 0,
			subject: "",
			contents: "",
			crest: 0,
			members: [ member( 1, "Echo" ), member( 2, "Peer" ) ]
		}
	};
}

/*
================
grantAck

A 0xB2BC success body: result 1, the jid twice, the nickname.
================
*/
function grantAck( jid, grant ) {
	return { opcode: 0xb2bc, payload: Uint8Array.from( [ 1, ...u32( jid ), ...u32( jid ), ...str( grant ) ] ) };
}

test("a granted nickname is stored and the designation box names the member and nickname", () => {
	const after = socialPacketOf( guilded(), grantAck( 2, "Scout" ) );
	assert.equal( after.guild?.members.find( m => m.id === 2 )?.grant, "Scout" );
	assert.deepEqual( after.notice, {
		key: "",
		value: 0,
		bannerOnly: true,
		dialog: { title: "UIIT_STT_CONFIRM_BOX", lines: [ "UIIT_MSG_GUILD_NAME_GRANT_RESULT" ] },
		arguments: [ "Peer", "Scout" ]
	} );
});

test("a grant answer for a member the roster does not hold raises nothing", () => {
	const after = socialPacketOf( guilded(), grantAck( 99, "Scout" ) );
	assert.equal( after.notice, undefined );
});

test("a refused grant raises the guild refusal, not the box", () => {
	const after = socialPacketOf( guilded(), { opcode: 0xb2bc, payload: Uint8Array.of( 2, 0x4d ) } );
	assert.notEqual( after.notice?.dialog?.lines?.[0], "UIIT_MSG_GUILD_NAME_GRANT_RESULT" );
	assert.ok( after.notice || after.unresolvedNotice, "the refusal reaches the notice sink" );
});
