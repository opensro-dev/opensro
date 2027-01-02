import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createTavernSounds } = await import( "../../src/engine/runtime/tavern-sounds.ts" );
const { innPoint } = await import( "../../src/engine/foundation/gameplay/tavern-walk.ts" );
const { impact, release } = await import( "../../src/engine/runtime/dart-scene.ts" );

test("Dock ambience, floorboards and silk play once per action and stay silent outside", () => {
	const step = createTavernSounds(), cues = [];
	const play = event => cues.push( event.path.split( "/" ).pop() );
	step( 10, null, undefined, 0, play );
	step( 11, innPoint( 100, 25, 230 ), undefined, 0, play );
	assert.deepEqual( cues, [] );
	step( 20, innPoint( 14, 100, 95 ), undefined, 0, play );
	step( 300, innPoint( 14, 97, 100 ), undefined, 0, play );
	step( 2300, innPoint( 14, 97, 100 ), undefined, 410, play );
	step( 2400, innPoint( 14, 97, 100 ), undefined, 410, play );
	assert.deepEqual( cues, [ "sea_wave1.wav", "seabird2.wav", "mvwalkhwood_a.wav", "itrobe.wav" ] );
});

test("Spectators hear one release and one impact per shot with a bonus for the bull", () => {
	const step = createTavernSounds(), cues = [];
	const shot = { elapsed: 0, hit: { x: 0, y: 0 }, onLand() {} };
	const scene = { shot };
	const play = event => {
		if ( !event.id.startsWith( "ambient:" ) ) cues.push( event.path.split( "/" ).pop() );
	};
	for ( const t of [ 0, release, release + .02, impact, impact + .05 ] ) {
		shot.elapsed = t;
		step( t * 1000, innPoint( 12, -22, 230 ), scene, 0, play );
	}
	assert.deepEqual( cues, [ "batbowswing1.wav", "batbowhit1b.wav", "itgold.wav" ] );
});
