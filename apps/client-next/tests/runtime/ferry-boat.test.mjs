import { fleetPacket } from "../helpers/fleet-packet.mjs";
/*
===========================================================================
ferry-boat.test.mjs - ferry controls and water clicks
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { boatOffer, boatDestination, HIRE_BOAT, RETURN_BOAT } = await import(
	"../../src/engine/foundation/gameplay/boat.ts"
);
const { gateRequest } = await import( "../../src/engine/foundation/gameplay/travel.ts" );
const { createDeck, captainPose, shipPose, HELM_Z, MASTS, WHEEL_Z } = await import(
	"../../src/engine/foundation/gameplay/ship-deck.ts"
);
const { ferryBoatGeometry, helmGeometry } = await import( "../../src/engine/foundation/rendering/ferry-boat.ts" );
const { validateGeometry } = await import( "../../src/engine/foundation/rendering/geometry.ts" );
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

const pose = { regionId: 0x62a8, x: 1900, y: 20, z: 100, angle: 0 };
const query = {
	originRegion: pose.regionId,
	terrainDepth: null,
	ray: { start: [ 1900, 120, 100 ], delta: [ 200, -200, 0 ] }
};

test("a water click crosses the sector seam at the surface", () => {
	assert.deepEqual( boatDestination( pose, query ), { ...pose, regionId: 0x62a9, x: 80 } );
	assert.equal( boatDestination( pose, { ...query, ray: { start: [ 0, 120, 0 ], delta: [ 1, 0, 1 ] } } ), null );
});
test("the server rental changes a click from ground picking to sailing", () => {
	const sent = [];
	const game = createGameplay( frame => sent.push( frame ) );
	const local = {
		...pose,
		gid: 12,
		refObjId: 1907,
		heading: 0,
		kind: /** @type {const} */ ("player"),
		name: "Sailor",
		appearanceState: [ 1, 0, 0 ]
	};
	game.bootstrap( { simulationProtocolVersion: 1, boat: 2 } );
	game.seed( local );
	game.command( { kind: "ground-move", query }, 11, undefined, local );
	assert.equal( sent.length, 1 );
	const bytes = Buffer.from( sent[0].payload );
	assert.equal( bytes[5], 1 );
	assert.equal( bytes.readUInt16LE( 6 ), 0x62a9 );
	assert.equal( bytes.readInt16LE( 8 ), 80 );
	assert.equal( bytes.readInt16LE( 10 ), 20 );
	game.command( { kind: "boat-helm" }, 12, undefined, local );
	game.command( { kind: "ground-move", query }, 13, undefined, local );
	assert.equal( sent.length, 1 );
});
test("non-China hire requires opt-in and both targets stay unsigned", () => {
	assert.equal( experimentalOptions( {} ).ferryBoats, false );
	assert.equal( experimentalOptions( { ferryBoats: true } ).ferryBoats, true );
	for ( const target of [ HIRE_BOAT, RETURN_BOAT ] ) {
		const frame = gateRequest( { kind: "travel-gate", gid: 2, type: 2, target } );
		assert.equal( Buffer.from( frame.payload ).readUInt32LE( 5 ), target );
	}
});
test("ship uploads as world geometry with a submerged hull", () => {
	const mesh = ferryBoatGeometry();
	validateGeometry( mesh );
	validateGeometry( helmGeometry() );
	for ( const [axis, size] of [ [ 0, 120 ], [ 2, 430 ] ] ) {
		const values = mesh.positions.filter( ( _, i ) => i % 3 === axis );
		assert.ok( Math.max( ...values ) - Math.min( ...values ) >= size );
	}
	assert.equal( mesh.world, true );
	const heights = mesh.positions.filter( ( _, i ) => i % 3 === 1 );
	assert.ok( Math.min( ...heights ) < 0 && Math.max( ...heights ) > 25 );
});

