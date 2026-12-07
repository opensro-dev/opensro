/*
===========================================================================

gpu-animation-plan-retention.test.mjs - an admitted clip set's packed
plan bytes live in its GPU buffer; the CPU keeps only the plan's
metadata (clip index, eligibility, node count). The 2026-12-07 heap
window grouped ~47 MB of Float32Array backing stores under the retained
CPU plans. A catalog extension still extends the one retained source
plan, and a clip set admitted again after retirement rebuilds and
re-uploads bytes equal to a full build.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createGpuAnimationResources } = await import(
	sourceFileUrl( "src/engine/runtime/renderer/device/animation.ts" ).href
);
const { createGpuClipPlan } = await import(
	sourceFileUrl( "src/engine/foundation/animation/gpu-animation-plan.ts" ).href
);
globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, STORAGE: 4 };

const I = () => Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );

/*
================
clip

A one-channel clip that moves the root, so its packed table is real.
================
*/
function clip( name, dx ) {
	return {
		name,
		duration: 1,
		channels: [ {
			node: 0,
			path: "translation",
			interpolation: "STEP",
			times: Float32Array.of( 0, .5, 1 ),
			values: Float32Array.of( 0, 0, 0, dx, 0, 0, dx * 2, 0, 0 )
		} ]
	};
}

/*
================
single

A one-layer GPU sample of clip at time.
================
*/
const single = ( layer, time ) => ({
	layers: [ { clip: layer, time, weight: 1, event: false } ],
	volume: 2,
	female: false,
	rotatedNode: -1,
	rotation: [ 0, 0, 0, 1 ]
});

/*
================
fixture

The animation owner on a fake device whose buffers keep their bytes.
================
*/
function fixture() {
	const buffers = [];
	const gpu = {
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
			const buffer = {
				size,
				label,
				bytes: new Uint8Array( size ),
				destroyed: 0,
				destroy() {
					this.destroyed++;
				}
			};
			buffers.push( buffer );
			return buffer;
		},
		createBindGroup() {
			return {};
		},
		queue: {
			writeBuffer( buffer, offset, data, start = 0, length = data.byteLength ) {
				buffer.bytes.set( new Uint8Array( data, start, length ), offset );
			}
		}
	};
	const primitive = { joints: [ 0 ], inverseBind: I() };
	const step = clip( "step", 1 );
	const model = {
		nodes: [ {
			name: "root",
			parent: -1,
			translation: [ 0, 0, 0 ],
			rotation: [ 0, 0, 0, 1 ],
			scale: [ 1, 1, 1 ]
		} ],
		clips: [ step ],
		primitives: [ primitive ]
	};
	const owner = createGpuAnimationResources( gpu );
	const source = new Float32Array( 16 );
	const output = { size: 64 };
	let version = 0;
	/*
	================
	prepare

	One GPU sample request on source, a fresh version per call.
	================
	*/
	function prepare( forModel, layer, time ) {
		version++;
		return owner.prepare( {
			source,
			model: forModel,
			primitive,
			samples: [ single( layer, time ) ],
			owners: [ {} ],
			versions: [ version ],
			revision: version
		}, output );
	}
	/*
	================
	clipBuffers

	The bytes of every animation-clips buffer created so far.
	================
	*/
	function clipBuffers() {
		return buffers.filter( buffer => buffer.label === "animation-clips" );
	}
	return { buffers, clipBuffers, owner, prepare, source, model, primitive, step };
}

test("an admitted clip set keeps no CPU plan bytes; extension and re-admission stay byte-exact", async () => {
	const f = fixture();
	await f.owner.ready;
	assert.equal( f.prepare( f.model, f.step, .2 ), true );
	let sets = f.clipBuffers();
	assert.equal( sets.length, 1, "one clip set uploaded" );
	assert.deepEqual(
		new Float32Array( sets[0].bytes.buffer, 0, sets[0].size / 4 ),
		createGpuClipPlan( [ f.step ] ).data,
		"the upload is the full build's bytes"
	);
	assert.equal( f.owner.stats().clipPlanBytes, 0, "the CPU keeps no plan bytes after the upload" );
	const run = clip( "run", 2 ), extended = { ...f.model, clips: [ f.step, run ] };
	assert.equal( f.prepare( extended, run, .3 ), true, "the appended clip admits" );
	sets = f.clipBuffers();
	assert.equal( sets.length, 2, "the extended set uploaded" );
	assert.deepEqual(
		new Float32Array( sets[1].bytes.buffer, 0, sets[1].size / 4 ),
		createGpuClipPlan( [ f.step, run ] ).data,
		"the extension's bytes equal a full build"
	);
	assert.equal( f.owner.stats().clipPlanBytes, 0, "the extended set keeps no CPU plan bytes either" );
	f.owner.release( f.source );
	assert.equal( f.owner.stats().models, 0, "the model retired" );
	assert.equal( f.prepare( f.model, f.step, .4 ), true, "the retired set admits again" );
	sets = f.clipBuffers();
	assert.equal( sets.length, 3, "the re-admission re-uploads" );
	assert.deepEqual(
		new Float32Array( sets[2].bytes.buffer, 0, sets[2].size / 4 ),
		createGpuClipPlan( [ f.step ] ).data,
		"the re-upload is the full build's bytes"
	);
	assert.equal( f.owner.stats().clipPlanBytes, 0 );
	f.owner.release( f.source );
	f.owner.dispose();
});
