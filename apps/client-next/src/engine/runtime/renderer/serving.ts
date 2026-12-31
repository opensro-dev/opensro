import type { Geometry } from "@/engine/contracts/geometry";
import { identity, placement } from "@/engine/foundation/rendering/world-math";
import { innPoint } from "@/engine/foundation/gameplay/tavern-walk";
import { radians } from "@/engine/foundation/math/angles";

// Revolve painted wood and ceramic profiles, with a bright lip on each rim.
function mesh( tray: boolean, slot = -1 ): Geometry {
	const p: number[] = [], c: number[] = [], indices: number[] = [];
	function ring( x: number, z: number, y: number, r: number, h: number, top: number, rgb: number ) {
		const base = p.length / 3;
		for ( let i = 0; i < 24; i++ ) {
			const a = i * Math.PI / 12, light = .82 + .17 * Math.cos( a + .6 );
			for ( const [radius, height] of [ [ r, y ], [ top, y + h ] ] as const ) {
				p.push( x + radius * Math.cos( a ), height, z + radius * Math.sin( a ) );
				c.push( (rgb >> 16) * light / 255, ((rgb >> 8) & 255) * light / 255, (rgb & 255) * light / 255, 1 );
			}
			const j = base + i * 2, k = base + (i + 1) % 24 * 2;
			indices.push( j, k, k + 1, j, k + 1, j + 1 );
		}
	}
	if ( tray ) {
		ring( 0, 0, 0, 0, .03, 2.52, 0x842817 );
		ring( 0, 0, .03, 2.52, .25, 2.65, 0x57160c );
		ring( 0, 0, .28, 2.65, .085, 2.67, 0xf6ba53 );
	} else {
		if ( slot < 2 ) {
			ring( 0, .64, 0, .48, .72, 1.04, 0xc3e6dc );
			ring( 0, .64, .72, 1.04, .09, 1.06, 0x236083 );
			ring( 0, .64, .81, 1.06, 0, 0, 0xd18c35 );
			if ( slot !== 1 ) {
				for ( const [x, z] of [ [ -.45, .47 ], [ .42, .45 ], [ 0, 1.03 ] ] as const ) {
					ring( x, z, .81, .39, .29, .26, 0xffedb5 );
					ring( x, z, 1.1, .26, .1, 0, 0xfffadc );
				}
			}
		}
		if ( slot === -1 || slot >= 2 ) {
			ring( 0, -.96, 0, .36, .91, .56, 0x4ca49a );
			ring( 0, -.96, .91, .56, .08, .56, 0xffde86 );
			ring( 0, -.96, .99, .56, 0, 0, slot === 2 ? 0xf9eac7 : 0x8e4520 );
		}
	}
	return {
		positions: new Float32Array( p ),
		colors: new Float32Array( c ),
		indices: new Uint32Array( indices ),
		instances: identity(),
		transform: identity(),
		world: true,
		material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: false, doubleSided: true, unlit: true }
	};
}
export const servings = [
	mesh( true ),
	mesh( false ),
	mesh( false ),
	...[ 0, 1, 2, 3 ].map( slot => mesh( false, slot ) )
];
// Ease both ends of a hand-off, lifting the crockery over the tray lip
// before setting it down. The final matrix no longer follows the hands.
export function placeDish( tray: Float32Array, table: Float32Array, phase: number, offset = 0 ) {
	if ( phase >= 1 ) return table;
	const t = Math.max( 0, phase ), u = t * t * (3 - 2 * t);
	const m = tray.slice();
	for ( let j = 12; j < 15; j++ ) {
		const carry = tray[j]! + tray[j - 12]! * offset;
		m[j] = carry + (table[j]! - carry) * u;
	}
	m[13]! += .03 * (1 - u) + .86 * Math.sin( Math.PI * u );
	return m;
}
export function serveMatrices( tray: Float32Array, region: number, t: number ) {
	const result = [ tray ];
	for ( const [start, x, side] of [ [ 10, -1, -1 ], [ 23, -30, 1 ] ] as const ) {
		const age = t % 32 >= 30 ? -1 : t % 32 - start;
		if ( age > 8 ) {
			result.push( new Float32Array( 0 ) );
			continue;
		}
		const goal = innPoint( x + .92 * side, -11.75, 238.7 );
		const table = placement( goal.regionId, region, goal.x, goal.y, goal.z, radians( -Math.PI / 4 ) );
		result.push( placeDish( tray, table, age, 1.12 * side ) );
	}
	return result;
}
