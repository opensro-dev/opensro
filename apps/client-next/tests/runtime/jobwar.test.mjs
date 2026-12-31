/*
===========================================================================

jobwar.test.mjs - the client reads the job war Behemoth row

The server's first-sight row for the job war Behemoth (logged by the Go
test TestJobWarSpawnPayload) is a transport with no owner. The
client's own spawn decoder and transport attack rules decide what each
job may do with it: only a thief may attack it.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";

async function load( file ) {
	return import( sourceFileUrl( path.join( root, file ) ).href );
}
const { decodeCharacterSpawn } = await load( "src/engine/foundation/gameplay/character-spawn.ts" );
const { canAttackCos, cosInteraction } = await load( "src/engine/foundation/gameplay/player-attack.ts" );
const { gmRequest } = await load( "src/engine/foundation/gameplay/gm-command.ts" );

// The job war Behemoth's first-sight row: a transport with no owner.
const SPAWN_HEX = "cc570000811a06005e6500007d430000aa420080e043000000010000000000000000a041" +
	"0000f0410000c8420001000007004361726176616e01000000000000";
// COS type word, band 2 (transport): the client's classification of COS_T_BEHEMOTH.
const TRANSPORT_TID_WORD = 0x1c6 | 2 << 11;
const TRADER = 1, THIEF = 2, HUNTER = 3;

/*
================
contextFor

A level-50 local player in the given job hold (0 = no job).
================
*/
function contextFor( holdType ) {
	const local = {
		gid: 1,
		kind: "local-player",
		name: "Local",
		level: 50,
		arenaTeam: 255,
		holdType: holdType || undefined
	};
	return {
		local,
		social: { localName: "Local", self: 1, leader: 0, members: [], guild: null },
		fortress: { worldId: 1, worlds: [], fortresses: [], wars: [], registered: [], listId: 0 },
		capeTeam: () => undefined
	};
}

test("the Behemoth row decodes as an ownerless trader transport", () => {
	const row = decodeCharacterSpawn( Buffer.from( SPAWN_HEX, "hex" ), "cos", TRANSPORT_TID_WORD, true );
	assert.equal( row.refObjId, 22476 );
	assert.equal( row.kind, "cos" );
	assert.equal( row.ownerName, "Caravan" );
	assert.equal( row.holdType, TRADER );
	assert.equal( row.ownerGid, 0 );
	assert.equal( row.regionId, 0x655e );
});

test("only a thief may attack it, by click and by interaction", () => {
	const row = decodeCharacterSpawn( Buffer.from( SPAWN_HEX, "hex" ), "cos", TRANSPORT_TID_WORD, true );
	const target = { ...row, tidWord: TRANSPORT_TID_WORD };
	const relations = { entity: () => undefined, rider: () => undefined };
	for ( const [hold, want] of [ [ 0, false ], [ TRADER, false ], [ THIEF, true ], [ HUNTER, false ] ] ) {
		const c = contextFor( hold );
		assert.equal( canAttackCos( target, c, false, relations ), want, `hold ${hold} canAttackCos` );
		assert.equal( cosInteraction( target, c, false, relations ), want, `hold ${hold} cosInteraction` );
	}
});