test("all four China ferries sell without opt-in and charge a reduced launch fee", () => {
	for ( const ref of [ 2011, 2119, 2056, 2120 ] ) {
		assert.equal( boatOffer( ref, false, false ), "Buy a boat (500 gold)" );
		assert.equal( boatOffer( ref, true, false ), "Launch my boat (250 gold)" );
	}
	assert.equal( boatOffer( 3824, true, false ), undefined );
	assert.equal( boatOffer( 3824, true, true ), "Hire a boat (500 gold)" );
});
test("hire sits alongside the normal ferry routes only when enabled", async () => {
	const { npcGid } = await import( "../../src/engine/foundation/gameplay/npc-dialogue.ts" );
	const { npcTalkLayout } = await import( "../../src/engine/foundation/ui/npc-talk.ts" );
	for ( const canHireBoat of [ false, true ] ) {
		const output = npcTalkLayout( {
			state: { phase: "menu", gid: npcGid( 17 ), dialogueRevision: 1 },
			layout: /** @type {any} */ ({
				GDR_NT_TALKBOX: { rect: [ 10, 10, 300, 340 ] },
				GDR_NPCTALK_SCROLL: { rect: [ 320, 20, 16, 320 ] }
			}),
			origin: [ 0, 0 ],
			copy: key => key,
			measure: s => s.length * 6,
			draw: () => [],
			size: () => undefined,
			hover: null,
			pressed: null,
			top: 0,
			canTalk: false,
			canPortal: true,
			boatOffer: boatOffer( 3824, false, canHireBoat )
		} );
		assert.ok( output.controls.some( c => c.id === "npc-portal-open" ) );
		assert.equal(
			output.controls.some( c => c.id === "npc-portal:" + HIRE_BOAT && c.label.includes( "500" ) ),
			canHireBoat
		);
	}
});

test("captain walks down the stairs and around the masts and returns to a turning helm", () => {
	const deck = createDeck( 0 );
	deck.step( 0, 0 );
	deck.toggle();
	deck.walkTo( 16, 200 );
	let time = 0;
	for ( ; time < 7000; time += 50 ) {
		deck.step( time, 0 );
		const { x, z } = deck.snapshot();
		for ( const mast of MASTS ) assert.ok( Math.abs( z - mast ) >= 10 || Math.abs( x ) >= 10 );
	}
	assert.equal( deck.snapshot().z, 200 );
	const actor = captainPose( pose, deck.snapshot() );
	assert.notEqual( actor.regionId, pose.regionId );
	const hull = shipPose( actor, deck.snapshot() );
	assert.equal( hull.regionId, pose.regionId );
	assert.ok( Math.hypot( hull.x - pose.x, hull.y - pose.y, hull.z - pose.z ) < 1e-5 );
	deck.walkTo( 0, WHEEL_Z );
	assert.equal( deck.snapshot().mode, "return" );
	deck.step( time, 16384 );
	assert.ok( Math.abs( deck.snapshot().wheel ) > 0 );
	for ( ; time < 14000; time += 50 ) deck.step( time, 16384 );
	assert.equal( deck.snapshot().mode, "helm" );
	assert.equal( deck.snapshot().z, HELM_Z );
});

test("the upper helm and stairs carry the captain's feet at the correct height", async () => {
	const { deckHeight } = await import( "../../src/engine/foundation/gameplay/ship-deck.ts" );
	const deck = createDeck( 0 );
	assert.equal( captainPose( pose, deck.snapshot() ).y, pose.y + 60 );
	deck.toggle();
	deck.walkTo( 0, 40 );
	for ( let ms = 0; ms <= 5000; ms += 25 ) {
		deck.step( ms, 0 );
		const state = deck.snapshot();
		if ( state.z > -125 && state.z < -93 ) {
			assert.ok( Math.abs( state.x ) >= 30 && Math.abs( state.x ) <= 40 );
			assert.equal( deckHeight( state.z ), 28 - state.z - 93 );
		}
	}
	assert.equal( captainPose( pose, deck.snapshot() ).y, pose.y + 28 );
});

