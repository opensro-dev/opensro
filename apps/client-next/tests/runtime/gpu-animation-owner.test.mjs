/*
===========================================================================

gpu-animation-owner.test.mjs - tests for the client modules it imports

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
// A sample's header words (device/animation.ts): three vec4 records.
const SAMPLE_HEADER_WORDS = 12;
// One layer record's words: two vec4s (time, clip, weight, event lane; the
// clock's time rate, weight rate, end and loop period).
const LAYER_WORDS = 8;
// A layer record's time and clip words.
const LAYER_TIME = 0;
const LAYER_CLIP = 1;
// An unclocked layer's end: no end (skeletal-samples.ts NO_END), as an f32.
const NO_END = Math.fround( 3e38 );
// The header word holding the sample's bone arena base.
const BASE_WORD = 0;
// How far a written phase may sit below its time: one f32 step near 1.
const PHASE_TOLERANCE = 1e-6;
// A palette row's words (animation.ts): bone base, palette slot, volume,
// female.
const ROW_WORDS = 4;
const ROW_BASE = 0;
const ROW_SLOT = 1;
// The skeleton pass's sample binding and its clock binding, which only
// that pass binds (animation-shader.ts ANIMATION_BINDING), and the palette
// pass's row binding (PALETTE_BINDING).
const SAMPLE_BINDING = 2;
const CLOCK_BINDING = 5;
const ROW_BINDING = 1;

/*
================
single

A one-layer GPU sample (CharacterGpuSample): a timed layer at full weight,
on the default body with no bone rotator.
================
*/
const single = ( clip, time ) => ({
	layers: [ { clip, time, weight: 1, event: false } ],
	volume: 2,
	female: false,
	rotatedNode: -1,
	rotation: [ 0, 0, 0, 1 ]
});

/*
================
sampleRow

The skeleton pass's input words single( clip 0, time ) puts at bone base:
the header (base, one layer, default volume, male; no rotated node; the
identity rotator), its one unclocked layer (phase, clip, weight, timed
lane; no rates, no end, no period), three unused layers.
================
*/
const sampleRow = ( base, time ) => [
	...[ base, 1, 2, 0 ],
	...[ -1, 0, 0, 0 ],
	...[ 0, 0, 0, 1 ],
	...[ time, 0, 1, 0, 0, 0, NO_END, 0 ],
	// The unused layer records.
	...Array( (MAX_GPU_LAYERS - 1) * LAYER_WORDS ).fill( 0 )
];

/*
================
paletteRow

The palette pass's row for palette slot reading the bones at base.
================
*/
const paletteRow = ( base, slot ) => [ base, slot, 2, 0 ];

