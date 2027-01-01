/*
===========================================================================

deferred-pose.test.mjs - tests for the client modules it imports

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
/*
================
load
================
*/
async function load( path ) {
	return import( sourceFileUrl( path ).href );
}
const { createCharacterPose, createPaletteStreams, createGpuClipPlan, createGpuSkeletonPlan, MAX_GPU_LAYERS } = {
	...(await load( "src/engine/foundation/animation/animation-pose.ts" )),
	...(await load( "src/engine/runtime/renderer/characters/palette-streams.ts" )),
	...(await load( "src/engine/foundation/animation/gpu-animation-plan.ts" ))
};
// cursefire.glb's node count, and the GPU skeleton pass's workgroup size.
const CURSE_MONSTER_NODES = 221;
const WORKGROUP_NODES = 256;
const I = () => Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );
/*
================
model
================
*/
function model() {
	return {
		nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] }, {
			name: "socket",
			parent: 0,
			translation: [ 0, 3, 0 ],
			rotation: [ 0, 0, 0, 1 ],
			scale: [ 1, 1, 1 ]
		} ],
		clips: [ {
			name: "move",
			duration: 1,
			channels: [ {
				node: 0,
				path: "translation",
				interpolation: "LINEAR",
				times: Float32Array.of( 0, 1 ),
				values: Float32Array.of( 0, 0, 0, 10, 0, 0 )
			} ]
		} ],
		primitives: [ { joints: [ 0, 1 ], inverseBind: Float32Array.from( [ ...I(), ...I() ] ) } ]
	};
}
// A third layer: past the two the GPU skeleton pass mixes (MAX_GPU_LAYERS).
const THIRD_LAYER = Object.freeze( { clip: "move", time: .6, weight: .25, lane: "timed", loop: true } );
// With the two of a crossfade, one layer past the GPU's MAX_GPU_LAYERS.
const PAST_GPU_LAYERS = Object.freeze( Array.from( { length: MAX_GPU_LAYERS - 1 }, () => THIRD_LAYER ) );
// With the two of a crossfade, exactly MAX_GPU_LAYERS: still one GPU sample.
const AT_GPU_LAYERS = PAST_GPU_LAYERS.slice( 1 );
// Two identity joints: the palette a refused pose drew before it took its CPU palette.
const IDENTITY_PALETTE = Float32Array.from( [ ...I(), ...I() ] );

