/*
===========================================================================

gpu-animation-budget.test.mjs - the GPU skeleton pass's resident budget

Distinct models sized like shipped bodies (about 1.4 MiB of packed clip
tables each) are admitted until the resident static budget is full; the
models past it decline. A budget refusal is not a capability verdict:
once the admitted streams release and the tables empty, a model that
declined is admitted by a later ask. A model the GPU cannot run at all
(a clip set it must refuse) stays refused. The reason tells the two apart
(gpuTablesFull): only the second stops a development build, where a crowd
in enough different outfits blacked out the whole screen.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createGpuAnimationResources } = await import(
	sourceFileUrl( "src/engine/runtime/renderer/device/animation.ts" ).href
);

const { GPU_STARTING, gpuTablesFull } = await import(
	sourceFileUrl( "src/engine/foundation/animation/gpu-pose-layers.ts" ).href
);
const { createCharacterPoses } = await import(
	sourceFileUrl( "src/engine/runtime/renderer/characters/character-poses.ts" ).href
);

globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, STORAGE: 4 };

// The admitted nodes of one probe model and the keyframes of its clips:
// 65 nodes with a translation and a rotation channel of 77 keys each is
// the snakedemon's shape, and eight such clips pack to about 1.4 MiB.
const NODES = 65;
const KEYS = 77;
const CLIPS = 8;
// Models asked for: past the resident budget, so some must decline.
const MODELS = 56;
// Models the budget must hold at once: a town or tomb screen fields more
// distinct bodies and mobs than the first sizing of the budget admitted.
const HELD = 40;

/*
================
device

The fake GPU device of gpu-animation-owner.test.mjs: buffers keep their
bytes, pipelines resolve, nothing is drawn.
================
*/
function device() {
	return {
		createShaderModule() {
			return {};
		},
		createComputePipelineAsync() {
			return Promise.resolve( {
				getBindGroupLayout() {
					return {};
				}
			} );
		},
		createBuffer( { size, label } ) {
			return {
				size,
				label,
				bytes: new Uint8Array( size ),
				destroyed: 0,
				destroy() {
					this.destroyed++;
				}
			};
		},
		createBindGroup( { entries } ) {
			return { entries };
		},
		queue: {
			writeBuffer( buffer, offset, data, start = 0, length = data.byteLength ) {
				buffer.bytes.set( new Uint8Array( data, start, length ), offset );
			}
		}
	};
}

/*
================
channel

One probed node's channel: KEYS keys, unit rotations.
================
*/
function channel( node, path ) {
	const width = path === "rotation" ? 4 : 3;
	const times = new Float32Array( KEYS ), values = new Float32Array( KEYS * width );
	for ( let k = 0; k < KEYS; k++ ) {
		times[k] = k / 10;
		for ( let c = 0; c < width; c++ ) values[k * width + c] = c === 3 ? 1 : 0;
	}
	return { node, path, interpolation: "LINEAR", times, values };
}

/*
================
model

A model of the probe's shape, with its own clips array (its own resident
clip set). broken gives it a rotation channel of zero quaternions, a
clip set the GPU must refuse however much room the budget has.
================
*/
function model( broken = false ) {
	const clips = [];
	for ( let c = 0; c < CLIPS; c++ ) {
		const channels = [];
		for ( let n = 0; n < NODES; n++ ) {
			channels.push( channel( n, "translation" ), channel( n, "rotation" ) );
		}
		if ( broken ) channels[1].values.fill( 0 );
		clips.push( { name: "clip" + c, duration: 7.7, channels } );
	}
	const nodes = [];
	for ( let n = 0; n < NODES; n++ ) {
		nodes.push( {
			name: "bone" + n,
			parent: n - 1,
			translation: [ 0, 0, 0 ],
			rotation: [ 0, 0, 0, 1 ],
			scale: [ 1, 1, 1 ]
		} );
	}
	const joints = [ ...Array( NODES ).keys() ];
	const inverseBind = new Float32Array( NODES * 16 );
	for ( let n = 0; n < NODES; n++ ) {
		inverseBind[n * 16] =
			inverseBind[n * 16 + 5] =
			inverseBind[n * 16 + 10] =
			inverseBind[n * 16 + 15] =
				1;
	}
	return { nodes, clips, primitives: [ { joints, inverseBind } ] };
}

/*
================
sample

A one-layer GPU sample of clip, as gpu-animation-owner.test.mjs writes.
================
*/
const sample = clip => ({
	layers: [ { clip, time: .2, weight: 1, event: false } ],
	volume: 2,
	female: false,
	rotatedNode: -1,
	rotation: [ 0, 0, 0, 1 ]
});

// Why each declined model was declined.
const refusals = new Map();

/*
================
prepare

owner.prepare for model's first stream, held in sources for release; a
declined one leaves its reason in refusals.
================
*/
function prepare( owner, sources, model ) {
	const source = new Float32Array( NODES * 16 );
	sources.set( model, source );
	const request = {
		source,
		model,
		primitive: model.primitives[0],
		samples: [ sample( model.clips[0] ) ],
		owners: [ {} ],
		versions: [ 1 ],
		revision: 1
	};
	const taken = owner.prepare( request, { size: 1 << 20 } );
	if ( !taken ) refusals.set( model, request.refusal );
	return taken;
}

test("a model declined by a full budget is admitted once room frees", async () => {
	const owner = createGpuAnimationResources( device() );
	await owner.ready;
	const sources = new Map(), admitted = [], declined = [];
	for ( let i = 0; i < MODELS; i++ ) {
		const m = model();
		(prepare( owner, sources, m ) ? admitted : declined).push( m );
	}
	assert.ok( admitted.length >= HELD, `the budget holds a busy screen (${admitted.length} admitted)` );
	assert.ok( declined.length > 0, "the budget still declines once full" );
	for ( const m of declined ) assert.ok( gpuTablesFull( refusals.get( m ) ), refusals.get( m ) );
	for ( const m of admitted ) owner.release( sources.get( m ) );
	assert.equal( owner.stats().staticBytes, 0 );
	assert.ok( prepare( owner, sources, declined[0] ), "a budget refusal is not remembered" );
	owner.dispose();
});

test("a clip set the GPU must refuse stays refused with room to spare", async () => {
	const owner = createGpuAnimationResources( device() );
	await owner.ready;
	const sources = new Map(), broken = model( true );
	assert.equal( prepare( owner, sources, broken ), false );
	assert.equal( prepare( owner, sources, broken ), false );
	assert.equal( gpuTablesFull( refusals.get( broken ) ), false, refusals.get( broken ) );
	owner.dispose();
});

test("a refusal is reported once, with its reason ahead of the model", () => {
	const poses = createCharacterPoses( new Map(), {}, {} ), outfit = "assembly:" + "x".repeat( 2000 );
	poses.reportGpuRefusal( outfit, "static budget" );
	poses.reportGpuRefusal( outfit, "static budget" );
	const reports = poses.takeDegradations();
	assert.equal( reports.length, 1 );
	assert.equal( reports[0].code, "gpu-pose-refused" );
	assert.match( reports[0].message, /^GPU skeleton pass refused a pose \(static budget\) of assembly:x/ );
});

test("a pass that is still starting is no refusal to report", () => {
	const poses = createCharacterPoses( new Map(), {}, {} );
	poses.reportGpuRefusal( "assembly:dock", GPU_STARTING );
	assert.deepEqual( poses.takeDegradations(), [] );
});
