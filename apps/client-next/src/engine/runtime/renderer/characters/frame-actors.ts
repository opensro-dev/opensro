/*
===========================================================================

frame-actors.ts - the actors a pass draws: sampled clocks, fades and the
light effects behind an occlusion query

Owns the step from the published actors to the frame's: each light
effect's query sample applied, a held emitter's time less its time out of
view, a clocked loop reduced to its cycle-local time, and the frame's
opacity rule. Owns the light-effect queue too: the effects the last main
pass queued behind a query (AAEA80) and their query points.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
type Mutable<T> = { -readonly [K in keyof T]: T[K]; };
type Actor = Mutable<CharacterActor>;
import { attachedOpacity } from "@/engine/foundation/animation/character-fade";
import { particleQueryPoint, type createDeferredParticles } from "@/engine/foundation/animation/deferred-particles";
import type { createCharacterHierarchy } from "@/engine/foundation/animation/character-hierarchy";
import type { ActorPublication } from "./actor-publication";
import type { ActorTransforms } from "./actor-transforms";
import type { CharacterEmitters } from "./character-emitters";
import type { CharacterModels } from "./character-models";
import type { PrepareFrame } from "./character-types";

// An instance alpha's full scale (deferred samples count 0..255).
const ALPHA_SCALE = 255;
// A query point's words: position and w.
const POINT_WORDS = 4;
const POINT_W = 3;
// Where a matrix holds its translation.
const TRANSLATION = 12;
const TRANSLATION_END = 15;

/*
================
FramePorts

The owners the frame's actors are built from.
================
*/
export type FramePorts = {
	publication: ActorPublication;
	models: CharacterModels;
	emitters: CharacterEmitters;
	transforms: ActorTransforms;
	hierarchy: ReturnType<typeof createCharacterHierarchy>;
	deferred: ReturnType<typeof createDeferredParticles>;
};

/*
================
actorOpacity

The frame's opacity rule. A fade reaches the owner's model parts, not its
effects (character-fade.ts).
================
*/
export function actorOpacity( byGid: ReadonlyMap<number, CharacterActor> ) {
	const opacity = ( actor: CharacterActor ): number => {
		const parent = actor.attachment ? byGid.get( actor.attachment.gid ) : undefined;
		if ( !parent ) return actor.opacity ?? 1;
		return attachedOpacity(
			actor.opacity ?? 1,
			opacity( parent ),
			// An effect's own emitters share its alpha; a model fade stops at the effect.
			!actor.effectEntity || !!parent.effectEntity
		);
	};
	return opacity;
}