test("deferred poses preserve seeks, long clocks, CPU sockets, layers and failed-request isolation", () => {
	const m = model(),
		a = createCharacterPose( m ),
		b = createCharacterPose( m ),
		out = new Float32Array( 32 ),
		expected = new Float32Array( 32 );
	for ( const time of [ 0, .5, 86400.333333, .1, 1, 0 ] ) {
		a.evaluate( "move", time );
		const changed = b.evaluate( "move", time, true, undefined, true );
		assert.equal( b.gpuSample().layers[0].time, time % 1 );
		const before = b.cpuEvaluations();
		assert.deepEqual( b.socket( "socket" ), a.socket( "socket" ) );
		assert.equal( b.cpuEvaluations(), before + Number( changed ) );
		b.palette( m.primitives[0], out );
		a.palette( m.primitives[0], expected );
		assert.deepEqual( out, expected );
		assert.equal( b.cpuEvaluations(), before + Number( changed ) );
	}
	const layers = [ { clip: "move", time: .8, weight: .5, lane: "event", loop: true }, {
		clip: "move",
		time: .2,
		weight: .5,
		lane: "timed",
		loop: true
	} ];
	a.evaluate( "", 0, false, layers );
	b.evaluate( "", 0, false, layers, true );
	// A crossfade's two layers are one GPU sample: the event layer first,
	// then the timed one, each with its weight (sampleLayers' lanes).
	const layerWords = sample => sample.layers.map( layer => [ layer.clip, layer.time, layer.weight, layer.event ] );
	assert.deepEqual( layerWords( b.gpuSample() ), [ [ m.clips[0], .8, .5, true ], [ m.clips[0], .2, .5, false ] ] );
	assert.deepEqual( b.socket( "socket" ), a.socket( "socket" ) );
	// A third layer is still one GPU sample, in its lane's order.
	b.evaluate( "", 0, false, [ ...layers, THIRD_LAYER ], true );
	assert.equal( b.gpuSample().layers.length, 3 );
	// Exactly MAX_GPU_LAYERS is one GPU sample, every layer in it.
	b.evaluate( "", 0, false, [ ...layers, ...AT_GPU_LAYERS ], true );
	assert.equal( b.gpuSample().layers.length, MAX_GPU_LAYERS );
	// Past MAX_GPU_LAYERS the pose is still sampled, from its heaviest
	// layers; it is never refused (a refused pose drew its bind pose).
	const crowded = [ ...layers, ...PAST_GPU_LAYERS ];
	a.evaluate( "", 0, false, crowded );
	b.evaluate( "", 0, false, crowded, true );
	assert.equal( b.gpuSample().layers.length, MAX_GPU_LAYERS );
	assert.equal( b.gpuRefusal(), null );
	assert.deepEqual( b.socket( "socket" ), a.socket( "socket" ) );
	const revision = b.revision();
	// A rejected request (an invalid layer weight) must not poison the
	// retained pose or its revision. A missing clip is no longer rejected:
	// it plays the rest pose (missing-clip.test.mjs).
	assert.throws( () =>
		b.evaluate( "", 0, false, [ ...layers, { clip: "move", time: 0, weight: 2, lane: "timed" } ], true )
	);
	assert.equal( b.revision(), revision );
	assert.deepEqual( b.socket( "socket" ), a.socket( "socket" ) );
	const p = createCharacterPose( m );
	p.evaluate( "move", .25, true, undefined, true );
	assert.equal( p.cpuEvaluations(), 0 );
	assert.equal( p.evaluate( "move", .25 ), false );
	assert.equal( p.cpuEvaluations(), 1 );
});
test("retained palettes use the appended GPU catalog; a declined batch is named and drawn in its CPU pose", () => {
	const m = model(), pose = createCharacterPose( m ), bank = createPaletteStreams( m, 1 );
	const data = bank.streams[0].data;
	const catalogs = [];
	let gpuAccepts = true;
	/*
	================
	prepareGpuBones
	================
	*/
	function prepareGpuBones( { source, model } ) {
		assert.equal( source, data );
		catalogs.push( model );
		return gpuAccepts;
	}
	pose.evaluate( "move", .1, true, undefined, true );
	bank.update( [ pose ], prepareGpuBones );
	const clip = { ...m.clips[0], name: "new-action" };
	const extended = { ...m, clips: [ ...m.clips, clip ] };
	pose.admitClip( clip );
	pose.evaluate( clip.name, .4, true, undefined, true );
	bank.update( [ pose ], prepareGpuBones, extended );
	assert.deepEqual( catalogs, [ m, extended ] );
	assert.equal( bank.streams[0].data, data );
	gpuAccepts = false;
	// Stale words in the stream: a declined batch uploads its data as it
	// stands, so every slot must be rewritten.
	data.fill( 7 );
	pose.evaluate( clip.name, .5, true, undefined, true );
	const declined = bank.update( [ pose ], batch => {
		batch.refusal = "stream budget";
		return false;
	}, extended );
	assert.deepEqual( declined, [ "stream budget" ] );
	pose.evaluate( clip.name, .6, true, undefined, true );
	assert.deepEqual( bank.update( [ pose ], prepareGpuBones, extended ), [ "batch declined" ] );
	const cpu = new Float32Array( 32 );
	pose.palette( m.primitives[0], cpu );
	assert.notDeepEqual( cpu, IDENTITY_PALETTE );
	assert.deepEqual( data.subarray( 0, cpu.length ), cpu, "the CPU pose, not stale words or the identity" );
	assert.equal( bank.streams[0].cpuValid, false );
});

