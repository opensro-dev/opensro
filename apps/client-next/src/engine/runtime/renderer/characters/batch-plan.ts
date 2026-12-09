/*
===========================================================================

batch-plan.ts - the frame's admission plan under the render budget

Owns the plan of a whole frame before any pose, array or GPU resource is
made: which actors draw and in which batch (batchKey), which poses and
particle histories they need, and what storage the batches keep beyond
it. The render budget (CHARACTER_RENDER_BYTES) charges planned rows, their
shared meshes once, their chains' poses, particle storage, the batches'
held capacity and the idle batches; renderBytes is what the plan spent.

Visibility changes a batch's active rows, not its storage: a batch keeps
its capacity band while its rows fit, and a batch left without rows stays
for BATCH_IDLE_SECONDS of the frame clock and at most BATCH_IDLE_PREPARES
prepares (a clock that stands still, as a paused preview's, still lets it
go).

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import { isEffectProgramModel } from "@/engine/foundation/assets/effect-programs";
import { CHARACTER_RENDER_BYTES } from "@/engine/foundation/animation/character-budget";
import type { CharacterBatches } from "./character-batches";
import type { CharacterEmitters, EmitterHistory } from "./character-emitters";
import type { CharacterModels } from "./character-models";
import type { CharacterPoses } from "./character-poses";
import type { CharacterBatch, MaterialClocks, ModelResource, PrepareFrame } from "./character-types";
import type { FrameActors } from "./frame-actors";
import type { RenderHooks } from "./render-hooks";

// A batch keeps its storage for rows down to 1 / BATCH_HELD_BANDS of its
// capacity, and without rows for BATCH_IDLE_SECONDS of the frame clock and
// at most BATCH_IDLE_PREPARES prepares; heldCapacity, idleBatch.
const BATCH_HELD_BANDS = 2;
export const BATCH_IDLE_SECONDS = 2, BATCH_IDLE_PREPARES = 1024;
// Glow and animated materials take the row path only at or below this
// crowd fraction.
const GLOW_CROWD_FRACTION = .5;
// A graph emitter whose actor left the frame, or that the render budget
// refused, keeps its history this long (frame clock seconds), so it
// resumes where it paused instead of restarting. Party hunt 12-08 (#6056):
// dungeon scenery emitters left the frame and came back 0.3 s later at the
// median (2.4 s at p90), and equipment glows were refused and admitted
// again in a crowded fight, each return a full graph warm-up.
const DEPARTED_GRACE_SECONDS = 3;
// A graph clock further along than this many ticks would come back as a
// warm-up a frame's step cannot finish (particle-graph-steps.ts
// MAX_STEP_TICKS): drawn nothing for a few frames, the blink of #6056.
const REWARM_TICKS = 64;

type Plan = ModelResource["plan"];
type Cost = { key: string | undefined; bytes: number; };
// One positions array's charge state: the frame generation that last
// charged it and the array tuples charged under that generation.
type MeshCharge = { gen: number; list: (readonly unknown[])[]; };

/*
================
FramePlan

One frame's admission state: the actors admitted and the batch each
joins, the poses and particle chains they need, and the meshes charged.
================
*/
/*
================
PlanStamp / FrameGids

A plan generation and one frame's membership in it (the actors a
frame needs, refuses, emits from): a retained map from gid to the
generation that marked it, so membership is a stamp comparison and
a frame costs no deletion and no refill. GPUScene's per-index
state arrays are never cleared either, only rewritten in place.
The view is what leaves the plan (countPlan, the pose owner): the
current generation's has and size.
================
*/
type PlanStamp = { gen: number; };
// What leaves the plan (countPlan, the pose owner): the current
// generation's membership test and count. The full record below is
// the same object; only this shape is named outside createFrameGids.
export type FrameGidsView = { has( gid: number ): boolean; readonly size: number; };
type FrameGids = {
	has( gid: number ): boolean;
	size: number;
	begin(): void;
	add( gid: number ): void;
	marked(): readonly number[];
};
function createFrameGids( stamp: PlanStamp ): FrameGids {
	const map = new Map<number, number>(), list: number[] = [];
	const gids: FrameGids = {
		has: ( gid: number ) => map.get( gid ) === stamp.gen,
		size: 0,
		begin() {
			gids.size = 0;
			list.length = 0;
		},
		add( gid: number ) {
			if ( map.get( gid ) === stamp.gen ) return;
			map.set( gid, stamp.gen );
			gids.size++;
			list.push( gid );
		},
		marked: () => list
	};
	return gids;
}

interface FramePlan {
	readonly needed: FrameGids;
	readonly particleNeeded: FrameGids;
	readonly emitters: FrameGids;
	readonly refused: FrameGids;
	// Rows planned per batch key this generation (rowCost, admit):
	// a retained entry per key, restamped as generations pass.
	readonly rows: Map<string, { gen: number; count: number; }>;
	// The admitted emitters in admission order: the simulation advances
	// them after the plan, in this order (it is the random table's).
	readonly simulated: CharacterActor[];
}