test("/JOBWAR rides /LOADMONSTER of the Behemoth: count is the value, type the operation", () => {
	const sent = line => {
		const frame = gmRequest( line );
		if ( !frame ) return null;
		const view = new DataView( frame.payload.buffer );
		return [ frame.payload[0], view.getUint32( 1, true ), frame.payload[5], frame.payload[6] ];
	};
	const ops = {
		start: 1,
		here: 2,
		stop: 3,
		heal: 4,
		"aoe on": 5,
		"AOE off": 6,
		status: 7,
		mark: 8,
		reload: 9,
		"record on": 10,
		"record off": 11,
		ferry: 12,
		"immune on": 13,
		"immune off": 14,
		who: 15,
		settle: 16
	};
	for ( const [word, op] of Object.entries( ops ) ) {
		assert.deepEqual( sent( "/jobwar " + word ), [ 6, 22476, 0, op ], word );
	}
	assert.deepEqual( sent( "/JOBWAR start 1" ), [ 6, 22476, 1, 1 ] );
	assert.deepEqual( sent( "/jobwar start 255" ), [ 6, 22476, 255, 1 ] );
	assert.deepEqual( sent( "/jobwar animal 4" ), [ 6, 22476, 4, 17 ], "the next caravans' animal" );
	assert.deepEqual( sent( "/JOBWAR animal 0" ), [ 6, 22476, 0, 17 ], "drawn again" );
	const tunes = { damage: 20, heaps: 21, qty: 22, cooldown: 23, radius: 24, contribution: 25 };
	for ( const [word, op] of Object.entries( tunes ) ) {
		assert.deepEqual( sent( "/jobwar tune " + word + " 7" ), [ 6, 22476, 7, op ], word );
	}
	assert.deepEqual( sent( "/caravan debug" ), [ 6, 22476, 0, 19 ] );
	assert.deepEqual( sent( "/jobwar restart" ), [ 6, 22476, 0, 18 ] );
	for ( const op of [ "start", "restart", "stop", "debug" ] ) {
		assert.deepEqual( sent( "/caravan " + op ), sent( "/jobwar " + op ) );
	}
	assert.deepEqual( sent( "/jobwar tune radius 60" ), [ 6, 22476, 60, 24 ] );
	assert.deepEqual( sent( "/jobwar tune cooldown 0" ), [ 6, 22476, 0, 23 ] );
	for (
		const bad of [
			"/jobwar",
			"/jobwar start 256",
			"/jobwar go",
			"/jobwar aoe",
			"/jobwar tune damage",
			"/jobwar tune qty 300",
			"/jobwar tune speed 3",
			"/jobwar damage 10"
		]
	) {
		assert.equal( sent( bad ), null, bad );
	}
});

test("the object-list row (0x3417, no state byte) decodes as the same ownerless transport", () => {
	const row = decodeCharacterSpawn(
		Buffer.from( SPAWN_HEX.slice( 0, -2 ), "hex" ),
		"cos",
		TRANSPORT_TID_WORD,
		false
	);
	assert.equal( row.refObjId, 22476 );
	assert.equal( row.ownerName, "Caravan" );
	assert.equal( row.ownerGid, 0 );
	assert.equal( row.holdType, 1 );
	assert.throws( () => decodeCharacterSpawn( Buffer.from( SPAWN_HEX, "hex" ), "cos", TRANSPORT_TID_WORD, false ) );
});

test("the 0x3FD6 marker roster is read only by the job war map owner and sits on the minimap ring", async () => {
	const { createBetaPlayerMap, OP_JOB_WAR_MAP } = await load(
		"src/engine/runtime/simulation/worker/session/world/gameplay/beta-map/beta-map.ts"
	);
	const { minimapJobWar } = await load( "src/engine/foundation/ui/minimap-markers.ts" );
	const name = new TextEncoder().encode( "Caravan" ), payload = new Uint8Array( 2 + 15 + name.length );
	const v = new DataView( payload.buffer );
	v.setUint16( 0, 1, true );
	v.setUint32( 2, 412769, true );
	v.setUint16( 6, 26262, true );
	v.setFloat32( 8, 900, true );
	v.setFloat32( 12, 1500, true );
	payload[16] = name.length;
	payload.set( name, 17 );
	const frame = { opcode: OP_JOB_WAR_MAP, payload };
	assert.equal( createBetaPlayerMap().receive( frame ), false, "the beta roster ignores it" );
	const map = createBetaPlayerMap( OP_JOB_WAR_MAP );
	assert.equal( map.receive( frame ), true );
	assert.deepEqual( map.players(), [ { gid: 412769, regionId: 26262, x: 900, z: 1500, name: "Caravan" } ] );
	const far = minimapJobWar(
		{ regionId: 26262, x: 100, y: 0, z: 100, angle: 0 },
		{ jobWar: map.players() },
		192
	);
	assert.equal( far.length, 1 );
	assert.ok( Math.abs( Math.hypot( far[0].x, far[0].y ) - 47 ) < 0.01, "held on the ring" );
});

test("only an ownerless caravan animal is the war's, drawn twice as large", async () => {
	const { jobWarCaravan, jobWarScale, JOB_WAR_SCALE } = await load( "src/engine/foundation/gameplay/jobwar.ts" );
	for ( const refObjId of [ 22476, 22475, 23249, 23257 ] ) {
		assert.equal( jobWarCaravan( { kind: "cos", refObjId, ownerGid: 0 } ), true, `animal ${refObjId}` );
		assert.equal( jobWarCaravan( { kind: "cos", refObjId } ), true );
		assert.equal(
			jobWarCaravan( { kind: "cos", refObjId, ownerGid: 0x01000042 } ),
			false,
			"a player's transport"
		);
		assert.equal( jobWarCaravan( { kind: "monster", refObjId } ), false );
	}
	assert.equal( jobWarCaravan( { kind: "cos", refObjId: 3914, ownerGid: 0 } ), false, "another transport" );
	assert.equal( jobWarScale( { kind: "cos", refObjId: 22476, ownerGid: 0 } ), JOB_WAR_SCALE );

	assert.equal( jobWarScale( { kind: "cos", refObjId: 22476, ownerGid: 0x01000042 } ), 1, "a trader's own Behemoth" );
	for ( const refObjId of [ 22475, 23249, 23257 ] ) {
		assert.equal( jobWarScale( { kind: "cos", refObjId, ownerGid: 0 } ), JOB_WAR_SCALE, `animal ${refObjId}` );
	}
});

