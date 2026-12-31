/*
===========================================================================

fw-recall.test.mjs - the Forgotten World attendants' wire (#4896)

The leader's recall roster (0xB519), the member's prompt (0x751A) and its
0x751C answer, the GOD 0x1Cxx refusal router and the two talk rows the
attendant codenames add. Values are the native ones from
forgotten-world-party-recall-exit-v1188.md claims 2-4.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { socialPacket, emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const {
	attendantExitRequest,
	attendantTalkRows,
	godRecallRefusalKey,
	godRecallStatusColor,
	godRecallStatusHelp,
	godRecallStatusLabel,
	godRecallWaitLabel,
	recallAnswerRequest,
	recallPickRequest,
	recallRosterRequest,
	RECALL_PROMPT_MS
} = await import( "../../src/engine/foundation/gameplay/party-recall.ts" );
const { createPartyRecallHud } = await import( "../../src/engine/runtime/ui/hud/party-recall-hud.ts" );

const LEADER_ID = 22;
const SELF_ID = 11;
// The ShardManager request serial a 0x751A prompt carries and 0x751C echoes.
const SERIAL = 0x10203;

const u16 = n => [ n & 255, n >>> 8 & 255 ];
const u32 = n => {
	const b = Buffer.alloc( 4 );
	b.writeUInt32LE( n );
	return [ ...b ];
};
const str = s => [ ...u16( Buffer.byteLength( s ) ), ...Buffer.from( s ) ];
const frame = ( opcode, payload ) => ({ opcode, payload: Uint8Array.from( payload ) });
const member = ( id, name ) => ({ id, name, model: 0, level: 20, status: 0, region: 0, x: 0, y: 0, z: 0, war: 0 });

/*
================
copy

The built text catalogue's lookup, with the later-client lines this test
reads.
================
*/
const LINES = {
	UIIT_CTL_PARTY_SUMMON_POSSILBE: "Possible",
	UIIT_CTL_PARTY_SUMMON_IMPOSSILBE: "Impossible",
	UIIT_STT_FORT_SMITH_COMPLETE: "Completed",
	UIIT_STT_MINUTE: "Minutes",
	UIIT_PAG_PARTY_SUMMON: "Summon Party member",
	UIIT_STT_DUNGEON_EXIT: "Exit Dungeon",
	UIIT_STT_PARTY_SUMMON_IMPOSSILBE: "Not summonable"
};
const copy = symbol => LINES[symbol] ?? "";

test("a roster answer publishes the native rows", () => {
	const after = socialPacket(
		{
			...emptySocial( "Me" ),
			leader: SELF_ID,
			self: SELF_ID,
			members: [ member( SELF_ID, "Me" ), member( 33, "Other" ), member( 44, "Third" ) ]
		},
		frame( 0xb519, [
			1,
			2,
			...u32( 33 ),
			2,
			45,
			...u16( 3 ),
			...u32( 44 ),
			1,
			46,
			...u16( 0 )
		] )
	);
	assert.deepEqual( after?.partyRecall, {
		rows: [
			{ gid: 33, status: 2, level: 45, cooldownMinutes: 3 },
			{ gid: 44, status: 1, level: 46, cooldownMinutes: 0 }
		]
	} );
});

test("a member who leaves takes their recall row with them", () => {
	const open = {
		...emptySocial( "Me" ),
		self: SELF_ID,
		leader: SELF_ID,
		members: [ member( SELF_ID, "Me" ), member( 33, "Other" ), member( 44, "Third" ) ],
		partyRecall: {
			rows: [
				{ gid: 33, status: 2, level: 45, cooldownMinutes: 0 },
				{ gid: 44, status: 1, level: 46, cooldownMinutes: 0 }
			]
		}
	};
	const after = socialPacket( open, frame( 0x3e58, [ 3, ...u32( 33 ), 2 ] ) );
	assert.deepEqual( after?.partyRecall, { rows: [ { gid: 44, status: 1, level: 46, cooldownMinutes: 0 } ] } );
	// The last row leaving drops the window entirely.
	const empty = socialPacket( after, frame( 0x3e58, [ 3, ...u32( 44 ), 2 ] ) );
	assert.ok( empty );
	assert.equal( "partyRecall" in empty, false );
});

test("a refused roster names its code and closes the window", () => {
	const open = {
		...emptySocial( "Me" ),
		leader: SELF_ID,
		self: SELF_ID,
		partyRecall: { rows: [] }
	};
	const after = socialPacket( open, frame( 0xb519, [ 2, ...u16( 0x1c33 ) ] ) );
	assert.deepEqual( after?.partyRecallNotice, { code: 0x1c33 } );
	assert.equal( "partyRecall" in after, false );
});

test("a corrupt roster refuses without publishing", () => {
	assert.throws(
		() => socialPacket( emptySocial(), frame( 0xb519, [ 1, 1, ...u32( 33 ), 7, 45, ...u16( 0 ) ] ) ),
		/status/
	);
	assert.throws( () => socialPacket( emptySocial(), frame( 0xb519, [ 1, 9 ] ) ), /budget|Truncated/ );
	assert.throws( () => socialPacket( emptySocial(), frame( 0xb519, [ 5 ] ) ), /roster result/ );
});

