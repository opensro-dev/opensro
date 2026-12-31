/*
===========================================================================

party-travel.test.mjs - tests for core.ts and gameplay.ts bootstrap

A 0x3369 world transfer or a resumed transport keeps the party: native
keeps it in g_CharacterDependentData and its teleport reset retains the
roster, and the server keeps the membership across both entries and
resends nothing. The member deltas that
follow a teleport must find the roster ("Unknown party delta member").
A new character, or a cleared session, starts with no party.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { createWorldCore } = await import( "../../src/engine/runtime/simulation/worker/session/world/core.ts" );
const { createPresentation } = await import( "../../src/engine/runtime/presentation/presentation.ts" );

const SELF_ID = 11;
const PEER_ID = 22;
// 0x3E58 type 6 with the level, status and position bits (the server's
// party.encodeMemberUpdate mask).
const MEMBER_UPDATE_MASK = 0x26;

const u32 = n => {
	const b = Buffer.alloc( 4 );
	b.writeUInt32LE( n );
	return [ ...b ];
};
const str = s => [ Buffer.byteLength( s ), 0, ...Buffer.from( s ) ];
const frame = ( opcode, p ) => ({ opcode, payload: Uint8Array.from( p ) });

/*
================
entry

One enter-world bootstrap for a character.
================
*/
function entry( name ) {
	return {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [],
		localPlayerEntry: { modelRef: 1933, startProfile: { regionId: 0x694f, x: 10, y: 20, z: 30, angle: 0 } },
		character: { name, skills: [], quickSlots: [] }
	};
}

/*
================
partyRow

A full 0x35D6 roster row (mask 0x37: id, name, level, status, position).
================
*/
function partyRow( id, name ) {
	return [ 0x37, ...u32( id ), ...str( name ), ...u32( 1907 ), 20, 0x9a, 1, 1, 10, 0, 0, 0, 20, 0, ...u32( 0 ) ];
}

/*
================
memberUpdate

The ticker's once-a-second 0x3E58 type-6 row for one member.
================
*/
function memberUpdate( id, level ) {
	return frame( 0x3e58, [ 6, ...u32( id ), MEMBER_UPDATE_MASK, level, 0x9a, 1, 1, 11, 0, 0, 0, 20, 0, ...u32( 0 ) ] );
}

/*
================
partied

A world core whose character "Me" is in a two-member party.
================
*/
function partied() {
	const core = createWorldCore( () => {} );
	core.bootstrap( entry( "Me" ) );
	core.receive( frame( 0xb0d5, [ 1, ...u32( SELF_ID ) ] ), 0 );
	core.receive(
		frame( 0x35d6, [ 3, ...u32( SELF_ID ), 0, 2, ...partyRow( SELF_ID, "Me" ), ...partyRow( PEER_ID, "Other" ) ] ),
		0
	);
	return core;
}

/*
================
social

The social state the presentation holds after everything queued so far.
================
*/
function social( core, presentation ) {
	core.step( 0, false );
	for ( let batch = core.take(); batch; batch = core.take() ) {
		core.ack( batch.sequence );
		presentation.apply( batch );
	}
	return defined( defined( presentation.gameplay(), "gameplay" ).social, "social" );
}

test("a teleport keeps the party, so the next member delta applies", () => {
	for ( const reset of [ 0x3369, 0x366a ] ) {
		const core = partied(), presentation = createPresentation();
		assert.equal( social( core, presentation ).members.length, 2 );
		core.receive( frame( reset, [ 0x4f, 0x69 ] ), 1 );
		core.bootstrap( entry( "Me" ) );
		core.receive( memberUpdate( PEER_ID, 21 ), 2 );
		const after = social( core, presentation );
		assert.equal( after.self, SELF_ID );
		assert.equal( after.leader, SELF_ID );
		assert.deepEqual( after.members.map( m => m.id ), [ SELF_ID, PEER_ID ] );
		assert.equal( after.members[1].level, 21 );
		core.dispose();
		presentation.dispose();
	}
});

test("a cleared session or another character starts with no party", () => {
	const cleared = partied(), presentation = createPresentation();
	cleared.clear();
	cleared.bootstrap( entry( "Me" ) );
	assert.deepEqual( social( cleared, presentation ).members, [] );
	// 761870's setters skip an id the roster does not hold: a stray delta
	// is read and dropped, never a disconnect.
	cleared.receive( memberUpdate( PEER_ID, 21 ), 1 );
	assert.deepEqual( social( cleared, presentation ).members, [] );
	cleared.dispose();

	const switched = partied(), other = createPresentation();
	switched.receive( frame( 0x3369, [ 0x4f, 0x69 ] ), 1 );
	switched.bootstrap( entry( "Someone" ) );
	assert.deepEqual( social( switched, other ).members, [] );
	switched.dispose();

	const fresh = partied(), third = createPresentation();
	fresh.bootstrap( entry( "Me" ) );
	assert.deepEqual( social( fresh, third ).members, [], "an entry no reset preceded starts over" );
	fresh.dispose();
});

