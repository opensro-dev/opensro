/*
===========================================================================

party-summon.test.mjs - the party summon wire (0x34C6 / 0xB4C6, #3918)

The leader reads the roster (rows keep the native status-cell bytes:
2 Possible, 3 Impossible), a refused request names its line through
the item-use error router's code map, a member answers the invitation
box, and the leader-side lines ride their UIIT keys. Encoders refuse
the commands the state cannot answer.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { socialPacket, socialRequest, emptySocial, withoutSummonPrompt } = await import(
	"../../src/engine/foundation/gameplay/social.ts"
);
const { partySummonRefusalKey } = await import( "../../src/engine/foundation/gameplay/party-summon.ts" );
const { createPartySummonHud } = await import( "../../src/engine/runtime/ui/hud/party-summon-hud.ts" );
const { PARTY_SUMMON_WIDTH, partySummonQuestion, partySummonWindowHeight, partySummonWindowLayout } = await import(
	"../../src/engine/foundation/ui/party-summon.ts"
);

const SELF_ID = 11;
const LEADER_ID = 22;

const u16 = n => [ n & 255, n >>> 8 & 255 ];
const u32 = n => {
	const b = Buffer.alloc( 4 );
	b.writeUInt32LE( n );
	return [ ...b ];
};
const str = s => [ ...u16( Buffer.byteLength( s ) ), ...Buffer.from( s ) ];
const frame = payload => ({ opcode: 0xb4c6, payload: Uint8Array.from( payload ) });

/*
================
member

One roster member as the roster holds it.
================
*/
function member( id, name ) {
	return { id, name, model: 0, level: 20, status: 0, region: 0, x: 0, y: 0, z: 0, war: 0 };
}

/*
================
leading

The local player leading a two-member party.
================
*/
function leading() {
	return {
		...emptySocial( "Me" ),
		self: SELF_ID,
		leader: SELF_ID,
		members: [ member( SELF_ID, "Me" ), member( LEADER_ID, "Other" ) ]
	};
}

/*
================
led

The local player as the second member of another leader's party.
================
*/
function led() {
	return {
		...emptySocial( "Me" ),
		self: SELF_ID,
		leader: LEADER_ID,
		members: [ member( SELF_ID, "Me" ), member( LEADER_ID, "Other" ) ]
	};
}

test("a roster answer publishes its header and native-shaped rows", () => {
	const after = socialPacket(
		leading(),
		frame( [
			1,
			...u16( 8 ),
			1,
			...u32( 600 ),
			2,
			...u32( LEADER_ID ),
			2,
			0,
			...u16( 7 ),
			...u32( 33 ),
			3,
			1,
			...u16( 0 )
		] )
	);
	assert.deepEqual( after?.summon, {
		answer: 1,
		allowed: 8,
		summoned: 1,
		limitSeconds: 600,
		rows: [
			{ gid: LEADER_ID, eligibility: 2, entered: false, remaining: 7 },
			{ gid: 33, eligibility: 3, entered: true, remaining: 0 }
		]
	} );
});

/*
================
answered

The party after one more of the server's answers.
================
*/
function answered( social, payload ) {
	const after = socialPacket( social, frame( payload ) );
	assert.ok( after );
	return after;
}

const EMPTY_ROSTER = [ 1, ...u16( 8 ), 0, ...u32( 600 ), 0 ];
const BUSY = [ 0, ...u16( 0x1c0b ) ];
const WAIT = [ 3, ...str( "UIIT_STT_PARTY_SUMMON_BUTTON" ) ];

/*
================
asked

The window's state after a click, with the party it was made in.
================
*/
function asked( social ) {
	const hud = createPartySummonHud();
	hud.sync( social );
	hud.request();
	return hud;
}

test("a click opens the window however long the roster takes", () => {
	const hud = asked( leading() );
	for ( let frames = 0; frames < 3; frames++ ) assert.equal( hud.sync( leading() ), false );
	assert.equal( hud.visible(), false );
	assert.equal( hud.sync( answered( leading(), EMPTY_ROSTER ) ), true );
	assert.equal( hud.visible(), true );
});

test("the roster from before the click does not open the window", () => {
	const held = answered( leading(), EMPTY_ROSTER ), hud = asked( held );
	// Any change to the party reaches the window as a copy of the whole state.
	hud.sync( structuredClone( held ) );
	assert.equal( hud.visible(), false );
	hud.sync( answered( held, EMPTY_ROSTER ) );
	assert.equal( hud.visible(), true );
});

test("a refused click is over, and a later roster opens nothing", () => {
	for ( const refusal of [ BUSY, WAIT ] ) {
		const held = answered( leading(), EMPTY_ROSTER ), hud = asked( held );
		const refused = answered( held, refusal );
		hud.sync( refused );
		assert.equal( hud.visible(), false );
		hud.sync( answered( refused, EMPTY_ROSTER ) );
		assert.equal( hud.visible(), false );
	}
});

test("a roster and a refusal in one frame still open the window", () => {
	const hud = asked( leading() );
	hud.sync( answered( answered( leading(), EMPTY_ROSTER ), WAIT ) );
	assert.equal( hud.visible(), true );
});

test("a refused second click leaves the open window open", () => {
	const hud = asked( leading() ), roster = answered( leading(), EMPTY_ROSTER );
	hud.sync( roster );
	hud.request();
	assert.equal( hud.sync( answered( roster, BUSY ) ), false );
	assert.equal( hud.visible(), true );
});