test("the status cell carries the native label, colour and tooltip; the time cell the minutes", () => {
	assert.equal( godRecallStatusLabel( 1, copy ), "Completed" );
	assert.equal( godRecallStatusLabel( 2, copy ), "Possible" );
	assert.equal( godRecallStatusLabel( 3, copy ), "Impossible" );
	// 6087A0: 0xFF80DA11, 0xFF02DA11 and 0xFFD40000.
	assert.deepEqual( godRecallStatusColor( 1 ), [ 0x80 / 255, 0xda / 255, 0x11 / 255, 1 ] );
	assert.deepEqual( godRecallStatusColor( 2 ), [ 0x02 / 255, 0xda / 255, 0x11 / 255, 1 ] );
	assert.deepEqual( godRecallStatusColor( 3 ), [ 0xd4 / 255, 0, 0, 1 ] );
	assert.equal( godRecallStatusHelp( 2, copy ), "" );
	assert.equal( godRecallStatusHelp( 3, copy ), "Not summonable" );
	// Every row's time cell, possible ones included.
	assert.equal( godRecallWaitLabel( 0, copy ), "0 Minutes" );
	assert.equal( godRecallWaitLabel( 5, copy ), "5 Minutes" );
});

test("the GOD refusal router maps every code the later client prints", () => {
	const table = {
		0x1c32: "UIIT_MGS_ERR_GOD_LIMIT_TIME",
		0x1c33: "UIIT_MGS_ERR_GOD_TELEPORT_HOLE_NOT_PARTY",
		0x1c34: "UIIT_MSG_PARTYMATCH_RECORD_ERROR_PARTYLEADER",
		0x1c35: "UIIT_MGS_ERR_GOD_INS_WORLD",
		0x1c36: "UIIT_MGS_ERR_GOD_DEADSTATE",
		0x1c37: "UIIT_MGS_ERR_GOD_TELEPORT_HOLE_NOT_TOWN",
		0x1c38: "UIIT_MGS_ERR_GOD_BATTLE_STATE",
		0x1c39: "UIIT_MGS_ERR_GOD_GUILD",
		0x1c25: "UIIT_MSG_INTERACTION_FAIL_OUT_OF_REQUIRED_NUMBER_FOR_TELEPORT",
		0x1c10: "UIIT_MSG_INTERACTION_FAIL_CANT_USE_TELEPORT_WITH_TRADECART",
		0x1c0b: "UIIT_MSG_INTERACTION_FAIL_IM_BUSY"
	};
	for ( const [code, key] of Object.entries( table ) ) {
		assert.equal( godRecallRefusalKey( Number( code ) ), key );
	}
	assert.equal( godRecallRefusalKey( 0x1c2c ), null );
	assert.equal( godRecallRefusalKey( 2 ), null );
});

test("the member's prompt and its 0x751C answer", () => {
	const after = socialPacket(
		emptySocial( "Me" ),
		frame( 0x751a, [ ...u32( SERIAL ), ...u32( LEADER_ID ), ...u32( 5 ), ...str( "Leader" ) ] ),
		{ now: 1000 }
	);
	assert.deepEqual( after?.partyRecallPrompt, {
		serial: SERIAL,
		name: "Leader",
		expiresAt: 1000 + RECALL_PROMPT_MS
	} );
	const yes = recallAnswerRequest( SERIAL, SELF_ID, true );
	assert.equal( yes.opcode, 0x751c );
	assert.deepEqual( [ ...yes.payload ], [ ...u32( SERIAL ), ...u32( SELF_ID ), 1 ] );
	const no = recallAnswerRequest( SERIAL, SELF_ID, false );
	assert.deepEqual( [ ...no.payload ], [ ...u32( SERIAL ), ...u32( SELF_ID ), 0 ] );
});

test("the answer result closes the prompt and prints its refusal", () => {
	const open = {
		...emptySocial( "Me" ),
		partyRecallPrompt: { serial: SERIAL, name: "Leader", expiresAt: 99_999 }
	};
	const closed = socialPacket( open, frame( 0xb51c, [ 1 ] ) );
	assert.ok( closed );
	assert.equal( "partyRecallPrompt" in closed, false );
	const refused = socialPacket( open, frame( 0xb51c, [ 2, ...u16( 0x1c37 ) ] ) );
	assert.deepEqual( refused?.partyRecallNotice, { code: 0x1c37 } );
	assert.equal( "partyRecallPrompt" in refused, false );
});

test("the exit and pick results route their refusals", () => {
	const exit = socialPacket( emptySocial(), frame( 0xb51d, [ 2, ...u16( 0x1c10 ) ] ) );
	assert.deepEqual( exit?.partyRecallNotice, { code: 0x1c10 } );
	const pick = socialPacket( emptySocial(), frame( 0xb51b, [ 2, ...u16( 0x1c35 ) ] ) );
	assert.deepEqual( pick?.partyRecallNotice, { code: 0x1c35 } );
	assert.equal( socialPacket( emptySocial(), frame( 0xb51d, [ 1 ] ) )?.partyRecallNotice, undefined );
});

