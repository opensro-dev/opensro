import { radians } from "../../src/engine/foundation/math/angles.ts";
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { berths: berthPositions, innPoint, innLocal, landingAt } = await import(
	"../../src/engine/foundation/gameplay/tavern-walk.ts"
);
const berths = berthPositions();
const { gangwayTransforms, shipTransform } = await import( "../../src/engine/foundation/rendering/ferry-boat.ts" );
const { regionRelativeXZ } = await import( "../../src/engine/foundation/world/world-space.ts" );

test("Every gangway is continuous at the shore hinge, knuckle and rocking deck", () => {
	for ( const region of [ 0x609c, 0x609b, 0x619c ] ) {
		for ( let frame = -1; frame < 360; frame++ ) {
			const fleet = frame < 0 ?
				[] :
				berths.map( p => ({ ...p, yaw: radians( Math.PI / 4 ), seconds: frame / 60 }) );
			const matrices = gangwayTransforms( fleet, region );
			assert.equal( matrices.length, 320 );
			for ( const [i, point] of berths.entries() ) {
				const { x, z } = innLocal( point );
				const [u, v] = regionRelativeXZ( region, innPoint( x, z - 14, 78 ) );
				const [a, b] = regionRelativeXZ( region, landingAt( point ) );
				const m = matrices.subarray( 32 * i, 32 * i + 32 );
				const ship = frame >= 0 ? shipTransform( fleet[i], region ) : null;
				for ( let k = 0; k < 3; k++ ) {
					assert.ok( Math.abs( m[12 + k] - [ u, 78, v ][k] ) < .001 );
					assert.ok( Math.abs( m[12 + k] + m[8 + k] - m[28 + k] ) < .001 );
					const toe = ship ? ship[12 + k] + 51 * ship[k] + 28.12 * ship[4 + k] : [ a, 78, b ][k];
					assert.ok( Math.abs( m[28 + k] + m[24 + k] - toe ) < .001 );
				}
			}
		}
	}
});
