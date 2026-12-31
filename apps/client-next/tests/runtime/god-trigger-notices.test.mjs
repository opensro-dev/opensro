/*
===========================================================================

god-trigger-notices.test.mjs - the Forgotten World trigger frames

Loads the TypeScript sources directly through the shared native loader so
the test exercises the decoder the client ships.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { eventZoneState, gateZoneChange, godTriggerNotice } = await import(
	"../../src/engine/foundation/gameplay/god-trigger-notices.ts"
);
const { spawnedZoneEnabled } = await import( "../../src/engine/foundation/gameplay/character-spawn.ts" );
const { createHudMessages } = await import( "../../src/engine/runtime/ui/hud/messages.ts" );
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

/*
================
notice
================
*/
function notice( window, key ) {
	const body = new TextEncoder().encode( key );
	const payload = new Uint8Array( 5 + body.length );
	new DataView( payload.buffer ).setUint16( 0, 0x0c1c, true );
	payload[2] = window;
	new DataView( payload.buffer ).setUint16( 3, body.length, true );
	payload.set( body, 5 );
	return payload;
}

test("trigger notices route the notify and system windows", () => {
	const key = "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR";
	assert.deepEqual( godTriggerNotice( 0x300c, notice( 1, key ) ), {
		key,
		value: 0,
		nativeType: 0,
		banner: true,
		bannerOnly: true
	} );
	assert.deepEqual( godTriggerNotice( 0x300c, notice( 2, key ) ), { key, value: 0, nativeType: 5 } );
	assert.equal( godTriggerNotice( 0x300c, notice( 3, key ) ), null );
	assert.equal( godTriggerNotice( 0x3058, notice( 1, key ) ), null );
	const wrong = notice( 1, key );
	wrong[0] = 0x1d;
	assert.equal( godTriggerNotice( 0x300c, wrong ), null );
	assert.throws( () => godTriggerNotice( 0x300c, new Uint8Array( [ 0x1c, 0x0c, 1 ] ) ) );
	assert.throws( () => godTriggerNotice( 0x300c, new Uint8Array( [ 0x1c, 0x0c, 1, 5, 0, 0x41 ] ) ) );
});

test("the layer-close alert reads its minutes byte", () => {
	assert.deepEqual( godTriggerNotice( 0x300c, new Uint8Array( [ 0x1a, 0x0c, 60 ] ) ), {
		key: "UIIT_PORT_INSTANCE_CLOSE_ALERT",
		value: 60,
		nativeType: 0,
		banner: true
	} );
	assert.throws( () => godTriggerNotice( 0x300c, new Uint8Array( [ 0x1a, 0x0c ] ) ) );
	assert.throws( () => godTriggerNotice( 0x300c, new Uint8Array( [ 0x1a, 0x0c, 5, 0 ] ) ) );
});

test("event zone state reads only the OBJECT kind", () => {
	const payload = Uint8Array.from( [ 0x04, 0x03, 0x02, 0x01, 0x10, 0x01 ] );
	assert.deepEqual( eventZoneState( payload ), { gid: 0x01020304, kind: 0x10, flag: 1 } );
	assert.equal( eventZoneState( Uint8Array.from( [ 0, 0, 0, 0, 0x11, 1 ] ) ), null );
	assert.equal( eventZoneState( Uint8Array.from( [ 0, 0, 0, 0, 0x11 ] ) ), null );
	assert.throws( () => eventZoneState( Uint8Array.of( 1, 2, 3 ) ) );
	assert.throws( () => eventZoneState( Uint8Array.from( [ 0, 0, 0, 0, 0x10 ] ) ) );
});

test("gameplay queues both trigger notice windows", () => {
	const g = createGameplay( () => {} );
	g.bootstrap( {} );
	g.seed( {
		gid: 1,
		refObjId: 1,
		kind: "local-player",
		regionId: 25000,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		name: "Owner",
		countryByte9c: 0
	} );
	g.take();
	const key = "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR";
	assert.equal( g.receive( { opcode: 0x300c, payload: notice( 2, key ) }, 0 ), false );
	const state = g.take();
	const system = defined( defined( state ).notices ).at( -1 );
	assert.equal( system?.key, key );
	assert.equal( system?.nativeType, 5 );
	g.receive( { opcode: 0x300c, payload: notice( 1, key ) }, 0 );
	const banner = defined( defined( g.take() ).notices ).at( -1 );
	assert.equal( banner?.banner, true );
	assert.equal( banner?.bannerOnly, true );
});

test("the notify window is banner-only and the system window is a log line", () => {
	const hud = createHudMessages( () => 0 );
	const copy = () => "The blocked door has been opened.";
	const key = "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR";
	assert.deepEqual(
		hud.step( 0, [], 1, undefined, [ defined( godTriggerNotice( 0x300c, notice( 1, key ) ) ) ], copy ),
		[]
	);
	const rows = hud.step( 0, [], 1, undefined, [ defined( godTriggerNotice( 0x300c, notice( 2, key ) ) ) ], copy );
	assert.equal( rows.length, 1 );
	assert.equal( rows[0].value, "The blocked door has been opened." );
});

test("live gate visibility and click-through match a fresh spawn", () => {
	const open = gateZoneChange( undefined, 1 );
	assert.deepEqual( open, { zoneEnabled: true, structureState: 2 } );
	assert.equal( spawnedZoneEnabled( "structure", 4 << 11, open.structureState ), open.zoneEnabled );
	assert.deepEqual( gateZoneChange( open.structureState, 1 ), open );
	assert.deepEqual( gateZoneChange( open.structureState, 0 ), { zoneEnabled: false, structureState: 0 } );
	assert.deepEqual( gateZoneChange( 3, 0 ), { zoneEnabled: false, structureState: 1 } );
});

test("only GOD gate spawn rows carry the open zone flag", () => {
	assert.equal( spawnedZoneEnabled( "structure", 3 << 11, 2 ), false );
	assert.equal( spawnedZoneEnabled( "structure", 3 << 11, 3 ), false );
	assert.equal( spawnedZoneEnabled( "structure", 4 << 11, 2 ), true );
	assert.equal( spawnedZoneEnabled( "structure", 4 << 11, 0 ), false );
	assert.equal( spawnedZoneEnabled( "monster", 4 << 11, 2 ), false );
});
