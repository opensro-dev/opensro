/*
===========================================================================

structure-gate-watcher.test.mjs - a pulley's gate state reaches the gate in view

When a pulley moves a gate, every resident of the fortress world gets the
0x3887 0xB structure state row (client 76C870 case 0xB ->
CICATStruct_OnFortressWarState 4F7BF0), which sets the state word that
drives the gate motion (structure-gate.ts). The world core hands a frame to
the entity table only when gameplay leaves it, and gameplay folded the row
into its fortress zones and kept it, so a watcher's gate stayed as it
spawned until it left view and came back.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createWorldCore } = await import( "../../src/engine/runtime/simulation/worker/session/world/core.ts" );

const GATE_GID = 900, GATE_REF = 19525, GATE_TID = 0x2c6, ZONE = 88, FORTRESS = 1;
const SPAWN_OPCODE = 0x30d7, WAR_STATE_OPCODE = 0x3887, STRUCTURE_STATE = 0x0b;
const GATE_OPEN = 2;

/*
================
gateSpawn

A shut gate's single spawn row (client 4FA0B0): hit points, zone and state
before the shared standing block, then the appear byte.
================
*/
function gateSpawn() {
	const head = Buffer.alloc( 14 );
	head.writeUInt32LE( GATE_REF, 0 );
	head.writeUInt32LE( 2000, 4 );
	head.writeUInt32LE( ZONE, 8 );
	head.writeUInt16LE( 0, 12 );
	const block = Buffer.alloc( 40 );
	block.writeUInt32LE( GATE_GID, 0 );
	block.writeUInt16LE( 17991, 4 );
	block.writeFloatLE( 849, 6 );
	block.writeFloatLE( 1065, 14 );
	block[21] = 2;
	block.writeFloatLE( 10, 28 );
	block.writeFloatLE( 20, 32 );
	block.writeFloatLE( 100, 36 );
	const name = Buffer.from( "Gate" ), length = Buffer.alloc( 2 );
	length.writeUInt16LE( name.length );
	return Buffer.concat( [ head, block, Buffer.from( [ 0, 1 ] ), length, name, Buffer.from( [ 0 ] ) ] );
}

/*
================
gateState

The server's EncodeStructureState3887 row: [0xB][fortress][gid][zone][state].
================
*/
function gateState( state ) {
	const p = Buffer.alloc( 15 );
	p[0] = STRUCTURE_STATE;
	p.writeUInt32LE( FORTRESS, 1 );
	p.writeUInt32LE( GATE_GID, 5 );
	p.writeUInt32LE( ZONE, 9 );
	p.writeUInt16LE( state, 13 );
	return p;
}

/*
================
gateRecord

The gate as the entity table last published it.
================
*/
function gateRecord( core ) {
	let gate;
	for ( let batch = core.take(); batch; batch = core.take() ) {
		for ( const event of batch.events ) {
			if ( (event.kind === "spawn" || event.kind === "state") && event.entity.gid === GATE_GID ) {
				gate = event.entity;
			}
		}
		core.ack( batch.sequence );
	}
	return gate;
}

test("a watcher's gate takes the pulley's state row while it stays in view", () => {
	const core = createWorldCore( () => {} );
	core.bootstrap( {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [ { refObjId: GATE_REF, kind: "structure", tidWord: GATE_TID } ],
		localPlayerEntry: { startProfile: { regionId: 17991, x: 849, y: 0, z: 1065, angle: 0 } }
	} );
	core.receive( { opcode: SPAWN_OPCODE, payload: gateSpawn() }, 0 );
	assert.equal( gateRecord( core )?.structureState, 0, "the gate did not spawn shut" );
	core.receive( { opcode: WAR_STATE_OPCODE, payload: gateState( GATE_OPEN ) }, 0 );
	assert.equal( gateRecord( core )?.structureState, GATE_OPEN, "the watcher's gate kept its spawn state" );
});
