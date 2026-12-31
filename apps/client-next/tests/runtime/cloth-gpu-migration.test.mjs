/*
===========================================================================

cloth-gpu-migration.test.mjs - a cloth draw moving to the GPU solver keeps
its GPU-sampled palette

A cloth batch starts on the CPU solver while the GPU cloth pipeline builds,
then makes its draw again for the GPU solver's slots (mesh-draws.ts
drawCloth). The batch's shared palette lives as long as a draw holds it
(geometry-palettes.ts): releasing the old draw before the new one took the
palette retired it with its skeletal stream, and the new palette took the
stream's words, which hold nothing for a GPU-sampled row. A clocked pose
takes no new revision, so it was never sampled again: the balloon of #6118
drew with zero bones. The fake below keeps palettes as the device does.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { geometryFake } from "../helpers/geometry-commands.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createCharacters } = await import( "../../src/engine/runtime/renderer/characters/characters.ts" );

// A frame's step, the frame the GPU cloth pipeline is ready from, the frames run.
const FRAME_SECONDS = 1 / 60;
const CLOTH_READY_FRAME = 2;
const FRAMES = 4;
// The region the actor stands in.
const REGION = 257;

/*
================
identity
================
*/
function identity() {
	return Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );
}

/*
================
clothModel

One skinned cloth primitive on one animated joint, pinned at vertex 0.
================
*/
/** @returns {import("../../src/engine/contracts/character.ts").CharacterModel} */
function clothModel() {
	return {
		nodes: [ {
			name: "Bone01",
			parent: -1,
			translation: [ 0, 0, 0 ],
			rotation: [ 0, 0, 0, 1 ],
			scale: [ 1, 1, 1 ]
		} ],
		images: [],
		clips: [ {
			name: "stand",
			duration: 2,
			channels: [ {
				node: 0,
				path: "translation",
				interpolation: "LINEAR",
				times: Float32Array.of( 0, 2 ),
				values: Float32Array.of( 0, 0, 0, 0, 1, 0 )
			} ]
		} ],
		primitives: [ {
			name: "string",
			node: 0,
			image: -1,
			joints: [ 0 ],
			inverseBind: identity(),
			geometry: {
				positions: Float32Array.of( 0, 0, 0, 1, 0, 0, 1, 1, 0 ),
				normals: Float32Array.of( 0, 1, 0, 0, 1, 0, 0, 1, 0 ),
				indices: Uint32Array.of( 0, 1, 2 ),
				transform: identity(),
				joints: Uint32Array.of( 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ),
				weights: Float32Array.of( 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0 )
			},
			cloth: {
				mobility: [ 0, 1, 1 ],
				pins: [ 1, 0, 0 ],
				constraints: [ [ 0, 1, 1 ], [ 1, 2, 1 ] ],
				order: [ 0, 1 ],
				force: null,
				gravity: 1,
				gravityMobility: 1,
				windMobility: 0,
				damping: .95,
				windPeriod: 2
			}
		} ]
	};
}

/*
================
sharedPaletteDevice

The device's shared palettes (geometry-palettes.ts), keyed by the words'
storage: made on the first prepare or upload, gone with the last draw's
release, and made again at revision -1, which an update then fills with
the stream's CPU words. made counts the palettes made.
================
*/
function sharedPaletteDevice() {
	const palettes = new Map();
	let frame = 0, made = 0;
	const acquire = words => {
		let palette = palettes.get( words.buffer );
		if ( palette ) return palette;
		palettes.set( words.buffer, palette = { refs: 0, revision: -1 } );
		made++;
		return palette;
	};
	const geometry = geometryFake( {
		upload( data ) {
			if ( data.bones ) acquire( data.bones ).refs++;
			return { data };
		},
		release( draw ) {
			const palette = draw.data.bones && palettes.get( draw.data.bones.buffer );
			if ( palette && !--palette.refs ) palettes.delete( draw.data.bones.buffer );
		},
		updateBones( _draw, words, revision ) {
			const palette = acquire( words );
			if ( palette.revision === revision ) return 0;
			palette.revision = revision;
			return words.byteLength;
		},
		prepareGpuBones( request ) {
			const palette = acquire( request.source );
			palette.revision = request.revision;
			return true;
		},
		clothAvailable: () => frame >= CLOTH_READY_FRAME,
		clothStep: () => true
	} );
	return {
		geometry,
		nextFrame: () => frame++,
		made: () => made
	};
}

/*
================
runFrames

One balloon wearer standing through the frames, the GPU cloth pipeline
ready from CLOTH_READY_FRAME.
================
*/
function runFrames( owner, device, geometry ) {
	const actor = {
		gid: 1,
		model: "balloon",
		clip: "stand",
		time: 0,
		loop: true,
		scale: 1,
		pose: { regionId: REGION, x: 0, y: 0, z: 10, yaw: 0 }
	};
	for ( let n = 0; n < FRAMES; n++ ) {
		device.nextFrame();
		owner.actors( [ { ...actor, time: n * FRAME_SECONDS } ] );
		owner.prepare( geometry, {}, REGION, undefined, false, n * FRAME_SECONDS );
	}
}

test("a cloth draw moving to the GPU solver keeps its GPU-sampled palette (#6118)", () => {
	const device = sharedPaletteDevice(), owner = createCharacters();
	owner.model( "balloon", clothModel(), [] );
	try {
		runFrames( owner, device, device.geometry );
		assert.equal( device.made(), 1, "the GPU-sampled palette outlives the migration" );
		assert.deepEqual( owner.takeDegradations(), [], "no CPU words over GPU-sampled rows" );
	} finally {
		owner.dispose( device.geometry, null );
	}
});

test("CPU words over GPU-sampled rows are reported once as degraded", () => {
	const device = sharedPaletteDevice(), owner = createCharacters();
	// A device whose palette was made again since the revision was sampled:
	// every update writes the stream's words.
	const geometry = { ...device.geometry, updateBones: ( _draw, words ) => words.byteLength };
	owner.model( "balloon", clothModel(), [] );
	try {
		runFrames( owner, device, geometry );
		const codes = owner.takeDegradations().map( degradation => degradation.code );
		assert.deepEqual( codes, [ "gpu-palette-overwritten" ] );
	} finally {
		owner.dispose( geometry, null );
	}
});