test("wind is periodic and never displaces a pinned seam", async () => {
	const { decodeShip } = await import( "../../src/engine/foundation/rendering/treasure-ship.ts" );
	const bytes = new ArrayBuffer( 4 + 16 + 3 * (12 + 16) + 24 );
	const view = new DataView( bytes );
	view.setUint32( 0, 0x4a4e4b31 );
	let pos = 4;
	for ( const stride of [ 12, 16 ] ) {
		view.setUint32( pos, 3, true );
		view.setUint32( pos + 4, 3, true );
		pos += 8;
		if ( stride === 16 ) {
			view.setUint8( pos + 16 + 12, 100 );
			view.setUint8( pos + 16 + 14, 1 );
		}
		pos += 3 * stride;
		new Uint32Array( bytes, pos, 3 ).set( [ 0, 1, 2 ] );
		pos += 12;
	}
	const model = decodeShip( bytes );
	const first = model.wind( 1.5 );
	assert.equal( first[0], 0 );
	assert.equal( first[3], 2 );
	assert.equal( first[5], -1.5 );
	assert.equal( model.wind( 7.5 )[3], 2 );
	assert.equal( model.cloth.positions[3], 0 );
	assert.throws( () => decodeShip( bytes.slice( 0, -1 ) ) );
});

test("swell carries the helm and captain together while the course stays level", async () => {
	const { shipTransform, helmTransform } = await import( "../../src/engine/foundation/rendering/ferry-boat.ts" );
	const { deckWidth } = await import( "../../src/engine/foundation/gameplay/ship-deck.ts" );
	assert.equal( deckWidth( 230 ), 1 );
	const deck = createDeck( 16384 ).snapshot();
	for ( const seconds of [ .4, 1.8, 4, 9 ] ) {
		const actor = captainPose( pose, deck, seconds );
		const ship = shipPose( actor, deck, seconds );
		const m = shipTransform( ship, actor.regionId );
		const helm = helmTransform( m, .63 );
		assert.ok( Math.abs( ship.y - pose.y ) < .00001 );
		for ( const [axis, value] of [ actor.x, actor.y, actor.z ].entries() ) {
			assert.ok( Math.abs( m[12 + axis] + 60 * m[4 + axis] + HELM_Z * m[8 + axis] - value ) < .001 );
			assert.ok( Math.abs( helm[12 + axis] - value - 10 * m[4 + axis] - 8 * m[8 + axis] ) < .001 );
		}
	}
});

test("wake crosses a sector, fades at rest and resets on warp", async () => {
	const { createWake } = await import( "../../src/engine/foundation/rendering/ship-wake.ts" );
	const wake = createWake(), deck = createDeck( 0 ).snapshot();
	const start = shipPose( captainPose( pose, deck ), deck );
	assert.equal( wake.step( start, pose.regionId ), false );
	assert.equal( wake.step( { ...start, seconds: .1 }, pose.regionId ), false );
	for ( let i = 1; i <= 12; i++ ) {
		const x = start.x + i * 4, sector = Math.floor( x / 1920 );
		assert.ok(
			wake.step( { ...start, regionId: start.regionId + sector, x: x % 1920, seconds: i * .1 }, pose.regionId )
		);
	}
	validateGeometry( wake.geometry );
	assert.ok( wake.geometry.colors?.some( ( v, i ) => i % 4 === 3 && v > .1 ) );
	assert.ok( wake.geometry.positions.every( ( v, i ) => i % 3 !== 0 || Math.abs( v - 1730 ) < 90 ) );
	assert.equal( wake.step( { ...start, x: 400, seconds: 1.3 }, pose.regionId ), false );
	assert.equal( wake.step( { ...start, x: 410, seconds: 1.4 }, pose.regionId ), true );
	assert.equal( wake.step( { ...start, x: 410, seconds: 8 }, pose.regionId ), false );
});

