import { geometryFake } from "../helpers/geometry-commands.mjs";
import { defined } from "../helpers/defined.mjs";
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { tableSeats } = await import( "../../src/engine/foundation/gameplay/tavern-dining.ts" );
const seats = tableSeats();
const { createService, ticketFor } = await import( "../../src/engine/foundation/gameplay/table-service.ts" );
const { syncService, serviceFrame } = createService();
/** @type {NonNullable<import("../../src/engine/contracts/gameplay").ServiceState["Trip"]>} */
const trip = {
	Start: 10000,
	Due: 15000,
	GID: 12,
	Seat: 10,
	Slot: 2,
	Stage: "return",
	Keys: [ [ 0, -29, -16, 230, 1.57 ], [ 2, -15, -16, 230, 1.57 ], [ 2.2, -15, -16, 230, 0 ], [
		2.6,
		-15,
		-13.75,
		230,
		0
	] ]
};
test("patron, queued player and late spectator see the same tray in transit", () => {
	let first;
	for ( const [gid, position, delay] of [ [ 12, 1, 0 ], [ 13, 2, 500 ], [ 14, 0, 1000 ] ] ) {
		const snapshot = {
			Trip: trip,
			Idle: 0,
			Now: 10000 + delay,
			received: performance.timeOrigin + delay,
			Position: position
		};
		syncService( snapshot );
		const frame = serviceFrame( 1.5 );
		assert.ok( frame );
		assert.equal( frame.slot, 2 );
		if ( first ) assert.deepEqual( frame, first );
		first = frame;
		assert.equal(
			ticketFor( snapshot, gid, 1.5 )?.stage,
			position === 1 ? "return" : position ? "queued" : undefined
		);
		assert.ok( defined( serviceFrame( 3 ) ).lift > 0 );
	}
	syncService( undefined );
	assert.equal( serviceFrame( 3 ), undefined );
});
test("the waitress keeps the tray in hand when sockets are missing or one frame late", async () => {
	const { createDiningDraw } = await import( "../../src/engine/runtime/renderer/dining-draw.ts" );
	const { tavernCrowd } = await import( "../../src/engine/foundation/gameplay/tavern-crowd.ts" );
	const server = tavernCrowd( 1, 6 ).find( a => a.clip === "inn-service" );
	assert.ok( server );
	const { x, y, z, yaw, regionId } = server.pose;
	const draw = createDiningDraw();
	const gpu = geometryFake( { updateInstances: ( _, matrix ) => matrix } );
	for ( const socket of [ null, { ...server.pose, x: x + 120 } ] ) {
		const rows = [];
		draw.draw( [ server ], regionId, gpu, rows, () => socket );
		const tray = rows[0];
		assert.ok( Math.abs( tray[12] - x - 2.62 * Math.sin( yaw ) ) < .001 );
		assert.ok( Math.abs( tray[14] - z - 2.62 * Math.cos( yaw ) ) < .001 );
		assert.ok( tray[13] > y + 10 && tray[13] < y + 11 );
	}
});
test("a seated player requests a single shop purchase without opening Bram's shop", async () => {
	const { createGameplay } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
	);
	const sent = [];
	const game = createGameplay( f => sent.push( f ) );
	const local = {
		...seats[10].approach,
		gid: 12,
		refObjId: 1907,
		heading: 0,
		kind: "player",
		name: "Guest",
		appearanceState: [ 1, 0, 0 ],
		movementMode: 4
	};
	game.bootstrap( { simulationProtocolVersion: 1, boat: 1 } );
	game.seed( local );
	const publish = ( gid, now ) =>
		game.receive( {
			opcode: 0x3fed,
			payload: new TextEncoder().encode(
				JSON.stringify( { Now: now, Idle: 0, Position: 1, Trip: { ...trip, Stage: "pay", GID: gid } } )
			)
		}, now );
	publish( 13, 10 );
	game.step( 10, local );
	assert.equal( sent.length, 0 );
	publish( 12, 20 );
	game.step( 20, local );
	publish( 12, 21 );
	game.step( 21, local );
	assert.equal( sent.length, 1 );
	assert.deepEqual( [ ...sent[0].payload.slice( 0, 5 ) ], [ 8, 0, 2, 1, 0 ] );
	assert.equal( new DataView( sent[0].payload.buffer ).getUint32( 5, true ), 289618 );
	game.dispose();
});
test("low terrain does not pull the player or other patrons under the raised floor", async () => {
	const { innSurface, innPoint, innClip } = await import( "../../src/engine/foundation/gameplay/tavern-walk.ts" );
	for (
		const [x, z, height] of [ [ -20.82, -10, 230 ], [ 39, -19, 234.3 ], [ -1, -42, 262.5 ], [ 14, 20, 230 ], [
			-73,
			-17,
			230
		] ]
	) {
		const p = innPoint( x, z, 50 );
		assert.ok( Math.abs( defined( innSurface( p ) ).y - height ) < .01 );
		assert.ok( Math.abs( defined( innClip( p, p ) ).y - height ) < .01 );
	}
	assert.equal( defined( innSurface( innPoint( 47, -16, 100 ), 295 ) ).y, 295 );
	assert.equal( innSurface( innPoint( 14, 120, 50 ) ), undefined );
	assert.equal( innSurface( innPoint( -100, 0, 50 ) ), undefined );
});

test("long table orders land opposite the right guest on the inner strip", async () => {
	const { innLocal } = await import( "../../src/engine/foundation/gameplay/tavern-walk.ts" );
	try {
		for ( let i = 22; i < 30; i++ ) {
			const z = seats[i].z, side = i % 2 ? 1 : -1;
			/** @type {import("../../src/engine/contracts/gameplay").WaitressKey[]} */
			const keys = [ [ 0, -5 + side * 6.2, z + 1.7, 230, -side * Math.PI / 2 ] ];
			syncService( {
				Trip: { ...trip, Seat: i, Keys: keys },
				Idle: 0,
				Now: 10000,
				received: performance.timeOrigin,
				Position: 1
			} );
			const at = serviceFrame( 1.25 );
			assert.ok( at );
			assert.equal( at.room, 0 );
			assert.equal( at.lift, 1 );
			assert.equal( at.goal.y, 238.7 );
			assert.ok( Math.abs( innLocal( at.goal ).x + 5 - side * .92 ) < .001 );
			assert.ok( Math.abs( innLocal( at.goal ).z - z ) < .001 );
		}
	} finally {
		syncService( undefined );
	}
});
