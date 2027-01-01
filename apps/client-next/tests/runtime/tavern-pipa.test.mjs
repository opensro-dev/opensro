import { defined } from "../helpers/defined.mjs";
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const { harbour: { pipa } } = await import( "../../src/engine/runtime/harbour.ts" );
const { validateGeometry } = await import( "../../src/engine/foundation/rendering/geometry.ts" );
const { createTavernSounds } = await import( "../../src/engine/runtime/tavern-sounds.ts" );
const { innPoint } = await import( "../../src/engine/foundation/gameplay/tavern-walk.ts" );
test("Kali's seated loop keys both arms, legs and ten digits and triggers one sound per phrase", t => {
	const dir = join( process.env.SRO_GENERATED_ROOT ?? "", "client-public/assets" );
	const path = join( dir, "black-gull-pipa.bin" );
	if ( !existsSync( path ) ) return t.skip( "Requires the Blender performance export" );
	const take = Uint8Array.from( readFileSync( path ) ).buffer;
	const bytes = readFileSync( join( dir, "npc/npc/npc/rocmountainquest_youngwoman1.glb" ) );
	const { nodes } = JSON.parse( bytes.subarray( 20, 20 + bytes.readUInt32LE( 12 ) ).toString() );
	pipa.loadPipa( take );
	const start = performance.now();
	validateGeometry( defined( pipa.pipaMesh ) );
	const model = pipa.withPipa( { nodes, clips: [], images: [], primitives: [] } );
	const clip = model.clips[0];
	assert.equal( clip.name, "kali-pipa" );
	assert.equal( clip.duration, 12 );
	for ( const channel of clip.channels ) {
		const dim = channel.path === "rotation" ? 4 : 3;
		assert.deepEqual( channel.values.slice( 0, dim ), channel.values.slice( -dim ) );
		if ( channel.path === "translation" ) assert.ok( channel.values[1] < 6 );
	}
	for ( const part of [ 2, 3 ] ) {
		for ( let d = 1; d <= 5; d++ ) {
			const values = Array.from( { length: 288 }, ( _, i ) => defined( pipa.pipaCurl( i / 24, part, d ) ) );
			assert.ok( Math.max( ...values ) - Math.min( ...values ) > .02 );
		}
	}
	const sounds = [], step = createTavernSounds();
	for ( const ms of [ 0, 20, 5900, 6000, 6020, 12000 ] ) {
		step( start + ms, innPoint( 29, -19, 230 ), undefined, 0, e => {
			if ( e.path.includes( "bard" ) ) sounds.push( e.path );
		} );
	}
	assert.equal( sounds.length, 3 );
	assert.equal( sounds[0], sounds[2] );
	assert.notEqual( sounds[0], sounds[1] );
});