/*
================
createFrameActors
================
*/
export function createFrameActors( ports: FramePorts ) {
	const { publication, models, emitters, transforms, hierarchy, deferred } = ports;
	let hasDeferred = false;
	// The cycles sampleFrameActors records, cleared per call: its only
	// readers are this frame's (emitters, joinDeferred).
	const cyclesScratch = new Map<number, number>();
	// The last main pass's queued light effects, and the world position and
	// query offset of each one whose query is enabled (planDeferred), for
	// the query points deferredPlan builds once the camera is known.
	let deferredQueue: readonly number[] = [];
	const deferredPoints = new Map<number, { position: readonly number[]; offset: number; }>();
	// planDeferred's queue and transform cache, retained and rewound
	// per call: they are read only inside the call that filled them
	// (deferredQueue is the call's own record of what was queued).
	const deferredIds: number[] = [];
	const deferredCache = new Map<number, Float32Array>();
	// joinDeferred's joined actors, retained and refilled per call:
	// the caller (batch-plan's deferred admission) reads them inside
	// the prepare that joined them, before anything joins again.
	const joinedScratch: CharacterActor[] = [];
	// One retained frame row per gid that samples to other than itself
	// (sampledActor): field-synced from its source each frame it samples,
	// so a deferred or held actor costs no record per frame. It leaves
	// when the actor stops sampling or is freed (the ingest's frameFreed).
	const sampleRows = new Map<number, Actor>();

	/*
	================
	sampledActor

	source with its deferred-particle sample applied, or a held emitter's
	time less its time out of view (heldClock). A light effect behind a
	query stays dark until its visibility is complete (completed): the
	frame learns it only after the holders' view test (joinDeferred).
	================
	*/
	function sampledActor(
		source: CharacterActor,
		completed: boolean,
		cycles: Map<number, number>
	): CharacterActor {
		let time = source.time, sampled = false;
		const sample = source.deferredParticle ? deferred.sample( source.gid ) : undefined;
		if ( !sample ) {
			const offset = emitters.heldClock( source );
			if ( offset ) {
				time = source.time - offset;
				sampled = true;
			}
		} else {
			time = sample.draw ? sample.time + deferred.pendingSeconds() : sample.time;
			sampled = true;
		}
		// A clocked loop reduced to its cycle-local time, its emission
		// cycle recorded in cycles. A stopped emitter receives its final
		// cycle-local age: that cycle's birth transforms are preserved
		// while particles drain, so changing loop=false does not reseed
		// the trail at the projectile's arrival point. Ordinary skinned
		// actors have no emitter or material cycle; their animation time
		// drives the pose as is.
		const plan = models.get( source.model )?.plan;
		if ( !(plan?.sharedPalette && !plan.clocked) ) {
			const duration = plan?.continuousGraph ? undefined : plan?.clips.get( source.clip )?.duration;
			if ( duration ) {
				cycles.set(
					source.gid,
					source.loop ? Math.floor( time / duration ) : emitters.cycleOf( source.gid ) ?? 0
				);
				if ( source.loop && plan?.clocked ) {
					time = time % duration;
					sampled = true;
				}
			}
		}
		if ( !sampled ) {
			sampleRows.delete( source.gid );
			return source;
		}
		let row = sampleRows.get( source.gid );
		if ( !row ) {
			row = { ...source };
			sampleRows.set( source.gid, row );
		} else Object.assign( row, source );
		row.time = time;
		if ( sample ) {
			const shown = (!sample.deferred || completed) && sample.draw;
			row.deferredParticle = !sample.deferred && sample.draw ? undefined : source.deferredParticle;
			row.opacity = shown ? (source.opacity ?? 1) * sample.instanceAlpha / ALPHA_SCALE : 0;
		}
		return row;
	}

	/*
	================
	queueEffect

	Queues one light effect when its holder shows; its query point too when
	the frame queries it. False when it is not queued.
	================
	*/
	function queueEffect(
		frame: PrepareFrame,
		actor: CharacterActor,
		shown: { has( gid: number ): boolean; },
		cache: Map<number, Float32Array>
	): boolean {
		if ( !actor.deferredParticle || !deferred.sample( actor.gid )?.deferred ) return false;
		if ( !models.has( actor.model ) || (actor.opacity ?? 1) <= 0 ) return false;
		if ( actor.attachment && !shown.has( actor.attachment.gid ) ) return false;
		const matrix = transforms.transformFor( actor, publication.snapshots.index, frame.origin, cache );
		if ( !matrix ) return false;
		if ( !frame.deferredEnabled || actor.deferredParticle.nightOnly && !frame.night ) return true;
		deferredPoints.set( actor.gid, {
			position: Array.from( matrix.subarray( TRANSLATION, TRANSLATION_END ) ),
			offset: actor.deferredParticle.offset
		} );
		return true;
	}

	return {
		hasDeferred: () => hasDeferred,
		/*
		================
		published

		A new publication: whether any actor is a light effect.
		================
		*/
		published() {
			hasDeferred = publication.actors().some( actor => !!actor.deferredParticle );
		},
		/*
		================
		begin

		Opens a frame: the last pass's light effects leave the queue, or
		deferredPlan would keep asking about effects no frame draws.
		================
		*/
		begin() {
			deferredQueue = [];
			deferredPoints.clear();
		},
		/*
		================
		sampleFrameActors

		The actors this pass draws, index for index with the published ones:
		deferred-particle samples applied, and clocked loops reduced to their
		cycle-local time.
		================
		*/
		sampleFrameActors() {
			const actors = publication.actors();
			for ( const gid of publication.snapshots.frameFreed() ) sampleRows.delete( gid );
			cyclesScratch.clear();
			// Copy lazily: most actors sample to themselves, so the frame
			// usually keeps the publication's own array (downstream owners
			// key work on its identity). With light effects queued the
			// copy is unconditional - joinDeferred writes completed
			// samples into it, and the publication's array is not ours.
			let frameActors: CharacterActor[] | null = hasDeferred ? actors.slice() : null;
			for ( let i = 0; i < actors.length; i++ ) {
				const source = actors[i]!;
				const sampledOne = sampledActor( source, false, cyclesScratch );
				if ( frameActors ) frameActors[i] = sampledOne;
				else if ( sampledOne !== source ) {
					frameActors = actors.slice();
					frameActors[i] = sampledOne;
				}
			}
			// The shared array is only ever read: joinDeferred, its one
			// writer, runs solely under hasDeferred (the copied path).
			return { frameActors: frameActors ?? (actors as CharacterActor[]), cycles: cyclesScratch };
		},
		/*
		================
		planDeferred

		Queue the light effects behind an occlusion query (AAEA80) and
		complete their fade, tick and draw (AEC0D0 / AEC180). The last answer
		landed between frames (deliverDeferred), so this needs only the
		holders' view test: a light effect whose holder this frame does not
		show (shown) is not queued. Records the query positions deferredPlan
		turns into points.
		================
		*/
		planDeferred( frame: PrepareFrame, shown: { has( gid: number ): boolean; } ) {
			deferredIds.length = 0;
			deferredCache.clear();
			deferredPoints.clear();
			for ( let actorIndex = 0, actorList = publication.actors(); actorIndex < actorList.length; actorIndex++ ) {
				const actor = actorList[actorIndex]!;
				if ( queueEffect( frame, actor, shown, deferredCache ) ) deferredIds.push( actor.gid );
			}
			deferredQueue = deferredIds;
			deferred.plan( deferredIds, new Set( deferredPoints.keys() ) );
			deferred.complete();
		},
		/*
		================
		joinDeferred

		The light effects planDeferred left drawing join the frame: the
		frame's actors take their completed samples and the hierarchy their
		values (the same actors and attachments, into the maps the frame
		holds). Returns them; the plan admits them after every other emitter.
		================
		*/
		joinDeferred( frame: PrepareFrame ): CharacterActor[] {
			const joined = joinedScratch, actors = publication.actors();
			joined.length = 0;
			for ( let i = 0; i < actors.length; i++ ) {
				const source = actors[i]!, sample = source.deferredParticle ? deferred.sample( source.gid ) : undefined;
				if ( !sample?.deferred || !sample.draw ) continue;
				const actor = sampledActor( source, true, frame.cycles );
				frame.frameActors[i] = actor;
				joined.push( actor );
			}
			if ( joined.length ) hierarchy.update( frame.frameActors );
			return joined;
		},
		/*
		================
		deferredPlan

		The occlusion query of the light effects the last main pass queued
		(planDeferred): whether it is sent this frame, and each eligible
		effect's query point (AAEA80), moved towards the camera.
		================
		*/
		deferredPlan( camera: readonly number[] ) {
			if ( !deferredQueue.length ) return null;
			const query = deferred.issue(), eligible = deferred.eligible();
			const input = new Float32Array( eligible.length * POINT_WORDS );
			for ( let i = 0; i < eligible.length; i++ ) {
				const point = deferredPoints.get( eligible[i]! )!;
				input.set( particleQueryPoint( point.position, camera, point.offset ), i * POINT_WORDS );
				input[i * POINT_WORDS + POINT_W] = 1;
			}
			return { query, points: input };
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			deferredQueue = [];
			deferredPoints.clear();
			sampleRows.clear();
			hasDeferred = false;
		}
	};
}

export type FrameActors = ReturnType<typeof createFrameActors>;