test("missing socket probes preserve deferred CPU work and later real sockets and palettes", () => {
	const m = model(), actual = createCharacterPose( m ), expected = createCharacterPose( m );
	const out = new Float32Array( 32 ), reference = new Float32Array( 32 );
	for ( const time of [ .1, .8, .2, 86400.75 ] ) {
		actual.evaluate( "move", time, true, undefined, true );
		expected.evaluate( "move", time );
		const before = actual.cpuEvaluations();
		assert.equal( actual.socket( "absent" ), null );
		assert.equal( actual.socket( "equipment:6:R:absent", true ), null );
		assert.equal( actual.cpuEvaluations(), before );
		assert.deepEqual( actual.socket( "socket", true ), expected.socket( "socket", true ) );
		assert.equal( actual.cpuEvaluations(), before + 1 );
		actual.palette( m.primitives[0], out );
		expected.palette( m.primitives[0], reference );
		assert.deepEqual( out, reference );
		assert.equal( actual.cpuEvaluations(), before + 1 );
	}
});

test("without a GPU pass the CPU restores every palette after GPU ownership, including unchanged poses", () => {
	const m = model(),
		a = createCharacterPose( m ),
		b = createCharacterPose( m ),
		bank = createPaletteStreams( m, 2 ),
		expected = new Float32Array( 64 );
	a.evaluate( "move", .2, true, undefined, true );
	b.evaluate( "move", .4, true, undefined, true );
	let requests = 0;
	bank.update( [ a, b ], () => {
		requests++;
		return true;
	} );
	assert.equal( requests, 1 );
	assert.equal( a.cpuEvaluations() + b.cpuEvaluations(), 0 );
	a.evaluate( "move", .6, true, undefined, true );
	bank.update( [ a, b ] );
	a.palette( m.primitives[0], expected );
	b.palette( m.primitives[0], expected, 32 );
	assert.deepEqual( bank.streams[0].data, expected );
	bank.update( [ b, a ] );
	assert.deepEqual( [ ...bank.streams[0].offsets ], [ 0, 2 ] );
	b.palette( m.primitives[0], expected );
	a.palette( m.primitives[0], expected, 32 );
	assert.deepEqual( bank.streams[0].data, expected );
});
test("GPU admission bounds rigs and packs all bindings without changing model inputs", () => {
	const m = model(), snapshot = structuredClone( m ), clips = createGpuClipPlan( m.clips );
	assert.ok( clips );
	const skeleton = createGpuSkeletonPlan( m, clips.nodes );
	assert.ok( skeleton );
	assert.equal( skeleton.configurations.get( m.primitives[0] )[0], 2 );
	assert.equal( skeleton.configurations.get( m.primitives[0] )[9], clips.nodes, "the shader bounds clip tables" );
	assert.deepEqual( m, snapshot );
	// The largest rigs built (the Arabia curse monsters) have 221 nodes; they
	// are admitted, and only a rig past the workgroup's 256 is declined.
	const rig = ( nodes ) => ({ ...m, nodes: Array.from( { length: nodes }, () => m.nodes[0] ) });
	assert.ok( createGpuSkeletonPlan( rig( CURSE_MONSTER_NODES ), clips.nodes ), "a 221-node rig is admitted" );
	assert.equal( createGpuSkeletonPlan( rig( WORKGROUP_NODES + 1 ), clips.nodes ), null );
	assert.throws(
		() => createGpuSkeletonPlan( { ...m, nodes: [ { ...m.nodes[0], parent: 0 } ] }, clips.nodes ),
		/hierarchy/
	);
});

