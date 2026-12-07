/*
===========================================================================

perf-150-bench.mjs - the 2026-12-07 heap-timeline fixes, measured

  node --expose-gc tools/perf/bench/perf-150-bench.mjs

Drives the production modules directly (no server, no browser), the
runtime tests' way, through the five scenes the heap window charged:

  graph-compile   part-less assemblies over one body, each planned:
                  distinct compiled particle graph images, wall time.
  pose-create     pose evaluators over a 73-node skeleton: wall time
                  and retained heap (per-node arrays vs packed).
  crowd-frames    96 animated actors on one body for 240 frames, then
                  half switch to their part-less assemblies: ms/frame,
                  pose creations on the switch frame, reuses.
  instance-create particle graph instances created and released:
                  wall time (a state slice each vs one staging array).
  clip-retention  a GPU clip set admitted: CPU plan bytes the owner
                  still holds after the upload.

Run it in two trees (before/after) and compare the printed lines; the
counts are exact, the times are this machine's. Heap columns need
--expose-gc.

===========================================================================
*/
import "../../../tests/helpers/native-source-loader.mjs";
import { createStrictGpu, GPU_BUFFER_USAGE, GPU_SHADER_STAGE } from "../../../tests/helpers/strict-gpu.mjs";
import { geometryFake } from "../../../tests/helpers/geometry-commands.mjs";

const { assembleCharacter } = await import( "../../../src/engine/runtime/renderer/characters/character-assembly.ts" );
const { createCharacterPlanCaches } = await import( "../../../src/engine/foundation/animation/character-budget.ts" );
const { createCharacterRenderPlan } = await import(
	"../../../src/engine/foundation/animation/character-render-plan.ts"
);
const { createCharacterPose } = await import( "../../../src/engine/foundation/animation/animation-pose.ts" );
const { createCharacters } = await import( "../../../src/engine/runtime/renderer/characters/characters.ts" );
const { createParticleGraphs } = await import( "../../../src/engine/runtime/renderer/device/particle-graphs.ts" );
const { createGpuAnimationResources } = await import( "../../../src/engine/runtime/renderer/device/animation.ts" );
const { createGpuClipPlan } = await import( "../../../src/engine/foundation/animation/gpu-animation-plan.ts" );

globalThis.GPUBufferUsage = GPU_BUFFER_USAGE;
globalThis.GPUShaderStage = GPU_SHADER_STAGE;

// Part-less assemblies over one body in the graph scene.
const ASSEMBLIES = 48;
// Pose evaluators built in the pose scene.
const POSES = 240;
// Skeletal nodes of the pose scene's model.
const POSE_NODES = 73;
// Actors and frames of the crowd scene.
const CROWD = 96;
const FRAMES = 240;
// Actors switching model on the crowd's switch frame.
const SWITCHED = 48;
// Graph instances created (and released in batches) in the device scene.
const INSTANCES = 1500;
// The graph scene's state words per instance (16 KiB).
const STATE_WORDS = 4096;
// Clips in the retention scene's set.
const PLAN_CLIPS = 40;
// Frames are 60 Hz in the crowd scene.
const FRAME_SECONDS = 1 / 60;

/*
================
heapMiB

The live heap in MiB after a forced collection, or null without one.
================
*/
function heapMiB() {
	if ( !globalThis.gc ) return null;
	globalThis.gc();
	return process.memoryUsage().heapUsed / 1048576;
}

/*
================
report

One measured line.
================
*/
function report( scene, metric, value ) {
	console.log( `${scene.padEnd( 16 )} ${metric.padEnd( 28 )} ${value}` );
}

const identity = () => Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );

/*
================
graphBody

A body whose one primitive carries an authored particle graph.
================
*/
function graphBody() {
	const graph = [ {
		parent: -1,
		parents: [ 0 ],
		births: [ 0 ],
		frames: 20,
		loop: true,
		keepMatrix: true,
		keepOrigin: true,
		positionDepth: 0,
		matrixDepth: 0,
		velocityDepth: 0,
		followDepth: 0,
		scales: [],
		positions: [],
		rotations: [],
		program: { spin: [ .25 ] }
	} ];
	return {
		model: {
			nodes: [ {
				name: "root",
				parent: -1,
				translation: [ 0, 0, 0 ],
				rotation: [ 0, 0, 0, 1 ],
				scale: [ 1, 1, 1 ]
			} ],
			images: [],
			clips: [],
			primitives: [ {
				name: "B0",
				joints: [ 0 ],
				inverseBind: identity(),
				image: -1,
				geometry: {
					positions: new Float32Array( 9 ),
					indices: new Uint32Array( 3 ),
					joints: new Uint32Array( 12 ),
					weights: new Float32Array( 12 )
				}
			} ],
			particleGraph: graph
		},
		images: []
	};
}