test("a nearby player boards and walks on a moving ship without helm access", async () => {
	const { PASSENGER_OPCODE, FLEET_OPCODE, BOARD_BOAT } = await import(
		"../../src/engine/foundation/gameplay/fleet.ts"
	);
	const sent = [];
	const game = createGameplay( frame => sent.push( frame ) );
	const local = {
		...pose,
		gid: 23,
		refObjId: 1907,
		heading: 0,
		kind: "player",
		name: "Guest",
		appearanceState: [ 1, 0, 0 ]
	};
	const captain = { gid: 12, x: 0, z: -141, facing: 0, walking: false };
	const guest = { gid: 23, x: 20, z: -48, facing: 0, walking: false };
	const ship = { gid: 12, name: "Sailor", pose, board: true, crew: [ captain ] };
	const publish = ( rows, now ) => game.receive( { opcode: FLEET_OPCODE, payload: fleetPacket( rows ) }, now );
	game.bootstrap( { simulationProtocolVersion: 1, boat: 1 } );
	game.seed( local );
	publish( [ ship ], 10 );
	game.step( 10, local );
	assert.ok( game.canBoard( 12 ) );
	assert.equal(
		Buffer.from( gateRequest( { kind: "travel-gate", gid: 12, type: 2, target: BOARD_BOAT } ).payload )
			.readUInt32LE( 5 ),
		0xfffffffd
	);
	const transfer = ( captain, now ) =>
		game.receive( {
			opcode: PASSENGER_OPCODE,
			payload: new TextEncoder().encode( JSON.stringify( { captain, pose } ) )
		}, now );
	transfer( 12, 75 );
	assert.equal( game.isPassenger(), true );
	assert.ok( game.take()?.ships?.[0]?.crew.some( m => m.gid === local.gid ) );
	const aboard = { ...ship, board: false, crew: [ captain, guest ] };
	publish( [ aboard ], 100 );
	game.step( 100, local );
	assert.equal( game.canBoard( 12 ), false );
	game.command( { kind: "boat-helm" }, 101, undefined, local );
	game.command( { kind: "ground-move", query }, 102, undefined, local );
	publish( [ { ...aboard, pose: { ...pose, x: 20, regionId: pose.regionId + 1 } } ], 200 );
	game.step( 200, local );
	const state = game.take();
	assert.ok( state?.deck && state.pose );
	assert.equal( state.passenger, true );
	assert.equal( state.deck.mode, "walk" );
	assert.equal( state.pose.regionId, pose.regionId + 1 );
	assert.equal( state.pose.x, 20 );
	assert.ok( state.deck.walking );
	assert.ok( sent.length >= 2 );
	for ( const frame of sent ) {
		assert.equal( frame.payload[4], 0xed );
		assert.equal( Buffer.from( frame.payload ).readUInt32LE( 0 ), 23 );
	}
	transfer( 0, 250 );
	const ashore = game.take();
	assert.ok( ashore?.ships?.[0] );
	assert.equal( ashore.passenger, false );
	assert.ok( !ashore.ships[0].crew.some( m => m.gid === local.gid ) );
	assert.equal( ashore.boat, 1 );
	assert.equal( ashore.deck, undefined );
	assert.deepEqual( ashore.pose, pose );
	publish( [], 300 );
	game.step( 300, local );
	assert.deepEqual( game.take()?.ships, [] );
});

test("captain and spectator see the passenger walk while the hull turns", () => {
	const captain = {
		...pose,
		gid: 12,
		refObjId: 1907,
		heading: 0,
		kind: "player",
		name: "Sailor",
		appearanceState: [ 1, 0, 0 ]
	};
	const observer = { ...captain, gid: 31, name: "Observer" };
	const game = createGameplay( () => {} );
	const shore = createGameplay( () => {} );
	game.bootstrap( { simulationProtocolVersion: 1, boat: 2 } );
	game.seed( captain );
	shore.bootstrap( { simulationProtocolVersion: 1, boat: 1 } );
	shore.seed( observer );
	function update( now, x ) {
		const ship = {
			gid: 12,
			name: "Sailor",
			pose: { ...pose, angle: x * 100 },
			crew: [
				{ gid: 12, x: 0, z: -141, walking: false, facing: 0 },
				{ gid: 23, x, z: 20, walking: true, facing: 1 }
			]
		};
		const frame = { opcode: 0x3fef, payload: fleetPacket( [ ship ] ) };
		game.receive( frame, now );
		shore.receive( frame, now );
		game.step( now, captain );
		shore.step( now, observer );
		const a = game.take(), b = shore.take();
		assert.ok( a?.deck && b && a.ships?.[0]?.crew[1] );
		assert.deepEqual( a.ships, b.ships );
		assert.equal( a.deck.mode, "helm" );
		assert.equal( b.deck, undefined );
		return a.ships[0].crew[1].x;
	}
	assert.equal( update( 100, 10 ), 10 );
	const partial = update( 150, 16 );
	assert.ok( partial > 10 && partial < 16 );
	assert.equal( update( 250, 16 ), 16 );
});