/*
================
load
================
*/
async function load( path ) {
	return import( sourceFileUrl( path ).href );
}
const { createGpuAnimationResources } = { ...(await load( "src/engine/runtime/renderer/device/animation.ts" )) };
const { MAX_GPU_LAYERS } = await load( "src/engine/foundation/animation/gpu-pose-layers.ts" );
// A sample's input words: the header, then MAX_GPU_LAYERS layer records.
const SAMPLE_WORDS = SAMPLE_HEADER_WORDS + MAX_GPU_LAYERS * LAYER_WORDS;
globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, STORAGE: 4 };
// WebGPU's default minStorageBufferOffsetAlignment.
const { GPU_STARTING } = await import(
	"../../src/engine/foundation/animation/gpu-pose-layers.ts"
);
const ALIGNMENT = 256;
/*
================
I
================
*/
const I = () => Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );
/*
================
fixture

The fake device keeps every buffer's bytes, so a test reads what a
dispatch's bound input range holds, as the shader would at submit.
================
*/
function fixture( { reject = false, failBinding = false } = {} ) {
	const buffers = [],
		writes = [],
		gpu = {
			/*
			================
			createShaderModule
			================
			*/
			createShaderModule() {
				return {};
			},
			/*
			================
			createComputePipelineAsync
			================
			*/
			createComputePipelineAsync() {
				return reject ? Promise.reject( Error( "pipeline failed" ) ) : Promise.resolve( {
					/*
					================
					getBindGroupLayout
					================
					*/
					getBindGroupLayout() {
						return {};
					}
				} );
			},
			/*
			================
			createBuffer
			================
			*/
			createBuffer( { size, label } ) {
				const b = {
					size,
					label,
					bytes: new Uint8Array( size ),
					destroyed: 0,
					/*
					================
					destroy
					================
					*/
					destroy() {
						this.destroyed++;
					}
				};
				buffers.push( b );
				return b;
			},
			/*
			================
			createBindGroup
			================
			*/
			createBindGroup( { entries } ) {
				if ( failBinding ) throw Error( "binding failed" );
				return { entries };
			},
			queue: {
				/*
				================
				writeBuffer
				================
				*/
				writeBuffer( buffer, offset, data, start = 0, length = data.byteLength ) {
					buffer.bytes.set( new Uint8Array( data, start, length ), offset );
					writes.push( { label: buffer.label, offset, length } );
				}
			}
		};
	const primitive = { joints: [ 0 ], inverseBind: I() },
		clip = {
			name: "step",
			duration: 1,
			channels: [ {
				node: 0,
				path: "translation",
				interpolation: "STEP",
				times: Float32Array.of( 0, .5, 1 ),
				values: Float32Array.of( 0, 0, 0, 1, 0, 0, 2, 0, 0 )
			} ]
		},
		model = {
			nodes: [ {
				name: "root",
				parent: -1,
				translation: [ 0, 0, 0 ],
				rotation: [ 0, 0, 0, 1 ],
				scale: [ 1, 1, 1 ]
			} ],
			clips: [ clip ],
			primitives: [ primitive ]
		};
	const owner = createGpuAnimationResources( gpu );
	/*
	================
	encode

	Encodes the pending work. Each dispatch reports what its bound range
	holds when the pass is encoded (every write comes before it, as every
	write comes before the frame's submit): a skeleton dispatch its sample
	rows, a palette dispatch its palette rows.
	================
	*/
	function encode() {
		const samples = [], streams = [];
		let group;
		owner.encode( {
			/*
			================
			beginComputePass
			================
			*/
			beginComputePass() {
				return {
					setPipeline() {},
					/*
					================
					setBindGroup
					================
					*/
					setBindGroup( _index, bound ) {
						group = bound;
					},
					/*
					================
					dispatchWorkgroups
					================
					*/
					dispatchWorkgroups( count ) {
						const skeleton = group.entries.some( e => e.binding === CLOCK_BINDING );
						const binding = skeleton ? SAMPLE_BINDING : ROW_BINDING;
						const words = skeleton ? SAMPLE_WORDS : ROW_WORDS;
						const { buffer, offset, size } = group.entries.find( e => e.binding === binding ).resource;
						const values = [ ...new Float32Array( buffer.bytes.buffer, offset, count * words ) ];
						(skeleton ? samples : streams).push( { count, buffer, offset, size, values } );
					},
					end() {}
				};
			}
		} );
		return { samples, streams };
	}
	/*
	================
	prepare

	owner.prepare on one request: an owner object a palette slot of source,
	kept across calls as a pose is, and a new pose version every call, so
	every GPU slot is evaluated again.
	================
	*/
	const owners = new Map();
	let version = 0;
	const decisions = [];
	function prepare( source, output, model, primitive, samples ) {
		let slots = owners.get( source );
		if ( !slots ) owners.set( source, slots = [] );
		while ( slots.length < samples.length ) slots.push( {} );
		version++;
		const request = {
			source,
			model,
			primitive,
			samples,
			owners: slots.slice( 0, samples.length ),
			versions: samples.map( () => version ),
			revision: version,
			refusal: ""
		};
		const accepted = owner.prepare( request, output );
		decisions.push( request.refusal );
		return accepted;
	}
	return {
		decisions,
		prepare,
		buffers,
		writes,
		primitive,
		clip,
		model,
		owner,
		encode,
		source: new Float32Array( 16 ),
		output: { size: 64 }
	};
}
test("an idle palette stops both compute passes and can sample the same pose again", async () => {
	const f = fixture();
	await f.owner.ready;
	const sampled = single( f.clip, .2 );
	const layer = { ...sampled.layers[0], clock: { at: 0, time: .2, rate: 1, weight: 1, weightRate: 0, end: 10 } };
	const prepare = () => f.prepare( f.source, f.output, f.model, f.primitive, [ { ...sampled, layers: [ layer ] } ] );
	f.owner.clock( 1 );
	assert.equal( prepare(), true );
	assert.equal( f.encode().streams.length, 1 );
	f.owner.clock( 2 );
	assert.equal( f.encode().samples.length, 1 );
	f.owner.park( f.source );
	f.owner.clock( 3 );
	assert.deepEqual( f.encode(), { samples: [], streams: [] } );
	assert.equal( prepare(), true );
	const resumed = f.encode();
	assert.equal( resumed.samples.length, 1 );
	assert.equal( resumed.streams.length, 1 );
	f.owner.release( f.source );
	f.owner.dispose();
	assert.ok( f.buffers.every( buffer => buffer.destroyed === 1 ) );
});