test("goods the caravan shed read as the caravan's, not as the server's marker", async () => {
	const { jobWarGoodsOwner, JOB_WAR_GOODS_OWNER_LABEL } = await load( "src/engine/foundation/gameplay/jobwar.ts" );
	const { decodeGroundItem } = await load( "src/engine/foundation/gameplay/ground-item.ts" );
	assert.equal( jobWarGoodsOwner( "jobwar:20261124-1520-donwhang-hotan" ), JOB_WAR_GOODS_OWNER_LABEL );
	assert.equal( JOB_WAR_GOODS_OWNER_LABEL, "Caravan" );
	assert.equal( jobWarGoodsOwner( "Merchant_01" ), "Merchant_01", "a trader's alias stays" );
	// A trade goods ground row (TID 3.3.8, type word 0x46c) whose owner string
	// is the marker the server stamps on the run's goods.
	const marker = Buffer.from( "jobwar:20261124-1520-donwhang-hotan", "latin1" );
	const head = Buffer.alloc( 6 );
	head.writeUInt32LE( 1234, 0 );
	head.writeUInt16LE( marker.length, 4 );
	const tail = Buffer.from( "e39304004f6b00000000000000000000000000000000", "hex" );
	const row = Buffer.concat( [ head, marker, tail ] );
	assert.equal( decodeGroundItem( row, 0x46c, false, "Specialty" ).name, "Specialty(*Caravan)" );
});

test("a caravan's walk and run cycles follow its speed and drawn scale; other actors keep rate 1", async () => {
	const { jobWarStrideRate } = await load( "src/engine/foundation/gameplay/jobwar.ts" );
	const caravan = ( refObjId, ownerGid = 0 ) => ({ kind: "cos", refObjId, ownerGid, walkSpeed: 20, runSpeed: 35 });
	const close = ( a, b ) => Math.abs( a - b ) < 1e-9;
	// Run at the route's 35: speed over the authored run speed, over the scale.
	assert.ok( close( jobWarStrideRate( caravan( 22476 ), true ), 35 / 30 / 2 ), "the Behemoth (x2, authored 30)" );
	assert.ok( close( jobWarStrideRate( caravan( 22475 ), true ), 35 / 40 / 2 ), "the Dark Lizard (x2, authored 40)" );
	assert.ok(
		close( jobWarStrideRate( caravan( 23249 ), true ), 35 / 42 / 2 ),
		"the White Elephant (x2, authored 42)"
	);
	assert.ok( close( jobWarStrideRate( caravan( 23257 ), true ), 35 / 42 / 2 ), "the Rhinoceros (x2, authored 42)" );
	// Walk at the authored 20: only the scale.
	assert.equal( jobWarStrideRate( caravan( 22475 ), false ), 0.5 );
	assert.equal( jobWarStrideRate( caravan( 23257 ), false ), 0.5 );
	assert.equal( jobWarStrideRate( caravan( 22475, 0x01000042 ), true ), 1, "a trader's own Lizard" );
	assert.equal( jobWarStrideRate( { kind: "cos", refObjId: 22475, ownerGid: 0 }, true ), 0.5, "no speed sent" );
});

test("only the current unowned caravan displays the server cargo status", async () => {
	const { jobWarTargetLabel } = await load( "src/engine/foundation/gameplay/jobwar.ts" );
	const target = { gid: 23, kind: "cos", refObjId: 23257, ownerGid: 0 };
	const signs = [ { gid: 23, name: "Empty - immune" } ];
	assert.equal( jobWarTargetLabel( target, signs ), "Empty - immune" );
	assert.equal( jobWarTargetLabel( { ...target, ownerGid: 32 }, signs ), undefined );
	assert.equal( jobWarTargetLabel( { ...target, gid: 24 }, signs ), undefined );
	assert.equal( jobWarTargetLabel( target, [ { gid: 23, name: "Caravan" } ] ), undefined );
});
