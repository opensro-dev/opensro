/*
===========================================================================

character-emitters.ts - particle emitters' simulation and their held
clocks

Owns each emitting actor's emission history (birth transforms, particle
programs, its particle graph instance's clock and holder link), the shared
particle random table, and the clocks of emitters held by a model. Birth
transforms belong to the actor lifetime, not GPU batches: they are kept
across culling and batch membership changes.

A particle graph runs on the GPU (device/particle-graphs.ts): this module
publishes its lifecycle only, an instance at a fresh history, a step a
frame (the clock's target tick, the holder transform, the emission stop
and a region shift) and its release with the history. An attached
holder's step names its GPU socket job, so its ticks and its holder
follow (particle-holder-link.ts) take this frame's composed world on the
GPU, not the readback its CPU transform replays. A history whose
instance belongs to another device's executor starts over.

The original ticks an object attached to a compound only on a frame the
compound is in view, by that frame's time (A9EFB0 -> A956F0), so an
emitter held out of view is neither advanced nor drawn and its clock
stops. The registered light effects (deferredParticle) keep their own
query clock.

===========================================================================
*/
import type { CharacterActor, CharacterModel, CharacterPrimitive } from "@/engine/contracts/character";
import { writeRegionOffsetXZ } from "@/engine/foundation/world/world-space";
import { graphStartTick } from "@/engine/foundation/animation/particle-graph-clock";
import { particleRandomTable, initializeParticle } from "@/engine/foundation/animation/particle-program";
import { scaleDraws } from "@/engine/foundation/animation/particle-gpu-program";
import { particleGraphTime } from "@/engine/foundation/animation/particle-graph-clock";
import { PARTICLE_TICKS_PER_SECOND } from "@/engine/foundation/animation/particle-presentation";
import type { createDeferredParticles } from "@/engine/foundation/animation/deferred-particles";
import type { ParticleGraphStep, ParticleGraphs } from "../internal/gpu-contract";
import {
	BORN_FLOATS,
	BORN_RANDOM,
	BORN_REGION,
	type GraphClock,
	gpuParticlePrimitive,
	type ParticleHistory,
	type ParticleRandom
} from "./particle-streams";
import type { ActorTransforms } from "./actor-transforms";
import type { GpuSockets } from "./gpu-sockets";
import { EMITTER_REACH, type CharacterCulling } from "./character-culling";
import type { CharacterModels } from "./character-models";
import type { ModelResource, PrepareFrame } from "./character-types";

// A birth transform's floats, and where its translation sits.
const MATRIX_FLOATS = 16;
const TRANSLATION_X = 12;
const TRANSLATION_Z = 14;
const MATRIX_LAST = 15;
// A holder with no GPU socket job.
const NO_JOB = -1;
// A graph clock before its first step, and the slack an actor time takes
// before it reaches a whole tick (advanceParticleGraph's 1e-6).
const NO_TICK = -1;
const TICK_SLACK = 1e-6;
// A graph's backlog below this many seconds always steps on: a frame that
// slow is already a hitch, so a running game never restarts a graph, and a
// graph whose warm window is tiny is not restarted every slow frame.
const MIN_GRAPH_RESTART_SECONDS = 2;
// How far the shared random cursor moves at each graph instance's
// creation. INFERENCE: the native cursor is one for every effect, and each
// instance now draws from its own cursor (particle-graph-shader.ts), so
// instances made together start apart instead of repeating one stream.
const GRAPH_CURSOR_STRIDE = 97;

type DeferredParticles = ReturnType<typeof createDeferredParticles>;
export type EmitterHistory = ParticleHistory & {
	model: string;
	time: number;
	cycle: number;
	origin: number;
	bytes: number;
	graph?: GraphClock;
};
// A graph owns all births on the device. Share empty CPU history
// fields across graph instances, including a device without graph support.
const EMPTY_BIRTHS: readonly never[] = [];
const EMPTY_CURSORS = new Int32Array( 0 );
type Shift = readonly [number, number];

/*
================
GraphStepInput

What one graph emitter's frame steps by: its model, its holder's CPU
transform (before the header scale) and GPU socket job, the region shift
since the last frame and the tick the clock reaches.
================
*/
type GraphStepInput = {
	model?: CharacterModel;
	transform: Float32Array;
	job: number;
	shift: Shift;
	target: number;
};

