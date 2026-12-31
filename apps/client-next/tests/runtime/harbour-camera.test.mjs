import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { cabinDistance, hallDistance } = await import( "../../src/engine/runtime/world/world-camera.ts" );
const { innPoint } = await import( "../../src/engine/foundation/gameplay/tavern-walk.ts" );

test( "walking at the wheel keeps the camera in front of the stern cabin as the ship turns", () => {
	for ( const yaw of [ 0, Math.PI / 4, Math.PI, -2 ] ) {
		const deck = { x: 0, z: -141, yaw };
		assert.ok( cabinDistance( deck, yaw + Math.PI, .32, 64 ) < 9 );
		assert.equal( cabinDistance( deck, yaw, .32, 64 ), 64 );
		assert.equal( cabinDistance( { ...deck, x: 40 }, yaw + Math.PI, .32, 64 ), 64 );
	}
} );

test( "long zoom clears the enclosed stairs, rear wall and gallery beams", () => {
	const rear = 3 * Math.PI / 4;
	assert.ok( hallDistance( innPoint( 14, -17, 230 ), rear, .4, 100 ) < 80 );
	assert.ok( hallDistance( innPoint( 12, -42, 295 ), rear, .4, 100 ) < 45 );
	assert.equal( hallDistance( innPoint( 14, -17, 230 ), rear, .4, 48 ), 48 );
} );