test("an appended clip rebinds compute inputs while retaining the geometry palette", async () => {
	const f = fixture();
	await f.owner.ready;
	assert.equal( f.prepare( f.source, f.output, f.model, f.primitive, [ single( f.clip, .2 ) ] ), true );
	const clip = { ...f.clip, name: "new-action" }, model = { ...f.model, clips: [ f.clip, clip ] };
	assert.equal( f.prepare( f.source, f.output, model, f.primitive, [ single( clip, .3 ) ] ), true );
	assert.equal( f.owner.stats().models, 1 );
	assert.equal(
		f.encode().samples[0].values[SAMPLE_HEADER_WORDS + LAYER_CLIP],
		1,
		"new catalog selects the appended clip"
	);
	assert.throws( () =>
		f.prepare(
			f.source,
			f.output,
			{ ...model, nodes: [ ...model.nodes ] },
			f.primitive,
			[ single( clip, .3 ) ]
		), /stream identity/ );
	f.owner.release( f.source );
	f.owner.dispose();
	assert.ok( f.buffers.every( buffer => buffer.destroyed === 1 ) );
});

test("STEP phase cannot round forward across a key; cancellation drops the stream's palette dispatch", async () => {
	const f = fixture();
	await f.owner.ready;
	assert.ok(
		f.prepare( f.source, f.output, f.model, f.primitive, [ single( f.clip, .5 - Number.EPSILON ) ] )
	);
	assert.ok( f.encode().samples[0].values[SAMPLE_HEADER_WORDS + LAYER_TIME] < .5 );
	f.prepare( f.source, f.output, f.model, f.primitive, [ single( f.clip, .2 ) ] );
	f.owner.cancel( f.source );
	// The CPU palette replaced the stream's (geometry-palettes.ts updateBones):
	// no palette row overwrites it. Its skeletal sample is shared by sockets
	// and other streams, so the skeleton pass may still evaluate it.
	assert.deepEqual( f.encode().streams, [], "a cancelled stream dispatches no palette row" );
	f.owner.release( f.source );
	assert.equal( f.owner.stats().models, 0 );
	assert.equal( f.owner.stats().streamBytes, 0 );
	f.owner.dispose();
	assert.ok( f.buffers.every( b => b.destroyed === 1 ) );
});
test("a pass still compiling its pipelines says so, and takes the same request once they are there", async () => {
	const f = fixture(), samples = [ single( f.clip, 0 ) ];
	assert.equal( f.prepare( f.source, f.output, f.model, f.primitive, samples ), false );
	assert.equal( f.decisions.at( -1 ), GPU_STARTING );
	await f.owner.ready;
	assert.equal( f.prepare( f.source, f.output, f.model, f.primitive, samples ), true );
	f.owner.dispose();
});
test("failed pipeline permits CPU fallback; a failed binding still retires every owned buffer", async () => {
	const f = fixture( { reject: true } );
	await f.owner.ready;
	assert.equal( f.prepare( f.source, f.output, f.model, f.primitive, [ single( f.clip, 0 ) ] ), false );
	assert.equal( f.decisions.at( -1 ), "pipeline failed" );
	assert.match( f.owner.stats().failure, /pipeline failed/ );
	f.owner.dispose();
	const g = fixture( { failBinding: true } );
	await g.owner.ready;
	// Bind groups are made when the pass is encoded (the bone arena may have
	// grown since prepare): a failing one fails the encode.
	assert.ok( g.prepare( g.source, g.output, g.model, g.primitive, [ single( g.clip, 0 ) ] ) );
	assert.throws( () => g.encode(), /binding failed/ );
	g.owner.dispose();
	assert.ok( g.buffers.every( b => b.destroyed === 1 ) );
});
test("invalid requests cannot admit orphan model storage; disposal invalidates pending dispatch", async () => {
	const f = fixture();
	await f.owner.ready;
	assert.throws(
		() => f.prepare( f.source, { size: 1 }, f.model, f.primitive, [ single( f.clip, 0 ) ] ),
		/capacity/
	);
	assert.equal( f.owner.stats().models, 0 );
	assert.equal( f.prepare( f.source, f.output, f.model, f.primitive, [ single( f.clip, NaN ) ] ), false );
	assert.equal( f.decisions.at( -1 ), "invalid sample" );
	assert.equal( f.owner.stats().models, 0 );
	f.prepare( f.source, f.output, f.model, f.primitive, [ single( f.clip, 0 ) ] );
	f.owner.dispose();
	assert.throws( () => f.owner.encode( {} ), /Disposed/ );
	assert.ok( f.buffers.every( b => b.destroyed === 1 ) );
});

