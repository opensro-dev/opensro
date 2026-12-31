/*
===========================================================================

minimap-motion.test.mjs - retained HUD motion uses the same pins as full paint

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createMinimapMotion, peersMoved } = await import( "../../src/engine/runtime/ui/hud/minimap-motion.ts" );
const { minimapMarkers } = await import( "../../src/engine/foundation/ui/minimap-markers.ts" );

const pose = { regionId: 257, x: 800, y: 10, z: 800, angle: 0 };
const local = { ...pose, gid: 1, kind: "local-player" };
const peer = { ...pose, gid: 2, kind: "monster", rarity: 0, name: "Guard" };
const game = { localGid: 1, pose };
const view = ( changes = {} ) => /** @type {import("../../src/engine/contracts/ui").UiView} */ (
	/** @type {unknown} */ ({ gameplay: game, entities: [ local, { ...peer, ...changes } ] })
);
const clip = /** @type {import("../../src/engine/contracts/ui").UiRect} */ ([ 200, 30, 110, 110 ]);
const pins = state => minimapMarkers( pose, state.gameplay, state.entities, 1920, 55 );
const paint = markers =>
	markers.map( pin => ({
		texture: pin.path,
		clip,
		rect: [ 255 + pin.x - pin.size / 2, 85 + pin.y - pin.size / 2, pin.size, pin.size ],
		rotation: pin.rotation
	}) );

test("peer movement repaints only marker quads and preserves the previous publication", () => {
	const old = view(), current = view( { x: 810 } ), next = view( { z: 812 } );
	const motion = createMinimapMotion(), markers = pins( old ), quads = paint( markers );
	const chrome = quads[0];
	motion.capture( quads, 0, markers, markers.length, clip, 1920 );
	const prior = [ { ...chrome }, ...quads, { ...chrome } ];
	motion.seal( prior );
	const moved = motion.patch( old, current, prior );
	assert.ok( moved );
	assert.deepEqual( moved.slice( 1, -1 ), paint( pins( current ) ) );
	assert.equal( moved[0], prior[0] );
	assert.equal( moved.at( -1 ), prior.at( -1 ) );
	assert.ok( Object.isFrozen( moved[1]?.rect ) );
	assert.deepEqual( prior.slice( 1, -1 ), paint( markers ) );
	assert.deepEqual( motion.patch( current, next, moved )?.slice( 1, -1 ), paint( pins( next ) ) );
	assert.equal( motion.patch( old, view( { x: 855 } ), prior ), null );
	motion.reset();
	assert.equal( motion.patch( old, current, prior ), null );
});
test("non-motion fields and name range crossings require a full HUD paint", () => {
	for (
		const change of [ { gid: 3 }, { name: "renamed" }, { x: 1100 }, { regionId: 258 }, {
			appearanceState: [ 1, 0, 4 ]
		}, { mountedOn: 3 } ]
	) {
		assert.equal( peersMoved( view(), view( change ) ), false );
	}
	assert.equal( peersMoved( view(), view( { x: 1099 } ) ), true );
});