test("models that share clips share one clip plan; a skeleton is per model", () => {
	const m = model(), assembled = { ...m, nodes: [ ...m.nodes ] }, clips = createGpuClipPlan( m.clips );
	assert.ok( clips );
	// The clip set does not depend on the skeleton: an assembled model built
	// on the same clips reads the same tables.
	assert.deepEqual( createGpuClipPlan( assembled.clips )?.data, clips.data );
	const a = createGpuSkeletonPlan( m, clips.nodes ), b = createGpuSkeletonPlan( assembled, clips.nodes );
	assert.ok( a && b );
	assert.deepEqual( a.data, b.data );
	assert.ok( a.data.length < clips.data.length + a.data.length, "skeleton holds no keyframes" );
});

test("a companion with no contributing layers holds its authored idle on GPU and CPU", () => {
	const m = model();
	m.clips[0].name = "stand";
	for ( const layers of [ undefined, [], [ { clip: "stand", weight: 0, time: .2, loop: true, lane: "timed" } ] ] ) {
		const pose = createCharacterPose( m );
		pose.evaluate( "", .5, true, layers, true );
		assert.equal( pose.gpuRefusal(), null );
		assert.equal( pose.gpuSample().layers[0].clip.name, "stand" );
		const palette = new Float32Array( 32 );
		pose.palette( m.primitives[0], palette );
		assert.equal( palette[12], 5 );
	}
});

test("a model with no clips draws its bind pose and refuses nothing (#5658)", () => {
	// A guild flag: one joint, no animation.
	const m = { ...model(), clips: [] }, pose = createCharacterPose( m ), bank = createPaletteStreams( m, 1 );
	pose.evaluate( "", 0, true, undefined, true );
	assert.equal( pose.gpuRefusal(), null );
	assert.equal( pose.gpuSample(), null );
	// The GPU pass declines a batch with nothing to sample; it is never asked.
	let asked = 0;
	const refusals = bank.update( [ pose ], () => {
		asked++;
		return false;
	} );
	assert.equal( asked, 0 );
	assert.deepEqual( refusals, [] );
	const bind = new Float32Array( 32 ), reference = createCharacterPose( m );
	reference.evaluate( "", 0 );
	reference.palette( m.primitives[0], bind );
	assert.deepEqual( bank.streams[0].words, bind, "the stream draws the pose's own bind palette" );
	assert.equal( bank.streams[0].words[29], 3, "the socket joint keeps its 3 units above the root" );
});

test("a model without a stand rests in its bind pose between its motions", () => {
	// A siege engine: it authors a walk, and the native client starts
	// nothing when it stops (8E7150).
	const m = model(), rest = new Float32Array( 32 );
	m.clips[0].name = "walk";
	const engine = createCharacterPose( m ), bank = createPaletteStreams( m, 1 );
	const still = createCharacterPose( { ...m, clips: [] } );
	still.evaluate( "", 0 );
	still.palette( m.primitives[0], rest );
	const sampled = [];
	const gpu = batch => {
		sampled.push( batch.samples.map( sample => sample?.layers[0].clip.name ) );
		return true;
	};
	engine.evaluate( "stand", 1, true, undefined, true );
	assert.equal( engine.gpuRefusal(), null );
	assert.equal( engine.gpuOwned(), false, "its sockets come from the CPU's bind pose" );
	assert.deepEqual( bank.update( [ engine ], gpu ), [] );
	assert.deepEqual( bank.streams[0].data, rest );
	// Driving off samples the walk again, and stopping rests again.
	engine.evaluate( "walk", .5, true, undefined, true );
	assert.deepEqual( bank.update( [ engine ], gpu ), [] );
	assert.deepEqual( sampled, [ [ "walk" ] ] );
	engine.evaluate( "stand", 2, true, undefined, true );
	assert.deepEqual( bank.update( [ engine ], gpu ), [] );
	assert.deepEqual( bank.streams[0].data, rest );
	assert.deepEqual( engine.takeMissingClips(), [ "stand" ] );
});