test("sparse GPU inputs preserve destination indices around CPU-owned slots", async () => {
	const f = fixture();
	await f.owner.ready;
	f.prepare( new Float32Array( 64 ), { size: 256 }, f.model, f.primitive, [
		null,
		single( f.clip, .1 ),
		null,
		single( f.clip, .6 )
	] );
	const { samples: [evaluated], streams: [palette] } = f.encode();
	assert.equal( evaluated.count, 2, "one skeleton row a GPU slot" );
	assert.equal( palette.count, 2, "one palette row a GPU slot" );
	assert.deepEqual( [ palette.values[ROW_SLOT], palette.values[ROW_WORDS + ROW_SLOT] ], [ 1, 3 ] );
	// Each palette row reads the bones its own slot's sample was evaluated into.
	const baseOf = time => {
		for ( let at = 0; at < evaluated.values.length; at += SAMPLE_WORDS ) {
			// A phase is written at or below its f32 (writePhase): never past a key.
			if ( Math.abs( evaluated.values[at + SAMPLE_HEADER_WORDS + LAYER_TIME] - time ) < PHASE_TOLERANCE ) {
				return evaluated.values[at + BASE_WORD];
			}
		}
		return undefined;
	};
	assert.notEqual( baseOf( .1 ), baseOf( .6 ) );
	assert.equal( palette.values[ROW_BASE], baseOf( .1 ) );
	assert.equal( palette.values[ROW_WORDS + ROW_BASE], baseOf( .6 ) );
	f.owner.dispose();
});

/*
================
sharedClipSet

An assembled character is a new model on its body's clips. It must bind
the clip set already resident, upload only its skeleton, and the clip set
must outlive every model but the last.
================
*/
test("models on the same clips share one clip buffer until the last one is released", async () => {
	const f = fixture();
	await f.owner.ready;
	const assembled = { ...f.model, nodes: [ ...f.model.nodes ], primitives: [ { ...f.primitive } ] };
	const other = new Float32Array( 16 );
	assert.ok( f.prepare( f.source, f.output, f.model, f.primitive, [ single( f.clip, .1 ) ] ) );
	assert.ok( f.prepare( other, f.output, assembled, assembled.primitives[0], [ single( f.clip, .2 ) ] ) );
	assert.equal( f.owner.stats().models, 2 );
	assert.equal( f.owner.stats().clipSets, 1 );
	assert.equal( f.buffers.filter( b => b.label === "animation-clips" ).length, 1 );
	assert.equal( f.buffers.filter( b => b.label === "animation-skeleton" ).length, 2 );
	f.owner.release( f.source );
	const clips = f.buffers.find( b => b.label === "animation-clips" );
	assert.equal( clips.destroyed, 0, "the other model still binds the clip set" );
	f.owner.release( other );
	assert.equal( clips.destroyed, 1 );
	assert.equal( f.owner.stats().clipSets, 0 );
	assert.equal( f.owner.stats().staticBytes, 0 );
	f.owner.dispose();
});

/*
================
stream

A stream of capacity poses on the fixture's one-joint primitive, with
the palette slots its GPU samples fill.
================
*/
function stream( f, capacity, times ) {
	const samples = times.map( time => time === null ? null : single( f.clip, time ) );
	const slots = times.flatMap( ( time, i ) => time === null ? [] : [ i ] );
	return {
		source: new Float32Array( capacity * 16 ),
		output: { size: capacity * 64 },
		capacity,
		samples,
		slots
	};
}

/*
================
rowWords

Word index of every palette row a dispatch's values hold.
================
*/
const rowWords = ( values, word ) => values.filter( ( _, i ) => i % ROW_WORDS === word );

/*
================
inputWrites

The arena writes the fixture recorded since count writes.
================
*/
const inputWrites = ( f, count ) => f.writes.slice( count ).filter( w => w.label === "animation-inputs" ).length;