/*
================
sameArrays

Whether two array tuples hold the same arrays (the foundation's
sameMesh test, without its per-call closure: this runs per mesh).
================
*/
function sameArrays( a: readonly unknown[], b: readonly unknown[] ): boolean {
	if ( a.length !== b.length ) return false;
	for ( let i = 0; i < a.length; i++ ) {
		if ( a[i] !== b[i] ) return false;
	}
	return true;
}

/*
================
knownMesh

Whether list holds a mesh with the same arrays.
================
*/
function knownMesh( list: readonly (readonly unknown[])[] | undefined, arrays: readonly unknown[] ): boolean {
	for ( let i = 0; list && i < list.length; i++ ) {
		if ( sameArrays( list[i]!, arrays ) ) return true;
	}
	return false;
}

/*
================
samePreview

Whether batch was admitted for the frame's preview flag.
================
*/
function samePreview( frame: PrepareFrame, batch: CharacterBatch ): boolean {
	return batch.preview === frame.preview;
}

/*
================
idleEligible

Whether a batch without rows may stay: the same preview, and at most
BATCH_IDLE_SECONDS of the frame clock since it lost its rows (a clock that
went back starts over).
================
*/
function idleEligible( frame: PrepareFrame, batch: CharacterBatch ) {
	if ( !samePreview( frame, batch ) ) return false;
	if ( !Number.isFinite( batch.idleSince ) || frame.seconds < batch.idleSince ) return true;
	return frame.seconds - batch.idleSince <= BATCH_IDLE_SECONDS && batch.idlePrepares < BATCH_IDLE_PREPARES;
}

/*
================
newPlan

The one frame plan, retained and emptied per plan: its collections are
read only inside the prepare that planned them (characters.prepare runs
retireUnplanned, countPlan and the group draws before anything plans
again), so a fresh set of them per frame was garbage, not state.
================
*/
/*
================
clearPlan

A new generation: the stamped memberships age out where they stand
(createFrameGids), and only the frame's own lists rewind.
================
*/
function clearPlan( plan: FramePlan ) {
	plan.needed.begin();
	plan.particleNeeded.begin();
	plan.emitters.begin();
	plan.refused.begin();
	plan.simulated.length = 0;
}

/*
================
PlanPorts

The owners the plan reads and retires through.
================
*/
export type PlanPorts = {
	models: CharacterModels;
	batches: CharacterBatches;
	poses: CharacterPoses;
	emitters: CharacterEmitters;
	frameActors: FrameActors;
	materialClocks: MaterialClocks;
	hooks: RenderHooks;
};

