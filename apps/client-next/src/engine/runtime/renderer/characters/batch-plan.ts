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
import { sameMesh } from "@/engine/foundation/rendering/geometry-vertices";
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
type Charged = Map<Float32Array, (readonly unknown[])[]>;
type Cost = { key: string | undefined; bytes: number; };

/*
================
FramePlan

One frame's admission state: the actors admitted and the batch each
joins, the poses and particle chains they need, and the meshes charged.
================
*/
interface FramePlan {
	readonly needed: Set<number>;
	readonly particleNeeded: Set<number>;
	readonly emitters: Set<number>;
	readonly refused: Set<number>;
	readonly keys: Map<CharacterActor, string>;
	readonly rows: Map<string, number>;
	readonly charged: Charged;
	// The admitted emitters in admission order: the simulation advances
	// them after the plan, in this order (it is the random table's).
	readonly simulated: CharacterActor[];
}

/*
================
knownMesh

Whether list holds a mesh with the same arrays.
================
*/
function knownMesh( list: readonly (readonly unknown[])[] | undefined, arrays: readonly unknown[] ): boolean {
	for ( let i = 0; list && i < list.length; i++ ) {
		if ( sameMesh( list[i]!, arrays ) ) return true;
	}
	return false;
}

/*
================
meshCharge

The bytes of the shared meshes in meshes that the frame plan has not
charged yet (charged, by positions array); with mark, they become charged.
The device keeps one GPU copy of each, whatever batches draw it. A plan
lists each of its meshes once (character-render-plan.ts), so only another
batch can have charged one.
================
*/
function meshCharge( charged: Charged, meshes: Plan["meshes"], mark: boolean ): number {
	let bytes = 0;
	for ( const mesh of meshes ) {
		const list = charged.get( mesh.positions );
		if ( knownMesh( list, mesh.arrays ) ) continue;
		bytes += mesh.bytes;
		if ( !mark ) continue;
		if ( list ) list.push( mesh.arrays );
		else charged.set( mesh.positions, [ mesh.arrays ] );
	}
	return bytes;
}