/*
================
graphCompile

ASSEMBLIES part-less assemblies over one body, each given a render
plan from one set of plan caches.
================
*/
function graphCompile() {
	const body = graphBody(), source = new Map( [ [ "body", body ] ] ), caches = createCharacterPlanCaches();
	const images = new Set();
	const before = heapMiB(), started = performance.now();
	for ( let i = 0; i < ASSEMBLIES; i++ ) {
		const assembled = assembleCharacter( body, [], source );
		images.add( createCharacterRenderPlan( assembled.model, caches ).particleGraph );
	}
	const ms = performance.now() - started, after = heapMiB();
	report( "graph-compile", "assemblies", ASSEMBLIES );
	report( "graph-compile", "distinct graph images", images.size );
	report( "graph-compile", "ms", ms.toFixed( 2 ) );
	if ( before !== null && after !== null ) report( "graph-compile", "heap delta MiB", (after - before).toFixed( 2 ) );
}

/*
================
poseModel

A POSE_NODES chain with one clip animating its last node.
================
*/
function poseModel() {
	const nodes = [];
	for ( let i = 0; i < POSE_NODES; i++ ) {
		nodes.push( {
			name: `n${i}`,
			parent: i - 1,
			translation: [ 0, 1, 0 ],
			rotation: [ 0, 0, 0, 1 ],
			scale: [ 1, 1, 1 ]
		} );
	}
	return {
		nodes,
		images: [],
		clips: [ {
			name: "move",
			duration: 1,
			channels: [ {
				node: POSE_NODES - 1,
				path: "translation",
				interpolation: "LINEAR",
				times: Float32Array.of( 0, 1 ),
				values: Float32Array.of( 0, 0, 0, 0, 1, 0 )
			} ]
		} ],
		primitives: [ {
			name: "body",
			joints: [ 0 ],
			inverseBind: identity(),
			image: -1,
			geometry: {
				positions: new Float32Array( 9 ),
				indices: new Uint32Array( 3 ),
				joints: new Uint32Array( 12 ),
				weights: new Float32Array( 12 )
			}
		} ]
	};
}

/*
================
poseCreate

POSES evaluators over the pose model, all retained.
================
*/
function poseCreate() {
	const model = poseModel(), poses = [];
	const before = heapMiB(), started = performance.now();
	for ( let i = 0; i < POSES; i++ ) poses.push( createCharacterPose( model ) );
	const ms = performance.now() - started, after = heapMiB();
	report( "pose-create", "poses", POSES );
	report( "pose-create", "ms", ms.toFixed( 2 ) );
	if ( before !== null && after !== null ) {
		report( "pose-create", "retained MiB", (after - before).toFixed( 2 ) );
		report( "pose-create", "retained KiB/pose", ((after - before) * 1024 / POSES).toFixed( 1 ) );
	}
	return poses.length;
}

/*
================
channelClip

A clip that moves the root along x.
================
*/
function channelClip( name ) {
	return {
		name,
		duration: 1,
		channels: [ {
			node: 0,
			path: "translation",
			interpolation: "LINEAR",
			times: Float32Array.of( 0, 1 ),
			values: Float32Array.of( 0, 0, 0, 10, 0, 0 )
		} ]
	};
}