test("the three C->S requests carry the native u32 bodies", () => {
	const exit = attendantExitRequest( 244000 );
	assert.equal( exit.opcode, 0x751d );
	assert.deepEqual( [ ...exit.payload ], u32( 244000 ) );
	const roster = recallRosterRequest( 244000 );
	assert.equal( roster.opcode, 0x7519 );
	assert.deepEqual( [ ...roster.payload ], u32( 244000 ) );
	// Port-only: the native pick is 0x751A, the v1.150 party invite.
	const pick = recallPickRequest( 33 );
	assert.equal( pick.opcode, 0x751b );
	assert.deepEqual( [ ...pick.payload ], u32( 33 ) );
});

test("the attendant rows appear for the attendants and the exits only", () => {
	assert.deepEqual( attendantTalkRows( "NPC_FWORLD_RECALL_PARTY", copy ), [
		{ id: "npc-party-recall", label: "Summon Party member" }
	] );
	assert.deepEqual( attendantTalkRows( "NPC_INS_EXIT_TELEPORT", copy ), [
		{ id: "npc-instance-exit", label: "Exit Dungeon" }
	] );
	assert.deepEqual( attendantTalkRows( "NPC_SIEGE_DUNGEON_TELEPORT", copy ), [
		{ id: "npc-instance-exit", label: "Exit Dungeon" }
	] );
	assert.deepEqual( attendantTalkRows( "NPC_STORE_SMITH", copy ), [] );
	assert.deepEqual( attendantTalkRows( undefined, copy ), [] );
	// A catalogue without the later key still draws the port-only fallback.
	assert.deepEqual( attendantTalkRows( "NPC_INS_EXIT_TELEPORT", () => "" ), [
		{ id: "npc-instance-exit", label: "Exit dungeon" }
	] );
});

test("the roster window waits for a fresh roster and closes without a party", () => {
	const hud = createPartyRecallHud(),
		party = ( roster, leader = SELF_ID, self = SELF_ID ) => ({
			...emptySocial( "Me" ),
			leader,
			self,
			partyRecall: roster
		}),
		old = { rows: [] };
	assert.equal( hud.sync( party( old ) ), false );
	// Reopening the attendant arms the window for the next answer only:
	// the roster already held must not flash.
	hud.request();
	assert.equal( hud.sync( party( old ) ), false );
	assert.equal( hud.visible(), false );
	const fresh = { rows: [ { gid: 33, status: 2, level: 45, cooldownMinutes: 0 } ] };
	assert.equal( hud.sync( party( fresh ) ), true );
	assert.equal( hud.visible(), true );
	// A disband or a leave hides it.
	hud.sync( party( fresh, 0, 0 ) );
	assert.equal( hud.visible(), false );
	assert.equal( hud.sync( party( fresh, 0, 0 ) ), false );
	// And the state itself drops the stale roster.
	const dropped = socialPacket(
		{ ...emptySocial( "Me" ), leader: 0, self: 0, partyRecall: fresh },
		frame( 0xb51d, [ 1 ] )
	);
	assert.ok( dropped );
	assert.equal( "partyRecall" in dropped, false );
});

test("a roster that is not the local leader's is dropped by the state", () => {
	const dropped = socialPacket(
		{ ...emptySocial( "Me" ), leader: LEADER_ID, self: SELF_ID, partyRecall: { rows: [] } },
		frame( 0xb51d, [ 1 ] )
	);
	assert.ok( dropped );
	assert.equal( "partyRecall" in dropped, false );
});

test("the roster's selection follows the members and a close clears the wait", () => {
	const hud = createPartyRecallHud(),
		party = rows => ({ ...emptySocial( "Me" ), leader: SELF_ID, self: SELF_ID, partyRecall: { rows } }),
		row = ( gid, status ) => ({ gid, status, level: 110, cooldownMinutes: 0 });
	hud.request();
	hud.sync( party( [ row( 33, 2 ), row( 44, 2 ) ] ) );
	hud.select( 33 );
	assert.equal( hud.summon( 0 ), 33 );
	assert.equal( hud.canSummon( 19_999 ), false );
	assert.equal( hud.tick( 20_000 ), true );
	assert.equal( hud.canSummon( 20_000 ), true );
	// A selected member who leaves the roster is unselected.
	hud.select( 44 );
	hud.sync( party( [ row( 33, 2 ) ] ) );
	assert.equal( hud.selected(), 0 );
	assert.equal( hud.summon( 20_000 ), 0 );
	// A close forgets the selection and every wait.
	hud.select( 33 );
	assert.equal( hud.summon( 20_000 ), 33 );
	hud.close();
	hud.request();
	hud.sync( party( [ row( 33, 2 ) ] ) );
	hud.select( 33 );
	assert.equal( hud.canSummon( 20_001 ), true );
});
