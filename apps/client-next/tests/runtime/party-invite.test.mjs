/*
===========================================================================

party-invite.test.mjs - who a party invitation goes to, and the proposer's line

6FD830 (0x70D5) and 6FDA50 (0x751A) invite a player, a ridden horse's rider
for the horse, and nothing else; both print UIIT_STT_PARTY_PROPOSAL_PENDING
with the invitee's name before sending.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { partyInviteTarget, partyProposalPendingNotice } = await import(
	"../../src/engine/foundation/gameplay/party-invite.ts"
);
const { createWorldCore } = await import( "../../src/engine/runtime/simulation/worker/session/world/core.ts" );

const { SINGLE_OBJECT_SPAWN_OPCODE } = await import( "../../src/engine/contracts/opcodes.ts" );
const peer = JSON.parse( readFileSync(
	new URL( "../../../server/internal/game/world/simulation/testdata/peer_spawn_row_fixture.json", import.meta.url ),
	"utf8"
) ).scenarios[0];

const LOCAL = 1;
const SELF_ID = 11;
const LEADER_ID = 22;
const JOIN_ANYONE = 4;
const PARTY_INVITE_OPCODE = 0x751a;
/** @param {object} fields */
const row = fields => ({ refObjId: 1907, regionId: 0x62aa, x: 0, y: 0, z: 0, heading: 0, ...fields });
const rows = [
	row( { gid: 1, kind: "local-player", name: "Me" } ),
	row( { gid: 2, kind: "player", name: "Friend" } ),
	row( { gid: 3, kind: "cos", name: "Horse" } ),
	row( { gid: 4, kind: "player", name: "Rider", mountedOn: 3 } ),
	row( { gid: 5, kind: "cos", name: "Empty horse" } ),
	row( { gid: 6, kind: "monster", name: "Wolf" } ),
	row( { gid: 7, kind: "npc", name: "Guard" } )
];
const lookup = {
	entity: gid => rows.find( entity => entity.gid === gid ),
	rider: gid => rows.find( entity => entity.mountedOn === gid )
};

test("a player is invited as selected", () => {
	assert.equal( partyInviteTarget( 2, LOCAL, lookup )?.gid, 2 );
});

test("a ridden horse invites its rider", () => {
	assert.equal( partyInviteTarget( 3, LOCAL, lookup )?.gid, 4 );
});

test("the local player, monsters, NPCs, empty horses and unknown gids invite nobody", () => {
	for ( const gid of [ 1, 5, 6, 7, 99 ] ) assert.equal( partyInviteTarget( gid, LOCAL, lookup ), null, `gid ${gid}` );
});

test("the proposer's line names the invitee on the party channel", () => {
	assert.deepEqual( partyProposalPendingNotice( "Friend" ), {
		key: "UIIT_STT_PARTY_PROPOSAL_PENDING",
		value: 0,
		arguments: [ "Friend" ],
		nativeType: 4
	} );
});

test("the world core sends no invitation for a target that is not a player", () => {
	const sent = [], core = createWorldCore( frame => sent.push( frame ) );
	core.bootstrap( {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [],
		refItemSnapshot: [],
		localPlayerEntry: { modelRef: 1907, startProfile: { regionId: 257, x: 0, y: 0, z: 0, angle: 0 } }
	} );
	core.receive( { opcode: 0x32a6, payload: Uint8Array.of( LOCAL, 0, 0, 0, 0, 0, 0, 0 ) }, 0 );
	sent.length = 0;
	core.command( { kind: "party-invite", gid: 99, options: 0 }, 0 );
	core.command( { kind: "party-invite", gid: LOCAL, options: 0 }, 0 );
	assert.deepEqual( sent.filter( frame => frame.opcode === 0x70d5 || frame.opcode === 0x751a ), [] );
	core.dispose();
});

/*
================
memberCore

A world core whose character is a member of LEADER_ID's party, with a
stranger in view.
================
*/
function memberCore( options ) {
	const u32 = n => [ n & 255, n >> 8 & 255, n >> 16 & 255, n >>> 24 ];
	const member = ( id, name ) => [
		0x37,
		...u32( id ),
		name.length,
		0,
		...Buffer.from( name ),
		...u32( 1907 ),
		...[ 20, 0x9a, 1, 1, 10, 0, 0, 0, 20, 0 ],
		...u32( 0 )
	];
	const sent = [], core = createWorldCore( frame => sent.push( frame ) );
	core.bootstrap( {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [ { refObjId: peer.modelRefObjId, kind: "player", tidWord: peer.modelTidWord } ],
		refItemSnapshot: [],
		localPlayerEntry: { modelRef: 1907, startProfile: { regionId: 257, x: 0, y: 0, z: 0, angle: 0 } },
		character: { name: "Me", skills: [], quickSlots: [] }
	} );
	core.receive( { opcode: 0x32a6, payload: Uint8Array.of( LOCAL, 0, 0, 0, 0, 0, 0, 0 ) }, 0 );
	core.receive( { opcode: 0xb0d5, payload: Uint8Array.from( [ 1, ...u32( SELF_ID ) ] ) }, 0 );
	core.receive( {
		opcode: 0x35d6,
		payload: Uint8Array.from( [
			3,
			...u32( LEADER_ID ),
			options,
			2,
			...member( SELF_ID, "Me" ),
			...member( LEADER_ID, "Leader" )
		] )
	}, 0 );
	core.receive( { opcode: SINGLE_OBJECT_SPAWN_OPCODE, payload: Buffer.from( peer.payloadHex, "hex" ) }, 0 );
	sent.length = 0;
	return { core, sent };
}

/*
================
pendingLines

The proposer's lines the core published.
================
*/
function pendingLines( core ) {
	core.step( 0, false );
	const events = core.take()?.events ?? [];
	return JSON.stringify( events ).split( "UIIT_STT_PARTY_PROPOSAL_PENDING" ).length - 1;
}

test("a member the party does not let invite sends nothing and prints no line", () => {
	const { core, sent } = memberCore( 0 );
	core.command( { kind: "party-invite", gid: peer.gid, options: 0 }, 0 );
	core.command( { kind: "party-invite-named", name: peer.characterName, options: 0 }, 0 );
	assert.deepEqual( sent, [] );
	assert.equal( pendingLines( core ), 0 );
	core.dispose();
});

test("a member of a party anyone may grow invites and prints the line", () => {
	const { core, sent } = memberCore( JOIN_ANYONE );
	core.command( { kind: "party-invite", gid: peer.gid, options: JOIN_ANYONE }, 0 );
	assert.deepEqual( sent.map( frame => frame.opcode ), [ PARTY_INVITE_OPCODE ] );
	assert.equal( pendingLines( core ), 1 );
	core.dispose();
});