/*
================
createBatchPlan
================
*/
export function createBatchPlan( ports: PlanPorts ) {
	const { models, batches, poses, emitters, frameActors, materialClocks, hooks } = ports;
	// The generation every stamp in this plan is read against
	// (createFrameGids, the batch key stamps, the shown marks):
	// plan() advances it, and a stamp from an older plan is no stamp.
	const planStamp: PlanStamp = { gen: 0 };
	const framePlan: FramePlan = {
		needed: createFrameGids( planStamp ),
		particleNeeded: createFrameGids( planStamp ),
		emitters: createFrameGids( planStamp ),
		refused: createFrameGids( planStamp ),
		rows: new Map(),
		simulated: []
	};
	// The frame's shown bodies, its visible actors and the plan's
	// result record: retained and refilled per plan, as the frame plan
	// is (newPlan). They are read only inside the prepare that planned
	// them, before anything plans again. A preview plan's visible list
	// is its own (plan): the culling census holds the main frame's.
	const shownStamp = new WeakMap<CharacterActor, number>();
	const visibleScratch: CharacterActor[] = [];
	const planResult: {
		grouped: Map<string, CharacterActor[]>;
		needed: FrameGidsView;
		visible: CharacterActor[];
		particleNeeded: FrameGidsView;
		simulated: CharacterActor[];
	} = {
		grouped: new Map(),
		needed: framePlan.needed,
		visible: visibleScratch,
		particleNeeded: framePlan.particleNeeded,
		simulated: framePlan.simulated
	};
	// Snapshots retain identity while their fields change. Recheck the
	// complete variant each frame, but retain the long assembly prefix and
	// its string hash. Weak ownership retires keys with snapshots,
	// including temporary effect rows.
	// An actor's batch key under the inputs it was built from (batchKey):
	// the plan covers every plan-side term (a plan's flags are build-time
	// constants, character-render-plan.ts; the model is stamped apart,
	// as two names could share a plan), the rest are the actor-side reads
	// variantOf and modifierTerm make. While they stand, the key stands
	// and no variant string is built to learn it.
	const batchKeys = new WeakMap<CharacterActor, {
		plan: Plan;
		model: string;
		gid: number;
		deferred: boolean;
		tint: boolean;
		light: boolean;
		opacity: number;
		// The crowd threshold crossed or not (variantOf's glowOn,
		// modifierTerm's crowded): the key reads the fraction only
		// through it, so the stamp does too.
		crowd: boolean;
		revision: number;
		clocked: boolean;
		key: string;
		// The plan generation that last admitted the actor under key
		// (admit): groupRows groups by it, so a priced but refused
		// actor keeps no group.
		admitted: number;
	}>();
	// deferredActors: visible actors the render budget kept from drawing;
	// deferredBodies: those of them without emission.
	let renderBytes = 0, deferredActors = 0, deferredBodies = 0, visibleActors = 0;
	// The parked pose evaluators' charge inside this frame's renderBytes
	// (plan seeds it, admit may drop it: chargeFits).
	let parkedCharge = 0;
	// The frame plan's retained storage, charged to renderBytes: the larger
	// capacity a batch with rows keeps (key -> capacity), and the batches
	// without rows kept for their key's next rows.
	const holds = new Map<string, { gen: number; capacity: number; }>(), idles = new Map<string, number>();
	// The deferred pass's holder marks (admitDeferred): gids stamped
	// with the plan generation, read only inside planDeferred through
	// holderView, so the marks age out with the generation.
	const holderMarks = new Map<number, number>();
	const holderView = { has: ( gid: number ) => holderMarks.get( gid ) === planStamp.gen };
	// The row cost being priced: rowCost fills it and admit reads it
	// before the next price is taken, so one record serves every
	// admission of the frame instead of a fresh one per actor.
	const costScratch: Cost = { key: undefined, bytes: 0 };
	// Meshes charged in the current frame, by positions array, with the
	// generation that charged them: a fight's mesh set is near-steady,
	// so the map and its lists are retained across frames and a stale
	// generation simply reads as uncharged (meshCharge).
	const chargedMeshes = new Map<Float32Array, MeshCharge>();
	let chargeGen = 0;
	// The charge entries of one plan's meshes, resolved once per epoch:
	// a plan lists the same meshes every frame, so the per-mesh map walk
	// becomes an array walk. chargedMeshes stays the truth entries are
	// shared through; a prune bumps the epoch and every resolution is
	// taken again through the map (planCharge).
	let chargeEpoch = 0;
	const planCharge = new WeakMap<Plan["meshes"], { epoch: number; entries: MeshCharge[]; }>();
	// Past this many charged geometries the stale generations are
	// pruned (plan): a scene change must not keep every geometry it
	// once drew reachable through its positions array.
	const CHARGED_PRUNE_SIZE = 1024;

	/*
	================
	meshCharge

	The bytes of the shared meshes in meshes that this frame has not
	charged yet; with mark, they become charged. The device keeps one
	GPU copy of each, whatever batches draw it. A plan lists each of
	its meshes once (character-render-plan.ts), so only another batch
	can have charged one.
	================
	*/
	function meshCharge( meshes: Plan["meshes"], mark: boolean ): number {
		let cached = planCharge.get( meshes );
		if ( !cached || cached.epoch !== chargeEpoch ) {
			const entries: MeshCharge[] = new Array( meshes.length );
			for ( let i = 0; i < meshes.length; i++ ) {
				const positions = meshes[i]!.positions;
				let entry = chargedMeshes.get( positions );
				if ( !entry ) {
					entry = { gen: chargeGen, list: [] };
					chargedMeshes.set( positions, entry );
				}
				entries[i] = entry;
			}
			cached = { epoch: chargeEpoch, entries };
			planCharge.set( meshes, cached );
		}
		let bytes = 0;
		const entries = cached.entries;
		for ( let i = 0; i < meshes.length; i++ ) {
			const mesh = meshes[i]!, entry = entries[i]!;
			if ( entry.gen !== chargeGen ) {
				entry.gen = chargeGen;
				entry.list.length = 0;
			}
			if ( knownMesh( entry.list, mesh.arrays ) ) continue;
			bytes += mesh.bytes;
			if ( mark ) entry.list.push( mesh.arrays );
		}
		return bytes;
	}
	// Emitter histories whose actor left the frame: gid -> the frame clock
	// it was first missing at (DEPARTED_GRACE_SECONDS).
	const departures = new Map<number, number>();
	// Emitter histories the render budget refused: gid -> the frame clock
	// of the first refusal in a row. Not charged: a refusal never keeps an
	// actor out (admitEmitter).
	const refusals = new Map<number, number>();

	/*
	================
	modifierTerm

	The batch key's modifier term. An actor with material clocks keeps a
	batch of its own (its gid) unless its only clocks are equipment glows
	on actor rows, which the row states carry, and its batch draws in frame
	order (tier 0: not fading, not an effect, no blended primitive).
	Merging tier 1 or 2 actors would reorder blended pixels where they
	overlap.
	================
	*/
	function modifierTerm( frame: PrepareFrame, actor: CharacterActor, plan: Plan ): string {
		if ( !models.materialsClocked() || !materialClocks.get( actor ) ) return "";
		const own = plan.drawClocked || plan.blended || frame.opacity( actor ) < 1 ||
			isEffectProgramModel( actor.model );
		if ( !own ) return "\0modifier";
		if ( !plan.animationMaterial ) return "\0modifier:" + actor.gid;
		const crowded = (actor.animationLod?.fraction ?? 0) > GLOW_CROWD_FRACTION;
		return "\0modifier:" + actor.gid + ":" + (actor.modelAnimation?.revision ?? 0) + ":" + crowded;
	}

	/*
	================
	variantOf

	Every state that needs its own draws: cloth, deferral, fade, tint,
	light, glow and modifiers. The glow's enabled bit stays in the key, so
	a batch's rows share it, its gain and its binding-8 image.
	================
	*/
	function variantOf( frame: PrepareFrame, actor: CharacterActor, plan: Plan ): string {
		const opacity = frame.opacity( actor ), fading = opacity < 1;
		const glowOn = (actor.animationLod?.fraction ?? 0) <= GLOW_CROWD_FRACTION && opacity === 1;
		return (plan.cloth ? "\0cloth:" + actor.gid : "") +
			(actor.deferredParticle ? "\0deferred" : "") +
			(fading ? "\0fade" : "") +
			(actor.materialTint ? "\0tint" : "") +
			(actor.pointLight ? "\0light" : "") +
			(plan.equipmentGlow ? "\0glow:" + glowOn : "") +
			modifierTerm( frame, actor, plan );
	}

	/*
	================
	batchKey

	The batch an actor joins: its model, plus a variant for every state
	that needs its own draws (variantOf).
	================
	*/
	function batchKey( frame: PrepareFrame, actor: CharacterActor, plan: Plan ): string {
		const opacity = frame.opacity( actor ),
			clocked = models.materialsClocked() && !!materialClocks.get( actor ),
			crowd = (actor.animationLod?.fraction ?? 0) <= GLOW_CROWD_FRACTION,
			cachedKey = batchKeys.get( actor );
		if (
			cachedKey && cachedKey.plan === plan && cachedKey.model === actor.model &&
			cachedKey.gid === actor.gid &&
			cachedKey.deferred === !!actor.deferredParticle &&
			cachedKey.tint === !!actor.materialTint &&
			cachedKey.light === !!actor.pointLight &&
			cachedKey.opacity === opacity &&
			cachedKey.crowd === crowd &&
			cachedKey.revision === (actor.modelAnimation?.revision ?? 0) &&
			cachedKey.clocked === clocked
		) return cachedKey.key;
		// The plain batch (the crowd's common case) joins the model as it
		// is: no cloth, deferral, fade, tint, light, glow or modifier.
		let key = actor.model;
		if (
			plan.cloth || plan.equipmentGlow || actor.deferredParticle || actor.materialTint ||
			actor.pointLight || opacity !== 1 || clocked
		) {
			const variant = variantOf( frame, actor, plan );
			if ( variant ) key = actor.model + variant;
		}
		// The stamp is the actor's while it lives (WeakMap): a miss
		// rewrites it in place instead of minting its replacement.
		if ( cachedKey ) {
			cachedKey.plan = plan;
			cachedKey.model = actor.model;
			cachedKey.gid = actor.gid;
			cachedKey.deferred = !!actor.deferredParticle;
			cachedKey.tint = !!actor.materialTint;
			cachedKey.light = !!actor.pointLight;
			cachedKey.opacity = opacity;
			cachedKey.crowd = crowd;
			cachedKey.revision = actor.modelAnimation?.revision ?? 0;
			cachedKey.clocked = clocked;
			cachedKey.key = key;
		} else {
			batchKeys.set( actor, {
				plan,
				model: actor.model,
				gid: actor.gid,
				deferred: !!actor.deferredParticle,
				tint: !!actor.materialTint,
				light: !!actor.pointLight,
				opacity,
				crowd,
				revision: actor.modelAnimation?.revision ?? 0,
				clocked,
				key,
				admitted: 0
			} );
		}
		return key;
	}

	/*
	================
	retainedBytes

	What the frame holds before it plans a row: the histories of emitters
	this pass does not consider (a light effect behind a query until
	joinDeferred completes it, an emitter whose chain is not resident, an
	actor that left the frame less than DEPARTED_GRACE_SECONDS ago). Prunes
	the histories of actors gone longer, or whose model changed, first.
	================
	*/
	function retainedBytes( frame: PrepareFrame ): number {
		let bytes = 0;
		// Backward: a drop takes its record out of the list being
		// scanned (character-emitters.ts drop).
		const list = emitters.historyList();
		for ( let i = list.length - 1; i >= 0; i-- ) {
			const { gid, history } = list[i]!;
			const actor = frame.byGid.get( gid );
			if ( !actor ) {
				refusals.delete( gid );
				if ( rewarms( history ) && heldRecently( departures, frame, gid ) && models.has( history.model ) ) {
					bytes += history.bytes;
				} else dropHistory( gid );
				continue;
			}
			if ( departures.size ) departures.delete( gid );
			if ( actor.model !== history.model || !models.has( history.model ) ) dropHistory( gid );
			else if ( !emitters.candidate( frame, actor ) ) bytes += history.bytes;
		}
		// A history dropped elsewhere (characters.ts dispose, a tick mode
		// change) ends its departure count too.
		for ( const gid of departures.keys() ) {
			if ( !emitters.history( gid ) ) departures.delete( gid );
		}
		for ( const gid of refusals.keys() ) {
			if ( !emitters.history( gid ) ) refusals.delete( gid );
		}
		return bytes;
	}

	/*
	================
	rewarms

	Whether a restart of history's emitter would replay a graph warm-up
	longer than REWARM_TICKS: its clock has run that far, and a restart
	replays up to its warm window (graphStartTick). Only those are worth
	keeping while their actor is away; a short hit effect that left the
	frame has ended, and its gid does not come back.
	================
	*/
	function rewarms( history: EmitterHistory ): boolean {
		return !!history.graph && history.graph.frame > REWARM_TICKS;
	}

	/*
	================
	heldRecently

	Whether gid's emitter, kept out of this frame (departures: its actor
	left; refusals: the budget refused it), has been out less than
	DEPARTED_GRACE_SECONDS; its first frame out starts the count. A frame
	that has it back ends the count (retainedBytes, admitEmitter).
	================
	*/
	function heldRecently( held: Map<number, number>, frame: PrepareFrame, gid: number ): boolean {
		const since = held.get( gid );
		if ( since === undefined ) {
			held.set( gid, frame.seconds );
			return true;
		}
		return frame.seconds - since < DEPARTED_GRACE_SECONDS;
	}

	/*
	================
	dropHistory

	gid's emitter history goes, and its counts out of the frame with it.
	================
	*/
	function dropHistory( gid: number ) {
		departures.delete( gid );
		refusals.delete( gid );
		emitters.drop( gid );
	}

	/*
	================
	rowCount / noteRow

	The rows a batch key has this generation, and one more: the
	count lives in the key's retained entry (FramePlan.rows),
	restamped as generations pass.
	================
	*/
	function rowCount( plan: FramePlan, key: string ): number {
		const entry = plan.rows.get( key );
		return entry && entry.gen === planStamp.gen ? entry.count : 0;
	}
	function noteRow( plan: FramePlan, key: string ) {
		let entry = plan.rows.get( key );
		if ( !entry ) plan.rows.set( key, entry = { gen: planStamp.gen, count: 0 } );
		if ( entry.gen !== planStamp.gen ) {
			entry.gen = planStamp.gen;
			entry.count = 0;
		}
		entry.count++;
	}

	/*
	================
	rowCost

	What admitting the actor adds, written into out: its batch's growth
	by one row when it draws (key names that batch), plus the poses of
	its chain no admitted actor needs yet. A batch's first row brings
	its shared meshes, once per frame plan.
	================
	*/
	function rowCost(
		frame: PrepareFrame,
		plan: FramePlan,
		actor: CharacterActor,
		draws: boolean,
		out: Cost
	) {
		const model = models.get( actor.model )!.plan, key = draws ? batchKey( frame, actor, model ) : undefined;
		const count = key === undefined ? 0 : rowCount( plan, key );
		let bytes = key === undefined ? 0 : model.batchBytes( count + 1 ) - model.batchBytes( count );
		if ( key !== undefined && !count ) bytes += meshCharge( model.meshes, false );
		for (
			let valueIndex = 0, valueList = frame.chains.get( actor.gid )!;
			valueIndex < valueList.length;
			valueIndex++
		) {
			const value = valueList[valueIndex]!;
			if ( !plan.needed.has( value.gid ) ) bytes += models.get( value.model )!.plan.poseBytes;
		}
		out.key = key;
		out.bytes = bytes;
	}

	/*
	================
	chargeFits

	Whether bytes fit the frame's render budget. Parked pose evaluators
	are a cache charged ahead of admission (plan), and so are the
	histories of emitters whose actor left the frame (retainedBytes); when
	they are the charge keeping an actor out, they drop and the question is
	asked again, so retention never changes who a fresh renderer would
	admit.
	================
	*/
	function chargeFits( bytes: number ): boolean {
		if ( renderBytes + bytes <= CHARACTER_RENDER_BYTES ) return true;
		if ( parkedCharge !== 0 ) {
			poses.dropParked();
			renderBytes -= parkedCharge;
			parkedCharge = 0;
			if ( renderBytes + bytes <= CHARACTER_RENDER_BYTES ) return true;
		}
		return releaseDeparted( bytes );
	}

	/*
	================
	releaseDeparted

	Drops departed emitter histories, the longest gone first (departures
	keeps their order), until bytes fit the frame's render budget: the
	one a frame needs is never kept out by one that may not come back.
	================
	*/
	function releaseDeparted( bytes: number ): boolean {
		for ( const gid of departures.keys() ) {
			if ( renderBytes + bytes <= CHARACTER_RENDER_BYTES ) return true;
			const held = emitters.history( gid )?.bytes ?? 0;
			dropHistory( gid );
			renderBytes -= held;
		}
		return renderBytes + bytes <= CHARACTER_RENDER_BYTES;
	}

	/*
	================
	admit

	Charges cost for actor when it fits. A refused actor leaves capacity
	for cheaper actors that follow it. Admission charges planned storage
	only: what batches keep beyond it (retainBatches) takes what is left
	after every actor.
	================
	*/
	function admit( frame: PrepareFrame, plan: FramePlan, actor: CharacterActor, cost: Cost ): boolean {
		if ( !Number.isSafeInteger( cost.bytes ) || cost.bytes < 0 ) return false;
		if ( !chargeFits( cost.bytes ) ) return false;
		renderBytes += cost.bytes;
		const key = cost.key;
		if ( key !== undefined && !plan.rows.has( key ) ) {
			meshCharge( models.get( actor.model )!.plan.meshes, true );
		}
		if ( key !== undefined ) {
			const record = batchKeys.get( actor );
			if ( record ) record.admitted = planStamp.gen;
			noteRow( plan, key );
		}
		for (
			let valueIndex2 = 0, valueList2 = frame.chains.get( actor.gid )!;
			valueIndex2 < valueList2.length;
			valueIndex2++
		) {
			const value = valueList2[valueIndex2]!;
			plan.needed.add( value.gid );
		}
		return true;
	}

	/*
	================
	admitEmitter

	An emitter is admitted whole (particle storage, poses and row) or not at
	all, and never one whose holder the budget refused. A refused emitter's
	history is released, so retained particles cannot keep holding what a
	nearer body needs; it restarts when admitted again. One whose restart
	would replay a warm-up (rewarms) is kept, uncharged, for
	DEPARTED_GRACE_SECONDS of refusals in a row: admission is what a fresh
	renderer would decide, and a glow at the budget's edge resumes instead
	of blinking.
	================
	*/
	function admitEmitter( frame: PrepareFrame, plan: FramePlan, actor: CharacterActor ) {
		const resource = models.get( actor.model )!, chain = frame.chains.get( actor.gid )!;
		const draws = frame.opacity( actor ) > 0 && actor.drawGeometry !== false;
		rowCost( frame, plan, actor, draws, costScratch );
		costScratch.bytes += resource.plan.particleBytes;
		let refused = false;
		for ( let valueIndex3 = 0, valueList3 = chain; valueIndex3 < valueList3.length; valueIndex3++ ) {
			const value = valueList3[valueIndex3]!;
			if ( !plan.refused.has( value.gid ) ) continue;
			refused = true;
			break;
		}
		if ( refused || !admit( frame, plan, actor, costScratch ) ) {
			if ( draws ) deferredActors++;
			plan.refused.add( actor.gid );
			const history = emitters.history( actor.gid );
			if ( !history || !rewarms( history ) || !heldRecently( refusals, frame, actor.gid ) ) {
				dropHistory( actor.gid );
			}
			return;
		}
		refusals.delete( actor.gid );
		plan.emitters.add( actor.gid );
		for ( let valueIndex4 = 0, valueList4 = chain; valueIndex4 < valueList4.length; valueIndex4++ ) {
			const value = valueList4[valueIndex4]!;
			plan.particleNeeded.add( value.gid );
		}
		plan.simulated.push( actor );
	}

	/*
	================
	admitDeferred

	The light effects behind a query come last: they need the view test of
	their holders. A light effect attaches only to an actor this frame
	shows; its history was retained until now (retainedBytes).
	================
	*/
	function admitDeferred( frame: PrepareFrame, plan: FramePlan, bodies: readonly CharacterActor[] ) {
		for ( let actorIndex = 0, actorList = bodies; actorIndex < actorList.length; actorIndex++ ) {
			const actor = actorList[actorIndex]!;
			holderMarks.set( actor.gid, planStamp.gen );
		}
		for ( let i = 0, list = plan.emitters.marked(); i < list.length; i++ ) {
			const gid = list[i]!;
			if ( frame.opacity( frame.byGid.get( gid )! ) > 0 ) holderMarks.set( gid, planStamp.gen );
		}
		frameActors.planDeferred( frame, holderView );
		for (
			let actorIndex2 = 0, actorList2 = frameActors.joinDeferred( frame );
			actorIndex2 < actorList2.length;
			actorIndex2++
		) {
			const actor = actorList2[actorIndex2]!;
			if ( !emitters.candidate( frame, actor ) ) continue;
			renderBytes -= emitters.history( actor.gid )?.bytes ?? 0;
			admitEmitter( frame, plan, actor );
		}
	}

	/*
	================
	groupRows

	The visible actors by batch key, in frame order. The map and its
	lists are minted per frame on purpose: the draws keep the rows view
	across frames (character-types, the planned batch's rows), so a
	list recycled into the next frame would rewrite what a retained
	batch still reads.
	================
	*/
	function groupRows( visible: readonly CharacterActor[] ): Map<string, CharacterActor[]> {
		const grouped = new Map<string, CharacterActor[]>();
		for ( let actorIndex3 = 0, actorList3 = visible; actorIndex3 < actorList3.length; actorIndex3++ ) {
			const actor = actorList3[actorIndex3]!;
			const record = batchKeys.get( actor );
			if ( !record || record.admitted !== planStamp.gen ) continue;
			const key = record.key;
			const group = grouped.get( key );
			if ( group ) group.push( actor );
			else grouped.set( key, [ actor ] );
		}
		return grouped;
	}

	/*
	================
	heldCapacity

	The larger capacity key's batch may keep for count rows (0: none): one
	band above the planned capacity, never an exact-capacity batch, and
	never a one-row glow batch, whose glow is the material uniform (a
	larger batch would draw it through the row states).
	================
	*/
	function heldCapacity( frame: PrepareFrame, key: string, plan: Plan, count: number ): number {
		const batch = batches.get( key );
		if ( !batch || plan.exactCapacity || !samePreview( frame, batch ) ) return 0;
		const capacity = plan.capacity( count );
		if ( batch.capacity <= capacity || batch.capacity > capacity * BATCH_HELD_BANDS ) return 0;
		return capacity === 1 && plan.rowGlow ? 0 : batch.capacity;
	}

	/*
	================
	holdCapacities

	Keeps each planned batch's larger capacity while it fits the budget.
	================
	*/
	function holdCapacities( frame: PrepareFrame, grouped: ReadonlyMap<string, CharacterActor[]> ) {
		for ( const [key, rows] of grouped ) {
			const plan = models.get( rows[0]!.model )!.plan, hold = heldCapacity( frame, key, plan, rows.length );
			if ( !hold ) continue;
			const bytes = plan.batchBytes( hold ) - plan.batchBytes( rows.length );
			if ( renderBytes + bytes > CHARACTER_RENDER_BYTES ) continue;
			renderBytes += bytes;
			let entry = holds.get( key );
			if ( !entry ) holds.set( key, entry = { gen: planStamp.gen, capacity: 0 } );
			entry.gen = planStamp.gen;
			entry.capacity = hold;
		}
	}

	/*
	================
	retainBatches

	Spend what the admitted actors left of the render budget on storage the
	batches already hold: first a batch's larger capacity (heldCapacity),
	then the batches without rows (idleBatch), each while it fits. Runs
	after admission, so keeping storage never refuses an actor.
	================
	*/
	function retainBatches( frame: PrepareFrame, grouped: ReadonlyMap<string, CharacterActor[]> ) {
		holdCapacities( frame, grouped );
		for ( let i = 0, list = batches.list(); i < list.length; i++ ) {
			const batch = list[i]!, key = batch.id;
			if ( grouped.has( key ) || !idleEligible( frame, batch ) ) continue;
			const plan = models.get( batch.model )?.plan;
			if ( !plan ) continue;
			const bytes = batch.bytes + meshCharge( plan.meshes, false );
			if ( renderBytes + bytes > CHARACTER_RENDER_BYTES ) continue;
			meshCharge( plan.meshes, true );
			renderBytes += bytes;
			idles.set( key, planStamp.gen );
		}
	}

	/*
	================
	idleBatch

	Whether a batch the plan left without rows stays for its key's next
	rows (the next cast of the same effect) instead of releasing its draws:
	the plan charged it (idles). An idle batch names no actor, so picking
	and shadows skip it, and it draws nothing (prepare submits planned
	groups only).
	================
	*/
	function idleBatch( frame: PrepareFrame, id: string, batch: CharacterBatch ): boolean {
		if ( idles.get( id ) !== planStamp.gen ) return false;
		if ( !Number.isFinite( batch.idleSince ) || frame.seconds < batch.idleSince ) {
			batch.idleSince = frame.seconds;
			batch.idlePrepares = 0;
			batch.preview = frame.preview;
			batch.gids.length = 0;
			batch.poseKey = undefined;
		}
		batch.idlePrepares++;
		return true;
	}

	/*
	================
	keptBatch

	Whether batch can carry rows as it is. A batch keeps its storage and
	draws while its rows still fit: the same capacity, or one power-of-two
	band larger (a crowd's effects start and end every second; shrinking
	re-uploaded every draw of the batch). Exact-capacity batches (ribbons)
	and a frame under budget pressure keep the planned capacity only.
	================
	*/
	function keptBatch( frame: PrepareFrame, id: string, batch: CharacterBatch, rows: readonly CharacterActor[] ) {
		if ( !samePreview( frame, batch ) ) return false;
		const capacity = models.get( rows[0]!.model )!.plan.capacity( rows.length );
		const hold = holds.get( id );
		return batch.capacity === capacity ||
			(hold !== undefined && hold.gen === planStamp.gen && hold.capacity === batch.capacity);
	}

	return {
		keptBatch,
		renderBytes: () => renderBytes,
		deferredActors: () => deferredActors,
		deferredBodies: () => deferredBodies,
		visibleActors: () => visibleActors,
		/*
		================
		plan

		Plan the complete frame before creating poses, arrays, or GPU
		resources, within the render budget: first every visible body in
		admission order (the local player, its mount, then nearest first),
		then the emitters, then the light effects behind a query. The
		original keeps every body it is sent and ticks an attached effect
		through its holder (A9EFB0 -> A956F0), so when this port's budget
		runs out a glow gives way before a body does. Rows join their
		batches in frame order, so the admission order does not change the
		draw order.
		================
		*/
		plan( frame: PrepareFrame, bodies: readonly CharacterActor[] ) {
			const plan = framePlan;
			planStamp.gen++;
			clearPlan( plan );
			chargeGen++;
			if ( chargedMeshes.size > CHARGED_PRUNE_SIZE ) {
				// Resolutions taken before this prune may point at entries
				// it drops; the new epoch makes planCharge take them again.
				chargeEpoch++;
				for ( const [positions, entry] of chargedMeshes ) {
					if ( entry.gen !== chargeGen - 1 ) chargedMeshes.delete( positions );
				}
			}
			// Parked evaluators (character-poses parkPose) are charged
			// before any row: they are storage this frame holds. chargeFits
			// drops the charge rather than refuse an actor over it.
			parkedCharge = poses.parkedBytes();
			renderBytes = materialClocks.bytes() + retainedBytes( frame ) + parkedCharge;
			deferredActors = deferredBodies = 0;
			for ( let actorIndex4 = 0, actorList4 = bodies; actorIndex4 < actorList4.length; actorIndex4++ ) {
				const actor = actorList4[actorIndex4]!;
				if ( actor.drawGeometry === false ) continue;
				rowCost( frame, plan, actor, true, costScratch );
				if ( admit( frame, plan, actor, costScratch ) ) continue;
				deferredActors++;
				deferredBodies++;
				plan.refused.add( actor.gid );
			}
			for (
				let actorIndex5 = 0, actorList5 = frame.frameActors;
				actorIndex5 < actorList5.length;
				actorIndex5++
			) {
				const actor = actorList5[actorIndex5]!;
				if ( emitters.candidate( frame, actor ) ) admitEmitter( frame, plan, actor );
			}
			if ( frameActors.hasDeferred() && !frame.preview ) admitDeferred( frame, plan, bodies );
			for ( let bodyIndex = 0, bodyList = bodies; bodyIndex < bodyList.length; bodyIndex++ ) {
				shownStamp.set( bodyList[bodyIndex]!, planStamp.gen );
			}
			// A preview plan keeps its own list: the culling census
			// holds the last main frame's visible actors through
			// recordVisible, which no preview may overwrite.
			const visible = frame.preview ? [] : visibleScratch;
			visible.length = 0;
			for (
				let actorIndex6 = 0, actorList6 = frame.frameActors;
				actorIndex6 < actorList6.length;
				actorIndex6++
			) {
				const actor = actorList6[actorIndex6]!;
				if (
					shownStamp.get( actor ) === planStamp.gen ||
					plan.emitters.has( actor.gid ) && frame.opacity( actor ) > 0
				) {
					visible.push( actor );
				}
			}
			visibleActors = visible.length;
			const grouped = groupRows( visible );
			retainBatches( frame, grouped );
			planResult.grouped = grouped;
			planResult.visible = visible;
			return planResult;
		},
		/*
		================
		retireUnplanned

		Retire all obsolete storage before allocating the replacement frame:
		batches the plan resized or dropped, and poses no planned row needs.
		================
		*/
		retireUnplanned(
			frame: PrepareFrame,
			grouped: ReadonlyMap<string, CharacterActor[]>,
			needed: FrameGidsView
		) {
			const probe = hooks.probe();
			// Backward: dropBatch takes its batch out of the list it
			// is scanned from (character-batches.ts forgetBatch).
			const list = batches.list();
			for ( let i = list.length - 1; i >= 0; i-- ) {
				const batch = list[i]!, id = batch.id;
				const rows = grouped.get( id );
				if ( rows ? keptBatch( frame, id, batch, rows ) : idleBatch( frame, id, batch ) ) continue;
				batches.dropBatch( frame.geometry, id, batch );
				probe?.characterCount( "batch-releases" );
			}
			poses.retireUnneeded( needed );
		},
		/*
		================
		countPlan

		The plan's frame-probe counts. Visibility includes admitted emitters,
		whose particles can outlive an off-screen source: distinct from the
		requested pose storage.
		================
		*/
		countPlan(
			frame: PrepareFrame,
			visible: readonly CharacterActor[],
			needed: FrameGidsView,
			particleNeeded: FrameGidsView
		) {
			const probe = hooks.probe();
			probe?.characterMark( "character-plan" );
			if ( !probe ) return;
			probe?.characterCount( "character-candidates", frame.frameActors.length );
			probe?.characterCount( "character-visible-candidates", visible.length );
			probe?.characterCount( "character-needed-poses", needed.size );
			probe?.characterCount( "character-particle-needed-poses", particleNeeded.size );
			const bodies = visible.filter( actor => !models.get( actor.model )?.plan.emission ).length;
			probe?.characterCount( "character-visible-bodies", bodies );
		}
	};
}

export type BatchPlan = ReturnType<typeof createBatchPlan>;