/*
================
crowdFrames

CROWD actors on one body, FRAMES frames; at the halfway frame SWITCHED
of them change to their part-less assemblies.
================
*/
function crowdFrames() {
	const images = {
		upload() {
			throw Error( "The body has no image" );
		},
		release() {}
	};
	const view = Float32Array.of( .01, 0, 0, 0, 0, .01, 0, 0, 0, 0, .001, 0, 0, 0, .5, 1 );
	const pose = { regionId: 257, x: 0, y: 0, z: 0, yaw: 0 };
	const body = {
		nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
		images: [],
		clips: [ channelClip( "move" ), channelClip( "run" ) ],
		primitives: [ {
			name: "body",
			node: 0,
			joints: [ 0 ],
			inverseBind: identity(),
			image: -1,
			geometry: {
				positions: new Float32Array( 9 ),
				indices: Uint32Array.of( 0, 1, 2 ),
				transform: identity(),
				material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: false, doubleSided: true }
			}
		} ]
	};
	const owner = createCharacters();
	owner.model( "body", body, [] );
	for ( let i = 0; i < SWITCHED; i++ ) owner.assembly( `asm-${i}`, "body", [] );
	const gpu = geometryFake( {} );
	const actor = ( gid, model, seconds ) => ({
		gid,
		model,
		pose,
		clip: "move",
		time: (seconds + gid * .01) % 1,
		loop: true,
		scale: 1
	});
	let switchCreations = -1, switchReuses = -1;
	try {
		const started = performance.now();
		for ( let frame = 0; frame < FRAMES; frame++ ) {
			const seconds = frame * FRAME_SECONDS, switched = frame >= FRAMES / 2;
			const actors = [];
			for ( let gid = 0; gid < CROWD; gid++ ) {
				actors.push( actor( gid, switched && gid < SWITCHED ? `asm-${gid}` : "body", seconds ) );
			}
			owner.actors( actors );
			owner.prepare( gpu, images, 257, view, false, seconds );
			if ( frame === FRAMES / 2 ) {
				switchCreations = owner.stats().poseCreations;
				switchReuses = owner.stats().poseReuses ?? -1;
			}
		}
		const ms = performance.now() - started;
		report( "crowd-frames", "actors x frames", `${CROWD} x ${FRAMES}` );
		report( "crowd-frames", "ms/frame", (ms / FRAMES).toFixed( 3 ) );
		report( "crowd-frames", "switch pose creations", switchCreations );
		report( "crowd-frames", "switch pose reuses", switchReuses );
	} finally {
		owner.dispose( gpu, null );
	}
}

/*
================
instanceCreate

INSTANCES graph instances of one image, released in batches.
================
*/
function instanceCreate() {
	const gpu = createStrictGpu();
	const device = /** @type {GPUDevice} */ (/** @type {unknown} */ (gpu.device));
	const graphs = createParticleGraphs( { device, retire: () => {}, storageLimit: 1 << 26 } );
	const image = {
		plan: new Uint32Array( 256 ),
		state: Uint32Array.from( { length: STATE_WORDS }, ( _, i ) => i ),
		horizon: 1
	};
	const started = performance.now();
	for ( let batch = 0; batch < INSTANCES / 100; batch++ ) {
		const ids = [];
		for ( let i = 0; i < 100; i++ ) ids.push( graphs.create( image, i ) );
		for ( const id of ids ) graphs.release( id );
		graphs.beginFrame();
	}
	report( "instance-create", "instances", INSTANCES );
	report( "instance-create", "ms", (performance.now() - started).toFixed( 2 ) );
	graphs.dispose();
}

/*
================
clipRetention

A PLAN_CLIPS set admitted to the GPU animation owner.
================
*/
async function clipRetention() {
	const gpu = createStrictGpu();
	const device = /** @type {GPUDevice} */ (/** @type {unknown} */ (gpu.device));
	const owner = createGpuAnimationResources( device );
	await owner.ready;
	const clips = [];
	for ( let i = 0; i < PLAN_CLIPS; i++ ) clips.push( channelClip( `clip-${i}` ) );
	const primitive = { joints: [ 0 ], inverseBind: identity() };
	const model = {
		nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
		clips,
		primitives: [ primitive ]
	};
	const source = new Float32Array( 16 );
	const admitted = owner.prepare( {
		source,
		model,
		primitive,
		samples: [ {
			layers: [ { clip: clips[0], time: .2, weight: 1, event: false } ],
			volume: 2,
			female: false,
			rotatedNode: -1,
			rotation: [ 0, 0, 0, 1 ]
		} ],
		owners: [ {} ],
		versions: [ 1 ],
		revision: 1
	}, { size: 64 } );
	const planBytes = createGpuClipPlan( clips )?.data.byteLength ?? 0;
	report( "clip-retention", "admitted", admitted );
	report( "clip-retention", "full plan KiB", (planBytes / 1024).toFixed( 1 ) );
	report( "clip-retention", "CPU plan bytes held", owner.stats().clipPlanBytes ?? "stat absent" );
	owner.release( source );
	owner.dispose();
}

graphCompile();
poseCreate();
crowdFrames();
instanceCreate();
await clipRetention();
