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
and a region shift) and its release with the history. A history whose
instance belongs to another device's executor starts over.

The original ticks an object attached to a compound only on a frame the
compound is in view, by that frame's time (A9EFB0 -> A956F0), so an
emitter held out of view is neither advanced nor drawn and its clock
stops. The registered light effects (deferredParticle) keep their own
query clock.

===========================================================================
*/
import type { CharacterActor, CharacterModel, CharacterPrimitive } from "@/engine/contracts/character";
import { regionOffsetXZ } from "@/engine/foundation/world/world-space";
import { graphStartTick } from "@/engine/foundation/animation/particle-graph-clock";
import { HOLDER_FOLLOW, holderFollow } from "@/engine/foundation/animation/particle-holder-link";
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
import type { CharacterCulling } from "./character-culling";
import type { CharacterModels } from "./character-models";
import type { ModelResource, PrepareFrame } from "./character-types";

// A birth transform's floats, and where its translation sits.
const MATRIX_FLOATS = 16;
const TRANSLATION_X = 12;
const TRANSLATION_Z = 14;
const MATRIX_LAST = 15;
// The basis size the program header scale applies to, and a column's stride.
const BASIS = 3;
const COLUMN = 4;
// A graph clock before its first step, and the slack an actor time takes
// before it reaches a whole tick (advanceParticleGraph's 1e-6).
const NO_TICK = -1;
const TICK_SLACK = 1e-6;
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
type Shift = readonly [number, number];

/*
================
EmitterPorts

The owners emitters read: residency, placement, the view test and the
light effects' query samples.
================
*/
export type EmitterPorts = {
	models: CharacterModels;
	transforms: ActorTransforms;
	culling: CharacterCulling;
	deferred: DeferredParticles;
};