/*
================
sharedInputs

Every stream binds a range of one input slab. The bytes a dispatch's
range holds are the rows prepare was given, beside a released neighbour
and in its reused range; each encode uploads them in one write, or none
when nothing is pending.
================
*/
test("stream inputs share one slab, uploaded once an encode, through release and reuse", async () => {
	const f = fixture();
	await f.owner.ready;
	const check = ( streams, label ) => {
		const before = f.writes.length;
		for ( const s of streams ) assert.ok( f.prepare( s.source, s.output, f.model, f.primitive, s.samples ) );
		assert.equal( inputWrites( f, before ), 0, `${label}: prepare writes only the mirror` );
		const { samples, streams: dispatches } = f.encode();
		assert.equal( inputWrites( f, before ), 1, `${label}: one input write an encode` );
		assert.equal( dispatches.length, streams.length );
		// Every bone base a palette row reads is one the skeleton pass wrote.
		const bases = new Set( samples.flatMap( d => d.values.filter( ( _, i ) => i % SAMPLE_WORDS === BASE_WORD ) ) );
		dispatches.forEach( ( d, i ) => {
			assert.equal(
				d.size,
				streams[i].capacity * ROW_WORDS * 4,
				`${label}: the binding keeps its own buffer's size`
			);
			assert.equal( d.offset % ALIGNMENT, 0 );
			assert.deepEqual(
				rowWords( d.values, ROW_SLOT ),
				streams[i].slots,
				`${label}: stream ${i} reads its own rows`
			);
			assert.ok(
				rowWords( d.values, ROW_BASE ).every( base => bases.has( base ) ),
				`${label}: stream ${i}'s bones`
			);
		} );
		const buffers = new Set( [ ...samples, ...dispatches ].map( d => d.buffer ) );
		assert.equal( buffers.size, 1, `${label}: one input buffer` );
		return dispatches;
	};
	const a = stream( f, 1, [ .25 ] ),
		b = stream( f, 20, [ null, .5, .75, null, .125 ] ),
		c = stream( f, 3, [ .375, null, .625 ] );
	const first = check( [ a, b, c ], "first frame" );
	f.owner.release( b.source );
	const d = stream( f, 17, [ .5, .25 ] );
	const second = check( [ a, c, d ], "reused range" );
	assert.equal( second[2].offset, first[1].offset, "the released range is handed out again" );
	assert.deepEqual( [ second[0].offset, second[1].offset ], [ first[0].offset, first[2].offset ] );
	assert.equal( f.owner.stats().inputUploads, 2 );
	const idle = f.writes.length;
	assert.deepEqual( f.encode(), { samples: [], streams: [] } );
	assert.equal( inputWrites( f, idle ), 0, "nothing pending, nothing written" );
	f.prepare( a.source, a.output, f.model, f.primitive, a.samples );
	f.owner.cancel( a.source );
	assert.deepEqual( f.encode().streams, [], "a cancelled stream dispatches no palette row" );
	for ( const s of [ a, c, d ] ) f.owner.release( s.source );
	f.owner.dispose();
	assert.ok( f.buffers.every( buffer => buffer.destroyed === 1 ) );
});

/*
================
streamBudget

The stream budget refuses what it refused with a buffer a stream: one
stream at the budget fits the arena at its limit, one pose more does not.
================
*/
test("the stream budget admits a stream at the limit and refuses one past it", async () => {
	const f = fixture();
	await f.owner.ready;
	// One palette row a pose plus the 48-byte configuration uniform, within 8 MB.
	const fits = Math.floor( ((8 << 20) - 48) / (ROW_WORDS * 4) );
	const over = stream( f, fits + 1, [ .5 ] );
	assert.equal( f.prepare( over.source, over.output, f.model, f.primitive, over.samples ), false );
	assert.equal( f.owner.stats().models, 0 );
	const most = stream( f, fits, [ .5 ] );
	assert.ok( f.prepare( most.source, most.output, f.model, f.primitive, most.samples ) );
	const { samples, streams } = f.encode();
	assert.deepEqual( streams[0].values, paletteRow( samples[0].values[BASE_WORD], 0 ) );
	assert.deepEqual( samples[0].values, sampleRow( samples[0].values[BASE_WORD], Math.fround( .5 ) ) );
	f.owner.release( most.source );
	f.owner.dispose();
	assert.ok( f.buffers.every( buffer => buffer.destroyed === 1 ) );
});