test("a clip-less model with a mirrored root keeps the mirror in its bind palette", () => {
	// The import adapter's left-handed root (x scaled by -1) over a drop's
	// one joint: an identity palette drew it mirrored, inside out.
	const base = model(), root = { ...base.nodes[0], scale: [ -1, 1, 1 ], translation: [ 0, -.75, 0 ] };
	const m = { ...base, nodes: [ root, base.nodes[1] ], clips: [] };
	const pose = createCharacterPose( m ), bank = createPaletteStreams( m, 1 );
	pose.evaluate( "", 0, true, undefined, true );
	bank.update( [ pose ], () => false );
	const words = bank.streams[0].words;
	assert.equal( words[0], -1, "the root's mirror" );
	assert.equal( words[13], -.75, "the root's offset" );
});

test("a refused pose draws its CPU palette, not the identity, beside GPU siblings", () => {
	const m = model(), a = createCharacterPose( m ), b = createCharacterPose( m ), bank = createPaletteStreams( m, 2 );
	a.evaluate( "move", .2, true, undefined, true );
	// Clips admitted but none playing: the GPU pass refuses the pose ("no clip").
	b.evaluate( "", 0, true, undefined, true );
	const source = new Float32Array( 32 );
	bank.update( [ b, a ], request => {
		assert.equal( request.samples[0], null );
		source.set( request.source.subarray( 0, 32 ) );
		return true;
	} );
	const expected = new Float32Array( 32 );
	b.palette( m.primitives[0], expected );
	assert.notDeepEqual( expected, IDENTITY_PALETTE );
	assert.deepEqual( source, expected, "the refused pose holds its CPU palette" );
});

test("one pose past the GPU layers samples its heaviest layers beside GPU siblings", () => {
	const m = model(), a = createCharacterPose( m ), b = createCharacterPose( m ), bank = createPaletteStreams( m, 2 );
	a.evaluate( "move", .2, true, undefined, true );
	b.evaluate( "", 0, true, [ { clip: "move", time: .5, weight: .5, lane: "event", loop: true }, {
		clip: "move",
		time: .3,
		weight: .5,
		lane: "timed",
		loop: true
	}, ...PAST_GPU_LAYERS ], true );
	const refusals = bank.update( [ b, a ], ( { samples } ) => {
		// The crossfade's two halves outweigh the faintest third layer the
		// sample leaves out (gpu-pose-layers.ts gpuPoseSample).
		assert.equal( samples[0].layers.length, MAX_GPU_LAYERS );
		assert.deepEqual( samples[0].layers.slice( 0, 2 ).map( layer => layer.weight ), [ .5, .5 ] );
		assert.equal( samples[1].layers[0].clip, m.clips[0] );
		return true;
	} );
	assert.deepEqual( refusals, [] );
	assert.equal( a.cpuEvaluations(), 0 );
	assert.equal( b.cpuEvaluations(), 0, "the GPU samples the pose: nothing builds on the CPU" );
});

test("a pose deferred to its consumers builds no skeleton until one asks, then the eager one's bytes", () => {
	const m = model(), eager = createCharacterPose( m ), lazy = createCharacterPose( m );
	const layers = [ { clip: "move", time: .5, weight: .5, lane: "event", loop: true }, {
		clip: "move",
		time: .3,
		weight: .5,
		lane: "timed",
		loop: true
	} ];
	// More layers than the GPU mixes still defer: the GPU samples the
	// heaviest, so nothing builds on the CPU until a consumer asks.
	const hybrid = createCharacterPose( m );
	hybrid.evaluate( "", 0, true, [ ...layers, ...PAST_GPU_LAYERS ], true );
	assert.equal( hybrid.cpuEvaluations(), 0 );
	const out = new Float32Array( 32 ), expected = new Float32Array( 32 );
	for ( const time of [ .1, .4, .9 ] ) {
		const request = layers.map( layer => ({ ...layer, time: layer.time + time }) );
		eager.evaluate( "", 0, true, request );
		assert.equal( lazy.evaluate( "", 0, true, request, "consumer" ), true );
		assert.equal( lazy.evaluate( "", 0, true, request, "consumer" ), false, "the same inputs are no change" );
	}
	assert.equal( lazy.cpuEvaluations(), 0, "three frames without a consumer build nothing" );
	assert.deepEqual( lazy.socket( "socket" ), eager.socket( "socket" ) );
	assert.equal( lazy.cpuEvaluations(), 1 );
	lazy.palette( m.primitives[0], out );
	eager.palette( m.primitives[0], expected );
	assert.deepEqual( out, expected );
	assert.equal( lazy.cpuEvaluations(), 1, "the palette reuses the socket's evaluation" );
});

