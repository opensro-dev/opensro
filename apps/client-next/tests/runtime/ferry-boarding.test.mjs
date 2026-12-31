import { fleetPacket } from "../helpers/fleet-packet.mjs";
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createDeck, WHEEL_Z, HELM_Z } = await import(
	"../../src/engine/foundation/gameplay/ship-deck.ts"
);
const { createFleet } = await import( "../../src/engine/foundation/gameplay/fleet.ts" );

test("boarding spots connect to the wheel without giving passengers control", () => {
	for ( const z of [ -48, 42, 66, -76, 2, 22, 92 ] ) {
		for ( const x of [ 20, -20, 39, -39 ] ) {
			const deck = createDeck( 0, true, false, { x, z } );
			assert.equal( deck.snapshot().x, x );
			assert.equal( deck.snapshot().z, z );
			deck.walkTo( 0, WHEEL_Z );
			for ( let t = 0; t <= 9000; t += 100 ) deck.step( t, 0 );
			const state = deck.snapshot();
			assert.equal( state.mode, "walk" );
			assert.equal( state.z, HELM_Z );
			assert.equal( state.x, Math.sign( x ) * 17 );
		}
	}
});
test("the confirmed boarding spot remains stable before the next fleet update", () => {
	const pose = { x: 10, y: 50, z: 10, angle: 0, regionId: 0x609c };
	const fleet = createFleet();
	fleet.receive( fleetPacket( [ { gid: 1, crew: [], pose } ] ) );
	fleet.transfer( 2, 1, pose, { x: -39, z: 66 } );
	fleet.step( 100 );
	const rider = fleet.snapshot()[0].crew[0];
	assert.deepEqual( [ rider.gid, rider.x, rider.z ], [ 2, -39, 66 ] );
});
