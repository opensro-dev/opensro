import { geometryFake } from "../helpers/geometry-commands.mjs";
/*
===========================================================================
dart-scale.test.mjs - physical size and normalized dart placement in both views.
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { harbour } = await import( "../../src/engine/runtime/harbour.ts" );
const scene = await import( "../../src/engine/runtime/dart-scene.ts" );
const { createDartDraw } = await import( "../../src/engine/runtime/renderer/dart-draw.ts" );
const { innLocal } = await import( "../../src/engine/foundation/gameplay/tavern-walk.ts" );

test("room spectators see a 47 cm board, a 15 cm dart and the same double as close-up players", () => {
	const draw = createDartDraw( harbour );
	const matrices = [];
	const gpu = geometryFake( {
		updateInstances: ( d, m ) => {
			matrices.push( m );
			return d;
		}
	} );
	/** @type {Parameters<typeof draw.draw>[3]} */
	const images = {
		upload: () =>
			gpu.upload( {
				positions: new Float32Array( 0 ),
				indices: new Uint32Array( 0 ),
				transform: new Float32Array( 16 )
			} ),
		release() {}
	};
	for ( const [room, x, z] of [ [ 0, 32, -2 ], [ 1, 30, -32 ] ] ) {
		const stage = scene.beginDarts( 1, room, { width: 1000, height: 1000, close() {} }, () => {} );
		const local = innLocal( stage.board );
		assert.ok( Math.abs( local.x - x ) < .001 && Math.abs( local.z - z - .08 ) < .001 );
		stage.marks = [ { x: 1, y: 0 } ];
		for ( const focus of [ false, true, false ] ) {
			scene.focusBoard( focus );
			matrices.length = 0;
			draw.draw( stage, stage.board.regionId, gpu, images, [] );
			const [board, dart] = matrices;
			const radius = scene.faceRadius * Math.hypot( ...board.slice( 0, 3 ) );
			const length = 7.5 * Math.hypot( ...dart.slice( 8, 11 ) );
			assert.ok( Math.abs( radius - (focus ? 18.3 : 2.193) ) < .001 );
			assert.ok( Math.abs( length - (focus ? 7.5 : 1.5) ) < .001 );
			assert.ok( Math.abs( board[13] - (focus ? 255 : 247.3) ) < .001 );
			const offset = (board[12] - dart[12] + board[14] - dart[14]) * Math.SQRT1_2;
			assert.ok( Math.abs( offset - radius * .7752 ) < .001 );
		}
		scene.endDarts();
		draw.clear( gpu, images );
	}
});