/*
================
branchedModel

A root with two children: the socket's chain (root, socket) and a side
branch (arm) a socket request never needs. Two clips animate all three.
================
*/
function branchedModel() {
	const node = ( name, parent, y ) => ({
		name,
		parent,
		translation: [ 0, y, 0 ],
		rotation: [ 0, 0, 0, 1 ],
		scale: [ 1, 1, 1 ]
	});
	const turn = ( n, z ) => ({
		node: n,
		path: "rotation",
		interpolation: "LINEAR",
		times: Float32Array.of( 0, 1 ),
		values: Float32Array.of( 0, 0, 0, 1, 0, 0, Math.sin( z ), Math.cos( z ) )
	});
	const slide = ( n, x ) => ({
		node: n,
		path: "translation",
		interpolation: "LINEAR",
		times: Float32Array.of( 0, 1 ),
		values: Float32Array.of( 0, 0, 0, x, 1, 0 )
	});
	return {
		nodes: [ node( "root", -1, 0 ), node( "socket", 0, 3 ), node( "arm", 0, 2 ) ],
		clips: [
			{ name: "cast", duration: 1, channels: [ slide( 0, 4 ), turn( 1, .7 ), turn( 2, -1.1 ), slide( 2, 2 ) ] },
			{ name: "walk", duration: 1, channels: [ turn( 0, .3 ), slide( 1, -3 ), turn( 2, .9 ) ] }
		],
		primitives: [ { joints: [ 0, 1, 2 ], inverseBind: Float32Array.from( [ ...I(), ...I(), ...I() ] ) } ]
	};
}

test("a blended pose sampled by its socket chain first, then the rest, gives the bytes of one whole pass", () => {
	const m = branchedModel();
	const layers = [
		{ clip: "cast", time: .35, weight: .3, lane: "event", loop: true },
		{ clip: "walk", time: .6, weight: .4, lane: "timed", loop: true },
		{ clip: "cast", time: .9, weight: .5, lane: "timed", loop: true }
	];
	for ( const order of [ "socket-first", "palette-first" ] ) {
		const eager = createCharacterPose( m ), lazy = createCharacterPose( m );
		eager.evaluate( "", 0, false, layers );
		lazy.evaluate( "", 0, false, layers, true );
		const expected = new Float32Array( 48 ), out = new Float32Array( 48 );
		eager.palette( m.primitives[0], expected );
		if ( order === "socket-first" ) {
			assert.deepEqual( lazy.socket( "socket" ), eager.socket( "socket" ), order );
			lazy.palette( m.primitives[0], out );
		} else {
			lazy.palette( m.primitives[0], out );
			assert.deepEqual( lazy.socket( "socket" ), eager.socket( "socket" ), order );
		}
		assert.deepEqual( out, expected, order );
	}
});

test("the crystal effect starts at zero on cancellation noise but rejects a real negative age", () => {
	const m = model();
	m.clips[0].name = "effect";
	const pose = createCharacterPose( m );
	const noise = -1.4210854715202004e-14;
	pose.evaluate( "effect", noise, true, undefined, true );
	assert.equal( pose.gpuSample().layers[0].time, 0 );
	assert.throws( () => pose.evaluate( "effect", -.001 ), /Invalid animation layer/ );
	assert.throws( () => pose.evaluate( "effect", NaN ), /Invalid animation layer/ );
});