/*
================
createCharacterEmitters
================
*/
export function createCharacterEmitters( ports: EmitterPorts ) {
	const { models, transforms, culling, deferred } = ports;
	const random: ParticleRandom = { table: particleRandomTable(), index: 0 };
	// This frame's choice: emitted particles tick on the GPU (simulate); a
	// change restarts every history, whose state belongs to one mode.
	let gpuTicks = false;
	// Each primitive's births in time order (advanceGpuBirths), and the
	// births one frame bears, in index order.
	const birthOrders = new WeakMap<CharacterPrimitive, Int32Array>();
	const dueBirths: number[] = [];
	const births = new Map<number, EmitterHistory>();
	// The clocks of emitters held by a model (an attachment, or a scenery
	// placement): offset is the time spent hidden, last the source time
	// last seen, hidden this frame's view test.
	const viewClocks = new Map<number, { offset: number; last: number; hidden: boolean; }>();
	// graphHolderTransform's result, consumed by advanceGraphEmitter before
	// the next emitter asks for it, and the step it publishes.
	const graphHolder = new Float32Array( MATRIX_FLOATS );
	const graphStep: ParticleGraphStep = {
		last: NO_TICK,
		target: NO_TICK,
		start: 0,
		stop: Infinity,
		keepRoots: false,
		shiftX: 0,
		shiftZ: 0,
		unit: 1,
		transform: graphHolder
	};

	/*
	================
	graphHolderTransform

	The holder frame a program's particle graph simulates in: the holder's
	transform under the program's header scale (an .efp v12+ header float,
	the compiled model's "effect-scale" root node, program.ts). The compiled
	nodes already sit under that root, so their positions scale with it;
	the graph read only its palette, which sized the elements but left their
	positions, sphere and cone radii and velocities at full size (v1.696
	Steam Punk's avatar_m_steampunk.efp, scale 0.175, burst ~6x too wide).
	INFERENCE: the header scale applies to the whole program, as it does to
	its nodes. Every v1.150 program is v11 (scale 1), so native content is
	unchanged.
	================
	*/
	function graphHolderTransform( model: CharacterModel, transform: Float32Array ): Float32Array {
		const scale = model.nodes[0]!.scale;
		if ( scale[0] === 1 && scale[1] === 1 && scale[2] === 1 ) return transform;
		graphHolder.set( transform );
		for ( let c = 0; c < BASIS; c++ ) {
			for ( let n = 0; n < BASIS; n++ ) graphHolder[c * COLUMN + n] = transform[c * COLUMN + n]! * scale[c]!;
		}
		return graphHolder;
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
			startTick: 0,
			frame: NO_TICK,
			rootMatrix: new Float32Array( MATRIX_FLOATS ),
			rootPosition: new Float64Array( BASIS )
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
		return {
			model: actor.model,
			time: actor.time,
			cycle: frame.cycles.get( actor.gid ) ?? 0,
			origin: frame.origin,
			bytes: plan.particleBytes,
			graph,
			follow: graph ? new Float32Array( HOLDER_FOLLOW ) : undefined,
			programs: model.primitives.map( () => [] ),
			born: model.primitives.map( p =>
				p.emission ?
					new Float64Array( (p.emission.capacity ?? p.emission.births.length) * BORN_FLOATS ) :
					undefined
			),
			fresh: model.primitives.map( () => [] ),
			cursors: new Int32Array( model.primitives.length ),
			matrices: model.primitives.map( p =>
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
			(!model.particleGraph || history.graph?.graphs === frame.geometry.particleGraphs?.());
		if ( current ) return history;
		forget( history );
		const fresh = newHistory( frame, actor, model, plan );
		births.set( actor.gid, fresh );
		return fresh;
	}

	/*
	================
	stepGraph

	The graph's step this frame: its ticks up to target at the holder
	transform, and the region shift since the last step.
	================
	*/
	function stepGraph(
		actor: CharacterActor,
		model: CharacterModel,
		clock: GraphClock,
		target: number,
		shift: Shift
	) {
		graphStep.last = clock.frame;
		graphStep.target = Math.max( target, clock.frame );
		graphStep.start = clock.startTick;
		graphStep.stop = actor.emissionEnd ?? Infinity;
		graphStep.keepRoots = !!actor.loop;
		graphStep.shiftX = shift[0];
		graphStep.shiftZ = shift[1];
		// The program header scale (graphHolderTransform) as its length unit.
		graphStep.unit = model.nodes[0]!.scale[0]!;
		clock.graphs.step( clock.id, graphStep );
	}

	/*
	================
	advanceGraphEmitter

	Step a particle-graph emitter's GPU instance to the actor's time: a
	fresh clock starts at graphStartTick, a step runs only when a tick is
	due or the region shifted, and the holder the ticks ran at is kept for
	this frame's holder follow.
	================
	*/
	function advanceGraphEmitter(
		actor: CharacterActor,
		model: CharacterModel,
		history: EmitterHistory,
		transform: Float32Array,
		shift: Shift
	) {
		const clock = history.graph!, image = clock.image;
		const actorTick = Math.floor( actor.time * PARTICLE_TICKS_PER_SECOND + TICK_SLACK );
		if ( clock.frame < 0 ) clock.startTick = graphStartTick( model.particleGraph!, actorTick, !!actor.loop );
		const target = Math.min( actorTick - clock.startTick, image.horizon );
		const shifted = shift[0] !== 0 || shift[1] !== 0;
		if ( transform !== graphHolder ) graphHolder.set( transform );
		if ( target > clock.frame || shifted ) stepGraph( actor, model, clock, target, shift );
		clock.rootPosition[0]! += shift[0];
		clock.rootPosition[2]! += shift[1];
		if ( target > clock.frame ) {
			clock.rootMatrix.set( transform );
			for ( let axis = 0; axis < BASIS; axis++ ) clock.rootPosition[axis] = transform[TRANSLATION_X + axis]!;
			clock.frame = target;
		}
		// B153A0 carries linked elements by the holder every draw: this
		// frame's holder against the graph's last tick (particle-holder-link.ts).
		holderFollow( clock.rootMatrix, clock.rootPosition, transform, history.follow! );
		// Its frame for every stream drawing it (device/particle-graph-frames.ts):
		// the graph clock and the tick fraction the CPU rows once carried.
		const graphTime = particleGraphTime( clock, actor.time );
		clock.graphs.publish(
			clock.id,
			graphTime,
			graphTime * PARTICLE_TICKS_PER_SECOND - clock.frame,
			history.follow!
		);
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
		for ( const b of dueBirths ) bornGpu( primitive, history, p, b, transform );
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
		const shift = regionOffsetXZ( origin, history.origin );
		// The current region: a GPU birth keeps the region it was born in.
		history.origin = origin;
		if ( history.graph && model.particleGraph ) {
			advanceGraphEmitter( actor, model, history, graphHolderTransform( model, transform ), shift );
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
	sphere around its holder chain against the frame's frusta. A frame
	without a view (a preview) holds nothing out of view.
	================
	*/
	function heldOutOfView( frame: PrepareFrame, actor: CharacterActor, frusta: readonly Float64Array[] ): boolean {
		if ( !viewClocks.has( actor.gid ) || !frusta.length || frame.preview ) return false;
		if ( actor.holderVisible === false ) return true;
		if ( actor.attachment === undefined ) return false;
		return culling.chainInView( frame, actor, frusta ) === false;
	}

	/*
	================
	clearHistories
	================
	*/
	function clearHistories() {
		for ( const history of births.values() ) forget( history );
		births.clear();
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
		else if ( clock.hidden ) clock.offset += time - clock.last;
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
			return births.delete( gid );
		},
		histories: () => births.entries(),
		cycleOf: ( gid: number ) => births.get( gid )?.cycle,
		/*
		================
		heldClock

		The time a held emitter has spent out of view, to take off its
		source time; 0 for any other actor. Each frame adds the time since
		the last frame when the last view test hid the emitter, and starts
		over when the source restarts.
		================
		*/
		heldClock( actor: CharacterActor ): number {
			if ( actor.deferredParticle ) return 0;
			if ( actor.attachment === undefined && actor.holderVisible === undefined ) return 0;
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
		clocks of departed actors are dropped.
		================
		*/
		testHeld( frame: PrepareFrame, frusta: readonly Float64Array[] ) {
			for ( const [gid, clock] of viewClocks ) {
				const actor = frame.byGid.get( gid );
				if ( !actor ) viewClocks.delete( gid );
				else clock.hidden = heldOutOfView( frame, actor, frusta );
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
			if ( viewClocks.get( actor.gid )?.hidden ) return false;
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
			if ( frame.view ) frame.geometry.particleGraphs?.()?.view( frame.view );
			for ( const actor of simulated ) advanceEmitter( frame, actor, models.get( actor.model )! );
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			clearHistories();
			viewClocks.clear();
		}
	};
}

export type CharacterEmitters = ReturnType<typeof createCharacterEmitters>;