/*
================
samePreview

Whether batch was signed for the frame's preview flag.
================
*/
function samePreview( frame: PrepareFrame, batch: CharacterBatch ): boolean {
	return batch.signature.startsWith( String( frame.preview ) + ":" );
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
================
*/
function newPlan(): FramePlan {
	return {
		needed: new Set(),
		particleNeeded: new Set(),
		emitters: new Set(),
		refused: new Set(),
		keys: new Map(),
		rows: new Map(),
		charged: new Map(),
		simulated: []
	};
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
	// Snapshots retain identity while their fields change. Recheck the
	// complete variant each frame, but retain the long assembly prefix and
	// its string hash. Weak ownership retires keys with snapshots,
	// including temporary effect rows.
	const batchKeys = new WeakMap<CharacterActor, { model: string; variant: string; key: string; }>();
	// deferredActors: visible actors the render budget kept from drawing;
	// deferredBodies: those of them without emission.
	let renderBytes = 0, deferredActors = 0, deferredBodies = 0, visibleActors = 0;
	// The parked pose evaluators' charge inside this frame's renderBytes
	// (plan seeds it, admit may drop it: chargeFits).
	let parkedCharge = 0;
	// The frame plan's retained storage, charged to renderBytes: the larger
	// capacity a batch with rows keeps (key -> capacity), and the batches
	// without rows kept for their key's next rows.
	const holds = new Map<string, number>(), idles = new Set<string>();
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
		const variant = variantOf( frame, actor, plan );
		if ( !variant ) return actor.model;
		let cachedKey = batchKeys.get( actor );
		if ( !cachedKey || cachedKey.model !== actor.model || cachedKey.variant !== variant ) {
			cachedKey = { model: actor.model, variant, key: actor.model + variant };
			batchKeys.set( actor, cachedKey );
		}
		return cachedKey.key;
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
		for ( const [gid, history] of emitters.histories() ) {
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
	rowCost

	What admitting the actor adds: its batch's growth by one row when it
	draws (key names that batch), plus the poses of its chain no admitted
	actor needs yet. A batch's first row brings its shared meshes, once per
	frame plan.
	================
	*/
	function rowCost( frame: PrepareFrame, plan: FramePlan, actor: CharacterActor, draws: boolean ): Cost {
		const model = models.get( actor.model )!.plan, key = draws ? batchKey( frame, actor, model ) : undefined;
		const count = key === undefined ? 0 : plan.rows.get( key ) ?? 0;
		let bytes = key === undefined ? 0 : model.batchBytes( count + 1 ) - model.batchBytes( count );
		if ( key !== undefined && !count ) bytes += meshCharge( plan.charged, model.meshes, false );
		for ( const value of frame.chains.get( actor.gid )! ) {
			if ( !plan.needed.has( value.gid ) ) bytes += models.get( value.model )!.plan.poseBytes;
		}
		return { key, bytes };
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
			meshCharge( plan.charged, models.get( actor.model )!.plan.meshes, true );
		}
		if ( key !== undefined ) plan.keys.set( actor, key );
		if ( key !== undefined ) plan.rows.set( key, (plan.rows.get( key ) ?? 0) + 1 );
		for ( const value of frame.chains.get( actor.gid )! ) plan.needed.add( value.gid );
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
		const cost = rowCost( frame, plan, actor, draws );
		cost.bytes += resource.plan.particleBytes;
		if ( chain.some( value => plan.refused.has( value.gid ) ) || !admit( frame, plan, actor, cost ) ) {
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
		for ( const value of chain ) plan.particleNeeded.add( value.gid );
		plan.simulated.push( actor );
	}

	/*
	================
	scenery

	Whether actor is an effect placed on the map's scenery: only those
	carry their placement's view test (holderVisible, scenery-emission.ts).
	================
	*/
	function scenery( actor: CharacterActor ): boolean {
		return actor.holderVisible !== undefined;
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
		const holders = new Set( bodies.map( actor => actor.gid ) );
		for ( const gid of plan.emitters ) {
			if ( frame.opacity( frame.byGid.get( gid )! ) > 0 ) holders.add( gid );
		}
		frameActors.planDeferred( frame, holders );
		for ( const actor of frameActors.joinDeferred( frame ) ) {
			if ( !emitters.candidate( frame, actor ) ) continue;
			renderBytes -= emitters.history( actor.gid )?.bytes ?? 0;
			admitEmitter( frame, plan, actor );
		}
	}

	/*
	================
	groupRows

	The visible actors by batch key, in frame order.
	================
	*/
	function groupRows( plan: FramePlan, visible: readonly CharacterActor[] ): Map<string, CharacterActor[]> {
		const grouped = new Map<string, CharacterActor[]>();
		for ( const actor of visible ) {
			const key = plan.keys.get( actor );
			if ( key === undefined ) continue;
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
			holds.set( key, hold );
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
	function retainBatches( frame: PrepareFrame, grouped: ReadonlyMap<string, CharacterActor[]>, charged: Charged ) {
		holds.clear();
		idles.clear();
		holdCapacities( frame, grouped );
		for ( const [key, batch] of batches.entries() ) {
			if ( grouped.has( key ) || !idleEligible( frame, batch ) ) continue;
			const plan = models.get( batch.model )?.plan;
			if ( !plan ) continue;
			const bytes = batch.bytes + meshCharge( charged, plan.meshes, false );
			if ( renderBytes + bytes > CHARACTER_RENDER_BYTES ) continue;
			meshCharge( charged, plan.meshes, true );
			renderBytes += bytes;
			idles.add( key );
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
		if ( !idles.has( id ) ) return false;
		if ( !Number.isFinite( batch.idleSince ) || frame.seconds < batch.idleSince ) {
			batch.idleSince = frame.seconds;
			batch.idlePrepares = 0;
			batch.signature = String( frame.preview ) + ":";
			batch.gids = [];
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
		return batch.capacity === capacity || holds.get( id ) === batch.capacity;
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
		then the scenery emitters, then the other emitters, then the light
		effects behind a query. The original keeps every body it is sent and
		ticks an attached effect through its holder (A9EFB0 -> A956F0), so
		when this port's budget runs out a glow gives way before a body does.
		Scenery goes before the other emitters: a room's crystals and
		waterfalls run for as long as the room is in view, and one refused
		restarts from its warm-up when it comes back, while a hit or skill
		effect lasts a moment; a party fight's effects filled the budget
		first and the room's scenery restarted over and over (#6063). Rows
		join their batches in frame order, so the admission order does not
		change the draw order.
		================
		*/
		plan( frame: PrepareFrame, bodies: readonly CharacterActor[] ) {
			const plan = newPlan();
			// Parked evaluators (character-poses parkPose) are charged
			// before any row: they are storage this frame holds. chargeFits
			// drops the charge rather than refuse an actor over it.
			parkedCharge = poses.parkedBytes();
			renderBytes = materialClocks.bytes() + retainedBytes( frame ) + parkedCharge;
			deferredActors = deferredBodies = 0;
			for ( const actor of bodies ) {
				if ( actor.drawGeometry === false ) continue;
				if ( admit( frame, plan, actor, rowCost( frame, plan, actor, true ) ) ) continue;
				deferredActors++;
				deferredBodies++;
				plan.refused.add( actor.gid );
			}
			for ( const actor of frame.frameActors ) {
				if ( scenery( actor ) && emitters.candidate( frame, actor ) ) admitEmitter( frame, plan, actor );
			}
			for ( const actor of frame.frameActors ) {
				if ( !scenery( actor ) && emitters.candidate( frame, actor ) ) admitEmitter( frame, plan, actor );
			}
			if ( frameActors.hasDeferred() && !frame.preview ) admitDeferred( frame, plan, bodies );
			const shown = new Set( bodies );
			const visible = frame.frameActors.filter( actor =>
				shown.has( actor ) || plan.emitters.has( actor.gid ) && frame.opacity( actor ) > 0
			);
			visibleActors = visible.length;
			const grouped = groupRows( plan, visible );
			retainBatches( frame, grouped, plan.charged );
			const { needed, particleNeeded, simulated } = plan;
			return { grouped, needed, visible, particleNeeded, simulated };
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
			needed: ReadonlySet<number>
		) {
			const probe = hooks.probe();
			for ( const [id, batch] of batches.entries() ) {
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
			needed: ReadonlySet<number>,
			particleNeeded: ReadonlySet<number>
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