test("losing the party or its lead, leaving the world, or closing ends the wait and the window", () => {
	const roster = answered( leading(), EMPTY_ROSTER );
	const ends = [
		hud => hud.sync( null ),
		hud => hud.sync( { ...leading(), leader: LEADER_ID } ),
		hud => hud.sync( { ...leading(), leader: 0, members: [] } ),
		hud => hud.close()
	];
	for ( const end of ends ) {
		const waiting = asked( leading() );
		end( waiting );
		waiting.sync( roster );
		assert.equal( waiting.visible(), false );
		const open = asked( leading() );
		open.sync( roster );
		assert.equal( open.visible(), true );
		end( open );
		assert.equal( open.visible(), false );
	}
});

test("a refused answer names its router code, and _5/_9 codes stay silent", () => {
	const after = socialPacket( leading(), frame( [ 0, ...u16( 0x1c25 ) ] ) );
	assert.deepEqual( after?.summonNotice, { code: 0x1c25 } );
	assert.equal( partySummonRefusalKey( 0x1c25 ), "UIIT_STT_PARTY_SUMMON_IMPOSSILBE_2" );
	assert.equal( partySummonRefusalKey( 0x1c37 ), "UIIT_STT_PARTY_SUMMON_IMPOSSILBE_1" );
	assert.equal( partySummonRefusalKey( 0x1c3a ), "UIIT_STT_PARTY_SUMMON_WAIT_ERR" );
	// The busy code routes nowhere a summon line exists.
	assert.equal( partySummonRefusalKey( 0x1c0b ), null );
	assert.equal( partySummonRefusalKey( 0 ), null );
});

test("a leader-side notice carries its UIIT key verbatim", () => {
	const after = socialPacket( leading(), frame( [ 3, ...str( "UIIT_STT_PARTY_SUMMON_BUTTON" ) ] ) );
	assert.deepEqual( after?.summonNotice, { key: "UIIT_STT_PARTY_SUMMON_BUTTON" } );
});

test("a prompt names its leader and the answer closes over it", () => {
	const after = socialPacket( led(), frame( [ 2, ...u32( LEADER_ID ), ...str( "Other" ) ] ) );
	assert.deepEqual( after?.summonPrompt, { gid: LEADER_ID, name: "Other" } );
	assert.deepEqual( partySummonQuestion( "Other" ), {
		key: "UIIT_STT_PARTY_SUMMON_CONFIRM_BOX",
		arg: "Other"
	} );
	const sent = socialRequest( after, { kind: "party-summon-answer", accept: true } );
	assert.equal( sent.opcode, 0x34c6 );
	assert.deepEqual( [ ...sent.payload ], [ 2, 1 ] );
	const declined = socialRequest( after, { kind: "party-summon-answer", accept: false } );
	assert.deepEqual( [ ...declined.payload ], [ 2, 0 ] );
	const closed = withoutSummonPrompt( after );
	assert.equal( "summonPrompt" in closed, false );
});

test("the leader's commands encode the staged bytes; non-leaders cannot send them", () => {
	const roster = socialRequest( leading(), { kind: "party-summon-roster" } );
	assert.equal( roster.opcode, 0x34c6 );
	assert.deepEqual( [ ...roster.payload ], [ 0, 0 ] );
	const summon = socialRequest( leading(), { kind: "party-summon" } );
	assert.deepEqual( [ ...summon.payload ], [ 1, 0 ] );
	assert.throws( () => socialRequest( led(), { kind: "party-summon" } ), /party leader/ );
	assert.throws( () => socialRequest( leading(), { kind: "party-summon-answer", accept: true } ), /no longer/ );
});

test("a corrupt summon frame is refused without publishing", () => {
	// Eligibility byte outside the native 2/3.
	assert.throws( () =>
		socialPacket(
			leading(),
			frame( [
				1,
				...u16( 8 ),
				1,
				...u32( 0 ),
				1,
				...u32( LEADER_ID ),
				9,
				0,
				...u16( 7 )
			] )
		), /eligibility/ );
	// Truncated roster row.
	assert.throws( () =>
		socialPacket(
			leading(),
			frame( [
				1,
				...u16( 8 ),
				1,
				...u32( 0 ),
				1,
				...u32( LEADER_ID )
			] )
		), /Truncated/ );
	// Unknown kind.
	assert.throws( () => socialPacket( leading(), frame( [ 7 ] ) ), /party summon answer/ );
});

test("the window stands where it is placed, and its parts inside it", () => {
	const place = /** @type {const} */ ([ 40, 30, PARTY_SUMMON_WIDTH, partySummonWindowHeight( 3 ) ]);
	const { frame, background, title, headers, columns, rows, summon, close } = partySummonWindowLayout( place, 3 );
	assert.deepEqual( frame, [ 40, 30, 320, 210 ] );
	assert.deepEqual( title, [ 50, 41, 299, 12 ], "the message box's title line" );
	assert.deepEqual( headers.map( r => r[1] - 30 ), [ 44, 58, 72, 86 ] );
	assert.deepEqual( columns, [ [ 52, 130, 196, 14 ], [ 248, 130, 100, 14 ] ] );
	assert.deepEqual( rows.map( r => r.name ), [ 144, 160, 176 ].map( y => [ 52, y, 196, 16 ] ) );
	assert.deepEqual( rows.map( r => r.state ), [ 144, 160, 176 ].map( y => [ 248, y, 100, 16 ] ) );
	assert.deepEqual( [ summon, close ], [ [ 52, 204, 96, 24 ], [ 272, 204, 76, 24 ] ] );
	assert.deepEqual( background, [ 56, 70, 288, 154 ] );
	assert.equal( partySummonWindowHeight( 4 ) - partySummonWindowHeight( 3 ), 16, "a row more" );
});
