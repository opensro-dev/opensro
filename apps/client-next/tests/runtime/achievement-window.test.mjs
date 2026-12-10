/*
===========================================================================

achievement-window.test.mjs - the achievement snapshot (#6176)

The worker decodes the server's 0x3FE0 snapshot whole or not at all:
every achievement with its state, window, name, conditions (kind,
detail, required, progress, label) and reward titles, in the
server's order. The achievement system is the later client's,
shipped on.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defined } from "../helpers/defined.mjs";
const { createAchievementWindow, decodeAchievementSnapshot, OP_ACHIEVEMENT_WINDOW_SNAPSHOT } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/achievement-window/achievement-window.ts"
);

const utf8 = new TextEncoder();

/*
================
SnapshotWriter

Builds a snapshot body the way the server's encoder lays it out.
================
*/
class SnapshotWriter {
	constructor() {
		this.bytes = [];
	}
	u8( v ) {
		this.bytes.push( v & 0xff );
		return this;
	}
	u16( v ) {
		return this.u8( v ).u8( v >> 8 );
	}
	u32( v ) {
		return this.u16( v & 0xffff ).u16( v >>> 16 );
	}
	i64( v ) {
		return this.u32( v % 0x100000000 ).u32( Math.floor( v / 0x100000000 ) );
	}
	str( s ) {
		const b = utf8.encode( s );
		this.u16( b.length );
		this.bytes.push( ...b );
		return this;
	}
	done() {
		return new Uint8Array( this.bytes );
	}
}

/*
================
oneAchievement

Snake Slayer: unique category, in progress, one labelled kill
condition at 0 of 1, one reward title.
================
*/
function oneAchievement() {
	return new SnapshotWriter()
		.u16( 1 )
		.u32( 13 ).u8( 2 ).u8( 1 ).u16( 70 ).i64( 1325376000 ).i64( 2145830400 ).str( "Snake Slayer" )
		.u8( 1 ).u32( 26 ).u8( 10 ).u32( 14839 ).u32( 1 ).u32( 0 ).str( "BeakYung The White Viper" )
		.u8( 1 ).u32( 5 ).str( "<Snake Slayer> %s" )
		.done();
}

test("the snapshot decodes every field in order", () => {
	const [row, ...rest] = decodeAchievementSnapshot( oneAchievement() );
	assert.equal( rest.length, 0 );
	assert.deepEqual( row, {
		id: 13,
		category: 2,
		state: 1,
		unlockLevel: 70,
		startUnix: 1325376000,
		endUnix: 2145830400,
		name: "Snake Slayer",
		conditions: [ {
			id: 26,
			kind: 10,
			detail: 14839,
			required: 1,
			progress: 0,
			label: "BeakYung The White Viper"
		} ],
		rewards: [ { titleId: 5, format: "<Snake Slayer> %s" } ]
	} );
});

test("a truncated or overlong snapshot is a protocol error", () => {
	const body = oneAchievement();
	assert.throws( () => decodeAchievementSnapshot( body.subarray( 0, body.length - 1 ) ), /Truncated/ );
	const longer = new Uint8Array( body.length + 1 );
	longer.set( body );
	assert.throws( () => decodeAchievementSnapshot( longer ), /tail/ );
});

test("the feed takes snapshot frames only and its revision rises", () => {
	const window = createAchievementWindow();
	assert.equal( window.receive( { opcode: 0x3fdb, payload: new Uint8Array( 0 ) } ), false );
	assert.equal( window.current(), null );
	assert.equal( window.receive( { opcode: OP_ACHIEVEMENT_WINDOW_SNAPSHOT, payload: oneAchievement() } ), true );
	const first = defined( window.current() );
	assert.equal( first.rows.length, 1 );
	window.clear();
	assert.equal( window.current(), null );
	window.receive( { opcode: OP_ACHIEVEMENT_WINDOW_SNAPSHOT, payload: oneAchievement() } );
	assert.ok( defined( window.current() ).revision > first.revision );
});