test("a resumed transport keeps the party the server kept, after loading completed", () => {
	// Login order: the EnterWorld result, then the bootstrap's own 0x3369.
	// Loading completion (travelReady) retires that reset latch, so only the
	// transport's resume state can mark the repeated EnterWorld (world.ts).
	for ( const resumed of [ true, false ] ) {
		const core = createWorldCore( () => {} ), presentation = createPresentation();
		core.bootstrap( entry( "Me" ) );
		core.receive( frame( 0x3369, [ 0x4f, 0x69 ] ), 0 );
		core.travelReady( 0 );
		core.receive( frame( 0xb0d5, [ 1, ...u32( SELF_ID ) ] ), 0 );
		core.receive(
			frame( 0x35d6, [
				3,
				...u32( SELF_ID ),
				0,
				2,
				...partyRow( SELF_ID, "Me" ),
				...partyRow( PEER_ID, "Other" )
			] ),
			0
		);
		core.bootstrap( entry( "Me" ), resumed );
		if ( resumed ) {
			core.receive( memberUpdate( PEER_ID, 22 ), 1 );
			assert.equal( social( core, presentation ).members[1].level, 22 );
		} else {
			assert.deepEqual( social( core, presentation ).members, [], "a non-resumed entry starts over" );
		}
		core.dispose();
		presentation.dispose();
	}
});

test("a member delta for someone the roster does not hold is dropped, and the next one still applies", () => {
	const core = partied(), presentation = createPresentation();
	// A member the roster has never seen (joined while this client loaded).
	core.receive( memberUpdate( 33, 40 ), 1 );
	core.receive( memberUpdate( PEER_ID, 21 ), 2 );
	const after = social( core, presentation );
	assert.deepEqual( after.members.map( m => m.id ), [ SELF_ID, PEER_ID ] );
	assert.equal( after.members[1].level, 21 );
	core.dispose();
	presentation.dispose();
});

/*
================
joinRow

A 0x3E58 type-2 JOIN frame carrying one full member row (mask 0x37).
================
*/
function joinRow( id, name, level ) {
	return frame( 0x3e58, [
		2,
		0x37,
		...u32( id ),
		...str( name ),
		...u32( 1907 ),
		level,
		0x9a,
		1,
		1,
		10,
		0,
		0,
		0,
		20,
		0,
		...u32( 0 )
	] );
}

test("a replayed member join refreshes the held member instead of doubling it", () => {
	const core = partied(), presentation = createPresentation();
	// The JOIN for a member the roster already holds (its first copy
	// arrived before a resume and the row is replayed on kept state).
	core.receive( joinRow( PEER_ID, "Other", 25 ), 1 );
	let after = social( core, presentation );
	assert.deepEqual( after.members.map( m => m.id ), [ SELF_ID, PEER_ID ] );
	assert.equal( after.members[1].level, 25 );
	core.receive( joinRow( 33, "Third", 30 ), 2 );
	core.receive( joinRow( PEER_ID, "Other", 26 ), 3 );
	after = social( core, presentation );
	assert.deepEqual( after.members.map( m => m.id ), [ SELF_ID, PEER_ID, 33 ] );
	assert.equal( after.members[1].level, 26 );
	core.dispose();
	presentation.dispose();
});

test("a join for a stranger is dropped when the roster is already full", () => {
	const core = createWorldCore( () => {} ), presentation = createPresentation();
	core.bootstrap( entry( "Me" ) );
	core.receive( frame( 0xb0d5, [ 1, ...u32( SELF_ID ) ] ), 0 );
	const rows = [];
	for ( let id = SELF_ID; id < SELF_ID + 8; id++ ) rows.push( ...partyRow( id, "M" + id ) );
	core.receive( frame( 0x35d6, [ 3, ...u32( SELF_ID ), 0, 8, ...rows ] ), 0 );
	core.receive( joinRow( 99, "Ninth", 40 ), 1 );
	const after = social( core, presentation );
	assert.equal( after.members.length, 8 );
	assert.ok( !after.members.some( m => m.id === 99 ) );
	core.dispose();
	presentation.dispose();
});

test("a member delta applies only the native fields: the row's own id, name and model are dropped", () => {
	const core = partied(), presentation = createPresentation();
	// Mask 0x37: id 99, name "Renamed", model 2000, level 30, status, position.
	core.receive(
		frame( 0x3e58, [
			6,
			...u32( PEER_ID ),
			0x37,
			...u32( 99 ),
			...str( "Renamed" ),
			...u32( 2000 ),
			30,
			0x9a,
			1,
			1,
			12,
			0,
			0,
			0,
			20,
			0,
			...u32( 0 )
		] ),
		1
	);
	const peer = social( core, presentation ).members[1];
	assert.equal( peer.id, PEER_ID );
	assert.equal( peer.name, "Other" );
	assert.equal( peer.model, 1907 );
	assert.equal( peer.level, 30 );
	core.dispose();
	presentation.dispose();
});