/*
================
EmitterPorts

The owners emitters read: residency, placement, the holders' GPU socket
jobs, the view test and the light effects' query samples.
================
*/
export type EmitterPorts = {
	models: CharacterModels;
	transforms: ActorTransforms;
	sockets: GpuSockets;
	culling: CharacterCulling;
	deferred: DeferredParticles;
};

/*
================
createCharacterEmitters
================
*/
export function createCharacterEmitters( ports: EmitterPorts ) {
	const { models, transforms, sockets, culling, deferred } = ports;
	const random: ParticleRandom = { table: particleRandomTable(), index: 0 };
	// This frame's choice: emitted particles tick on the GPU (simulate); a
	// change restarts every history, whose state belongs to one mode.
	let gpuTicks = false;
	// This pass's view header in the device's graph frames, claimed with the
	// first graph (viewOf) and returned at dispose.
	let viewGraphs: ParticleGraphs | null = null, viewIndex = 0;
	// Each primitive's births in time order (advanceGpuBirths), and the
	// births one frame bears, in index order.
	const birthOrders = new WeakMap<CharacterPrimitive, Int32Array>();
	const dueBirths: number[] = [];
	const births = new Map<number, EmitterHistory>();
	// The births in birth order, mirrored record by record (noteBirth,
	// drop, clearHistories): the one whole-book reader (the plan's
	// retainedBytes) walks records, not map entry pairs.
	const birthList: { gid: number; history: EmitterHistory; }[] = [];
	// The clocks of emitters held by a model (an attachment, or a scenery
	// placement): offset is the time spent hidden, last the source time
	// last seen, hidden this frame's view test.
	const viewClocks = new Map<number, { offset: number; last: number; hidden: boolean; }>();
	// The light effects without a held clock whose holder this frame's view
	// test put out of view (testHeld); refilled every frame.
	const unheldHidden = new Set<number>();
	// advanceEmitter's input to advanceGraphEmitter, and the step it
	// publishes; the executor copies the step.
	const graphInput: GraphStepInput = {
		transform: new Float32Array( MATRIX_FLOATS ),
		job: NO_JOB,
		shift: [ 0, 0 ],
		target: NO_TICK
	};
	// advanceEmitter's region shift for this step, written in place:
	// both consumers (advanceGraphEmitter's step, advanceBirths) read
	// it before the next emitter advances.
	const shiftScratch: [number, number] = [ 0, 0 ];
	const graphStep: ParticleGraphStep = {
		last: NO_TICK,
		target: NO_TICK,
		start: 0,
		stop: Infinity,
		keepRoots: false,
		shiftX: 0,
		shiftZ: 0,
		scale: [ 1, 1, 1 ],
		transform: new Float32Array( MATRIX_FLOATS ),
		job: NO_JOB,
		channel: null
	};

	/*
	================
	viewOf

	This pass's view header in graphs, claimed on first use.
	================
	*/
	function viewOf( graphs: ParticleGraphs ): number {
		if ( viewGraphs === graphs ) return viewIndex;
		viewGraphs?.releaseView( viewIndex );
		viewGraphs = graphs;
		viewIndex = graphs.claimView();
		return viewIndex;
	}

	/*
	================
	newGraph

	A GPU instance of the model's graph, its clock not yet started; none
	before the executor is built.
	================
	*/
	function newGraph( graphs: ParticleGraphs | undefined, plan: ModelResource["plan"] ): GraphClock | undefined {
		const image = plan.particleGraph;
		if ( !graphs || !image ) return undefined;
		const id = graphs.create( image, random.index );
		random.index = (random.index + GRAPH_CURSOR_STRIDE) % random.table.length;
		return {
			id,
			graphs,
			image,
			view: viewOf( graphs ),
			startTick: 0,
			frame: NO_TICK
		};
	}

	/*
	================
	forget

	A history leaves: its graph instance is released.
	================
	*/
	function forget( history: EmitterHistory | undefined ) {
		if ( history?.graph ) history.graph.graphs.release( history.graph.id );
	}

	/*
	================
	newHistory

	A fresh emission history for actor at the frame's origin and cycle.
	================
	*/
	function newHistory(
		frame: PrepareFrame,
		actor: CharacterActor,
		model: CharacterModel,
		plan: ModelResource["plan"]
	): EmitterHistory {
		const graph = model.particleGraph ? newGraph( frame.geometry.particleGraphs?.(), plan ) : undefined;
		if ( model.particleGraph && plan.particleGraph && !graph ) frame.geometry.noteEarlyGraph?.();
		return {
			model: actor.model,
			time: actor.time,
			cycle: frame.cycles.get( actor.gid ) ?? 0,
			origin: frame.origin,
			bytes: plan.particleBytes,
			graph,
			programs: plan.graphHistory ? EMPTY_BIRTHS : model.primitives.map( () => [] ),
			born: plan.graphHistory ? EMPTY_BIRTHS : model.primitives.map( p =>
				p.emission ?
					new Float64Array( (p.emission.capacity ?? p.emission.births.length) * BORN_FLOATS ) :
					undefined
			),
			fresh: plan.graphHistory ? EMPTY_BIRTHS : model.primitives.map( () => [] ),
			cursors: plan.graphHistory ? EMPTY_CURSORS : new Int32Array( model.primitives.length ),
			matrices: plan.graphHistory ? EMPTY_BIRTHS : model.primitives.map( p =>
				p.emission ?
					new Float32Array( (p.emission.capacity ?? p.emission.births.length) * MATRIX_FLOATS ).fill( NaN ) :
					undefined
			)
		};
	}

	/*
	================
	particleHistory

	The actor's retained emission history, restarted when its model, time
	or emission cycle moves backwards or changes.
	================
	*/
	function particleHistory(
		frame: PrepareFrame,
		actor: CharacterActor,
		model: CharacterModel,
		plan: ModelResource["plan"]
	): EmitterHistory {
		const history = births.get( actor.gid );
		const current = history && history.model === actor.model && actor.time >= history.time &&
			history.cycle === (frame.cycles.get( actor.gid ) ?? 0) &&
			(!model.particleGraph || history.graph?.graphs === frame.geometry.particleGraphs?.()) &&
			!graphFellBehind( history, actor, model );
		if ( current ) return history;
		forget( history );
		const fresh = newHistory( frame, actor, model, plan );
		births.set( actor.gid, fresh );
		noteBirth( actor.gid, fresh );
		return fresh;
	}

	/*
	================
	graphFellBehind

	Whether the graph's clock is further behind the actor than a fresh
	start would tick (graphStartTick's warm window). The step shader ticks
	every tick from its last to its target on one thread (advance), and a
	repeating graph's target has no horizon: after a hidden tab (no frames,
	the actor clock running on) each looping effect replayed the whole gap
	in one dispatch, 20 ticks a second hidden for every instance - in a
	crowded fight a multi-second GPU hang, the desktop freeze and "Device
	was lost" of #5894. A restart reaches the same steady state from its
	warm window: two lifetime chains, measured to keep the live count of a
	full 600 s replay (particle-graph-clock.ts). A non-repeating graph starts
	at 0, so its fresh window is never the smaller and it never restarts.
	================
	*/
	function graphFellBehind( history: EmitterHistory, actor: CharacterActor, model: CharacterModel ): boolean {
		const clock = history.graph;
		if ( !clock || clock.frame < 0 || !model.particleGraph ) return false;
		const actorTick = Math.floor( actor.time * PARTICLE_TICKS_PER_SECOND + TICK_SLACK );
		const backlog = Math.min( actorTick - clock.startTick, clock.image.horizon ) - clock.frame;
		if ( backlog <= MIN_GRAPH_RESTART_SECONDS * PARTICLE_TICKS_PER_SECOND ) return false;
		const fresh = actorTick - graphStartTick( model.particleGraph, actorTick, !!actor.loop );
		return backlog > fresh;
	}

	/*
	================
	stepGraph

	The graph's step this frame, every frame: its ticks up to target at the
	holder, the region shift since the last step, and the holder follow the
	step writes after its ticks. The holder is transform under the program
	header scale (an .efp v12+ header float, the compiled model's
	"effect-scale" root node, program.ts), applied on the GPU: the compiled
	nodes already sit under that root, so their positions scale with it;
	the graph read only its palette, which sized the elements but left their
	positions, sphere and cone radii and velocities at full size (v1.696
	Steam Punk's avatar_m_steampunk.efp, scale 0.175, burst ~6x too wide).
	INFERENCE: the header scale applies to the whole program, as it does to
	its nodes. Every v1.150 program is v11 (scale 1), so native content is
	unchanged. job is the holder's GPU socket job (NO_JOB: none), whose
	world this frame replaces transform on the GPU.
	================
	*/
	function stepGraph( actor: CharacterActor, model: CharacterModel, clock: GraphClock, step: GraphStepInput ) {
		graphStep.last = clock.frame;
		graphStep.target = Math.max( step.target, clock.frame );
		graphStep.start = clock.startTick;
		graphStep.stop = actor.emissionEnd ?? Infinity;
		graphStep.keepRoots = !!actor.loop;
		graphStep.shiftX = step.shift[0];
		graphStep.shiftZ = step.shift[1];
		graphStep.scale = model.nodes[0]!.scale;
		graphStep.transform = step.transform;
		graphStep.job = step.job;
		graphStep.channel = step.job === NO_JOB ? null : sockets.channel();
		clock.graphs.step( clock.id, graphStep );
	}

	/*
	================
	advanceGraphEmitter

	Step a particle-graph emitter's GPU instance to the actor's time: a
	fresh clock starts at graphStartTick, and a step runs every frame, its
	ticks only when one is due. B153A0 carries linked elements by the
	holder every draw: the step measures this frame's holder against the
	graph's last tick on the GPU (particle-graph-shader.ts writeFollow).
	================
	*/
	function advanceGraphEmitter(
		frame: PrepareFrame,
		actor: CharacterActor,
		history: EmitterHistory,
		step: GraphStepInput
	) {
		const clock = history.graph!, model = step.model!;
		const actorTick = Math.floor( actor.time * PARTICLE_TICKS_PER_SECOND + TICK_SLACK );
		if ( clock.frame < 0 ) clock.startTick = graphStartTick( model.particleGraph!, actorTick, !!actor.loop );
		step.target = Math.min( actorTick - clock.startTick, clock.image.horizon );
		step.job = sockets.jobOf( actor, frame.transforms );
		stepGraph( actor, model, clock, step );
		clock.frame = Math.max( step.target, clock.frame );
		// Its frame for every stream drawing it (device/particle-graph-frames.ts):
		// the graph clock and the tick fraction the CPU rows once carried.
		const graphTime = particleGraphTime( clock, actor.time );
		clock.graphs.publish( clock.id, graphTime, graphTime * PARTICLE_TICKS_PER_SECOND - clock.frame );
	}

	/*
	================
	bornParticle

	Records birth b of primitive p at transform, initializing its program.
	================
	*/
	function bornParticle(
		primitive: CharacterPrimitive,
		history: ParticleHistory,
		p: number,
		b: number,
		transform: Float32Array
	) {
		history.matrices[p]!.set( transform, b * MATRIX_FLOATS );
		const program = primitive.particleProgram;
		if ( !program ) return;
		const sample = initializeParticle( program, random.table, random.index, transform );
		random.index = sample.index;
		history.programs[p]![b] = sample.state;
	}

	/*
	================
	advanceBirths

	One emitting primitive's births: live ones shift with the origin, due
	ones are born at the actor's transform, a following emission tracks it.
	================
	*/
	function advanceBirths(
		actor: CharacterActor,
		primitive: CharacterPrimitive,
		history: ParticleHistory,
		p: number,
		transform: Float32Array,
		shift: Shift
	) {
		const emission = primitive.emission!, matrices = history.matrices[p]!;
		for ( let b = 0; b < emission.births.length; b++ ) {
			const birth = emission.births[b]!, offset = b * MATRIX_FLOATS;
			if ( actor.emissionEnd !== undefined && birth >= actor.emissionEnd ) continue;
			const live = Number.isFinite( matrices[offset + MATRIX_LAST] );
			if ( live ) matrices[offset + TRANSLATION_X]! += shift[0];
			if ( live ) matrices[offset + TRANSLATION_Z]! += shift[1];
			const due = !live && actor.time >= birth && actor.time - birth < emission.lifetime;
			if ( due ) bornParticle( primitive, history, p, b, transform );
			if ( emission.follow ) matrices.set( transform, offset );
		}
	}

	/*
	================
	birthOrder

	primitive's birth indices by birth time (equal times by index).
	================
	*/
	function birthOrder( primitive: CharacterPrimitive ): Int32Array {
		let order = birthOrders.get( primitive );
		if ( order ) return order;
		const births = primitive.emission!.births;
		order = Int32Array.from( births.keys() ).sort( ( a, b ) => births[a]! - births[b]! || a - b );
		birthOrders.set( primitive, order );
		return order;
	}

	/*
	================
	bornGpu

	bornParticle for a GPU-tick primitive: the birth's region and random
	cursor kept for its record, its scale draws reserved past the cursor
	(particle-gpu-program.ts scaleDraws), and the birth queued for its
	record (particle-streams.ts writeGpuRow).
	================
	*/
	function bornGpu(
		primitive: CharacterPrimitive,
		history: EmitterHistory,
		p: number,
		b: number,
		transform: Float32Array
	) {
		bornParticle( primitive, history, p, b, transform );
		const born = history.born[p]!, program = primitive.particleProgram;
		born[b * BORN_FLOATS + BORN_REGION] = history.origin;
		born[b * BORN_FLOATS + BORN_RANDOM] = random.index;
		history.fresh[p]!.push( b );
		if ( !program ) return;
		const draws = scaleDraws( program, primitive.emission!.lifetime );
		random.index = (random.index + draws) % random.table.length;
	}

	/*
	================
	gpuBirthDue

	advanceBirths' due test for birth b of a passed birth time: within the
	slots, before the emission end and inside its lifetime.
	================
	*/
	function gpuBirthDue( actor: CharacterActor, primitive: CharacterPrimitive, b: number, slots: number ): boolean {
		const emission = primitive.emission!, birth = emission.births[b]!;
		if ( b >= slots || actor.emissionEnd !== undefined && birth >= actor.emissionEnd ) return false;
		return actor.time - birth < emission.lifetime;
	}

	/*
	================
	advanceGpuBirths

	advanceBirths for a GPU-tick primitive, without visiting every birth
	each frame: a cursor walks the births in time order, and the births a
	frame bears are born in index order, as advanceBirths bore them. A
	following emission is advanceBirths' first frame: the births due are
	born, and every other one is live without a program from then on (its
	moving matrix is the row's transform, particle-shader.ts). No birth is
	shifted by a region crossing: the pass shifts it from its birth region.
	================
	*/
	function advanceGpuBirths(
		actor: CharacterActor,
		primitive: CharacterPrimitive,
		history: EmitterHistory,
		p: number,
		transform: Float32Array
	) {
		const emission = primitive.emission!, order = birthOrder( primitive );
		const slots = history.matrices[p]!.length / MATRIX_FLOATS;
		if ( emission.follow && history.cursors[p] === order.length ) return;
		let c = history.cursors[p]!;
		dueBirths.length = 0;
		for ( ; c < order.length && emission.births[order[c]!]! <= actor.time; c++ ) {
			if ( gpuBirthDue( actor, primitive, order[c]!, slots ) ) dueBirths.push( order[c]! );
		}
		history.cursors[p] = emission.follow ? order.length : c;
		dueBirths.sort( ( x, y ) => x - y );
		for ( let bIndex = 0, bList = dueBirths; bIndex < bList.length; bIndex++ ) {
			const b = bList[bIndex]!;
			bornGpu( primitive, history, p, b, transform );
		}
		if ( emission.follow ) followUnborn( history, p, slots, transform );
	}

	/*
	================
	followUnborn

	A following emission's first frame: every birth not born live, without
	a program, at transform (advanceBirths' follow write).
	================
	*/
	function followUnborn( history: EmitterHistory, p: number, slots: number, transform: Float32Array ) {
		const matrices = history.matrices[p]!, born = history.born[p]!;
		for ( let b = 0; b < slots; b++ ) {
			if ( Number.isFinite( matrices[b * MATRIX_FLOATS + MATRIX_LAST] ) ) continue;
			matrices.set( transform, b * MATRIX_FLOATS );
			born[b * BORN_FLOATS + BORN_REGION] = history.origin;
			history.fresh[p]!.push( b );
		}
	}

	/*
	================
	advanceBirthEmitter

	Shift live birth transforms with the origin and record new births at the
	actor's transform, initializing their particle programs.
	================
	*/
	function advanceBirthEmitter(
		actor: CharacterActor,
		model: CharacterModel,
		history: EmitterHistory,
		transform: Float32Array,
		shift: Shift
	) {
		for ( let p = 0; p < model.primitives.length; p++ ) {
			const primitive = model.primitives[p]!;
			if ( !primitive.emission || !history.matrices[p] ) continue;
			if ( gpuTicks && gpuParticlePrimitive( model, primitive ) ) {
				advanceGpuBirths( actor, primitive, history, p, transform );
				continue;
			}
			advanceBirths( actor, primitive, history, p, transform, shift );
		}
	}

	/*
	================
	advanceEmitter

	Advance an admitted emitter's history to the actor's time.
	================
	*/
	function advanceEmitter( frame: PrepareFrame, actor: CharacterActor, resource: ModelResource ) {
		const { byGid, origin } = frame, model = resource.model;
		const history = particleHistory( frame, actor, model, resource.plan );
		const transform = transforms.transformFor( actor, byGid, origin, frame.transforms );
		if ( !transform ) return;
		writeRegionOffsetXZ( origin, history.origin, shiftScratch );
		const shift = shiftScratch;
		// The current region: a GPU birth keeps the region it was born in.
		history.origin = origin;
		if ( history.graph && model.particleGraph ) {
			graphInput.model = model;
			graphInput.transform = transform;
			graphInput.shift = shift;
			advanceGraphEmitter( frame, actor, history, graphInput );
		} else if ( !model.particleGraph ) {
			advanceBirthEmitter( actor, model, history, transform, shift );
		}
		history.time = actor.time;
	}

	/*
	================
	heldOutOfView

	Whether a held emitter's holder is out of view this frame: a scenery
	placement by the world's own test (holderVisible), an attachment by the
	sphere around its holder chain against the frame's frusta, and a free
	emitter (a projectile, a ground effect) by its own sphere grown to
	EMITTER_REACH. A frame without a view (a preview) holds nothing out of
	view.
	================
	*/
	function heldOutOfView( frame: PrepareFrame, actor: CharacterActor, frusta: readonly Float64Array[] ): boolean {
		if ( !viewClocks.has( actor.gid ) || !frusta.length || frame.preview ) return false;
		if ( actor.holderVisible === false ) return true;
		const reach = actor.attachment === undefined ? EMITTER_REACH : 0;
		return culling.chainInView( frame, actor, frusta, reach ) === false;
	}

	/*
	================
	noteBirth

	Keeps birthList the births map's mirror: a born (or reborn) gid's
	record names its current history.
	================
	*/
	function noteBirth( gid: number, history: EmitterHistory ) {
		for ( let i = 0; i < birthList.length; i++ ) {
			if ( birthList[i]!.gid !== gid ) continue;
			birthList[i]!.history = history;
			return;
		}
		birthList.push( { gid, history } );
	}

	/*
	================
	clearHistories
	================
	*/
	function clearHistories() {
		for ( const history of births.values() ) forget( history );
		births.clear();
		birthList.length = 0;
	}

	/*
	================
	advanceClock

	A known held clock's step to time: it starts over when the source
	restarts, and gains the elapsed time while the last view test hid it.
	================
	*/
	function advanceClock( clock: { offset: number; last: number; hidden: boolean; }, time: number ) {
		if ( time < clock.last ) clock.offset = 0;
		else if ( clock.hidden ) {
			// Preserve the age at hide time. Adding hidden deltas can round
			// the offset past the source and pose a newborn at negative time.
			const age = clock.last - clock.offset;
			clock.offset = time - age;
		}
		clock.last = time;
	}

	return {
		random,
		history: ( gid: number ) => births.get( gid ),
		/*
		================
		drop
		================
		*/
		drop( gid: number ) {
			forget( births.get( gid ) );
			const dropped = births.delete( gid );
			if ( dropped ) {
				for ( let i = 0; i < birthList.length; i++ ) {
					if ( birthList[i]!.gid !== gid ) continue;
					birthList[i] = birthList[birthList.length - 1]!;
					birthList.length--;
					break;
				}
			}
			return dropped;
		},
		historyList: (): readonly { gid: number; history: EmitterHistory; }[] => birthList,
		cycleOf: ( gid: number ) => births.get( gid )?.cycle,
		/*
		================
		heldClock

		The time an emitter has spent out of view, to take off its source
		time; 0 for any other actor. Each frame adds the time since the
		last frame when the last view test hid the emitter, and starts over
		when the source restarts. Every emitter is held this way, a fight's
		free effects too: one out of view keeps its history but is neither
		advanced nor drawn (candidate), and resumes where it paused.
		================
		*/
		heldClock( actor: CharacterActor ): number {
			if ( actor.deferredParticle ) return 0;
			if ( !models.get( actor.model )?.plan.emission ) return 0;
			const clock = viewClocks.get( actor.gid );
			if ( !clock ) viewClocks.set( actor.gid, { offset: 0, last: actor.time, hidden: false } );
			else advanceClock( clock, actor.time );
			return clock?.offset ?? 0;
		},
		/*
		================
		testHeld

		The frame's view test of every held emitter (heldOutOfView); the
		clocks of departed actors are dropped. A light effect on the
		immediate route (deferred-particles.ts: drawn by depth, not by a
		query) has no held clock - its own clock ticks while it draws - so
		its holder chain is tested here alone: out of view, it is neither
		advanced nor drawn, as an equipment glow on a fighter behind the
		camera was every frame.
		================
		*/
		testHeld( frame: PrepareFrame, frusta: readonly Float64Array[] ) {
			for ( const [gid, clock] of viewClocks ) {
				const actor = frame.byGid.get( gid );
				if ( !actor ) viewClocks.delete( gid );
				else clock.hidden = heldOutOfView( frame, actor, frusta );
			}
			unheldHidden.clear();
			if ( !frusta.length || frame.preview ) return;
			for ( let actorIndex = 0, actorList = frame.frameActors; actorIndex < actorList.length; actorIndex++ ) {
				const actor = actorList[actorIndex]!;
				if ( actor.attachment === undefined || viewClocks.has( actor.gid ) ) continue;
				if ( !deferred.sample( actor.gid ) ) continue;
				if ( culling.chainInView( frame, actor, frusta ) === false ) unheldHidden.add( actor.gid );
			}
		},
		/*
		================
		candidate

		Whether this pass may admit the actor as an emitter: its model emits,
		it and its chain are resident, it is not held out of view
		(testHeld), and a light effect behind a query draws this frame
		(joinDeferred completed it). A held emitter out of view keeps its
		history and its storage charge (retainedBytes), but is not advanced
		or drawn.
		================
		*/
		candidate( frame: PrepareFrame, actor: CharacterActor ): boolean {
			if ( actor.deferredParticle && !deferred.sample( actor.gid )?.draw ) return false;
			if ( viewClocks.get( actor.gid )?.hidden || unheldHidden.has( actor.gid ) ) return false;
			const resource = models.get( actor.model ), chain = frame.chains.get( actor.gid )!;
			return !!resource?.model && !!resource.plan.emission && chain.length > 0 &&
				chain.every( value => models.has( value.model ) );
		},
		/*
		================
		simulate

		Advance the plan's admitted emitters, in admission order: the plan
		decides who draws, this is the particle simulation. Nothing the plan
		reads depends on it (planDeferred places light effects on its own
		transforms), so the order of the random table's draws is unchanged.
		================
		*/
		simulate( frame: PrepareFrame, simulated: readonly CharacterActor[] ) {
			const ticks = !!frame.geometry.particleTicks?.();
			if ( ticks !== gpuTicks ) clearHistories();
			gpuTicks = ticks;
			const graphs = frame.geometry.particleGraphs?.();
			if ( frame.view && graphs ) graphs.view( frame.view, viewOf( graphs ) );
			for ( let actorIndex2 = 0, actorList2 = simulated; actorIndex2 < actorList2.length; actorIndex2++ ) {
				const actor = actorList2[actorIndex2]!;
				advanceEmitter( frame, actor, models.get( actor.model )! );
			}
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			clearHistories();
			viewClocks.clear();
			viewGraphs?.releaseView( viewIndex );
			viewGraphs = null;
		}
	};
}

export type CharacterEmitters = ReturnType<typeof createCharacterEmitters>;
