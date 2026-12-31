/*
===========================================================================

actor-advance.ts - an actor's clocks, sounds and published actor

The part of the per-actor pass that runs on what actor-motion.ts decided
(MotionDecision): the dispatch advances each layer's installation by the
frame's animation delta and writes the shared time back, the sound lanes
advance over the dispatched ranges, the modifier layers and the model
animation follow, and the actor is written into frame.next with its foot
contacts and emission holders. Its statements are present's after
decide's, in present's order.

===========================================================================
*/
import { createModelAnimation } from "@/engine/foundation/animation/model-animation";
import { type AnimationDispatch, createAnimationDispatch } from "@/engine/foundation/animation/animation-dispatch";
import type { AnimationActivation } from "@/engine/foundation/animation/animation-activation";
import { blindableCharacter, blindableCompanion } from "@/engine/foundation/ui/name-visibility";
import { cosScale, monsterScale } from "@/engine/foundation/rendering/monster-scale";
import { jobWarScale } from "@/engine/foundation/gameplay/jobwar";
import { characterHeadingYaw, radians } from "@/engine/foundation/math/angles";
import type { EntityState } from "@/engine/contracts/world";
import type { Pose } from "@/engine/contracts/gameplay";
import type { ActorClock, CharacterActor, LayerClock } from "@/engine/contracts/character";
import { carriedLod, carriedPose, carriedTint } from "./actor-values";
import { actorQueryRows } from "@/engine/foundation/animation/actor-query-rows";
import { NO_CLOCK_END } from "@/engine/foundation/animation/gpu-pose-layers";
import type {
	ActorAppearance,
	ActorFrame,
	ActorOwner,
	ActorPass,
	MotionDecision
} from "./internal/presentation-contract";
import type { KeptRecord, RecordStamp, StampScratch } from "./internal/presentation-retention";
import { worldAudioPosition } from "@/engine/foundation/world/world-space";
import { flightSoundDefinition } from "@/engine/foundation/animation/wing-flight";

const PROTECTED_ANIMATION_DISTANCE = 300;

/*
================
AdvanceUpdate

The actor an advance is updating (createActorAdvance's update context).
================
*/
interface AdvanceUpdate {
	entity: EntityState;
	resource: ActorAppearance["resource"];
	decision: MotionDecision;
	frame: ActorFrame;
	metadata: ActorAppearance["resource"]["animationStates"];
}

/*
================
drawnPose

The actor's last drawn pose, written in place: one pose per actor for
its life. Its readers take its values within the next frames
(actor-motion's hold copies it), so none keeps the object.
================
*/
function drawnPose( held: Pose | undefined, from: Pose ): Pose {
	if ( !held ) return { ...from };
	const pose = held as { -readonly [K in keyof Pose]: Pose[K]; };
	pose.regionId = from.regionId;
	pose.x = from.x;
	pose.y = from.y;
	pose.z = from.z;
	pose.angle = from.angle;
	return pose;
}

/*
================
createActorAdvance
================
*/
export function createActorAdvance( owner: ActorOwner ) {
	// The stamp advance fills each frame; an actor built again keeps a copy.
	const scratch = {} as StampScratch<RecordStamp>;
	// The actor advance is updating: its lookups read it, as Unreal's
	// animation update context is the tick's own, never a closure per
	// actor per frame. Set at the top of every advance.
	const update = {} as AdvanceUpdate;
	// A blend's dispatch rows by installation, refilled per actor.
	const sampledRows = new Map<AnimationActivation, AnimationDispatch>();
	/*
	================
	motionMetadata

	The updating actor's clip metadata. The native idle metadata is kept
	through its outgoing blend.
	================
	*/
	function motionMetadata( name: string ) {
		const { state } = update.decision, { published } = owner;
		if ( state.stallMotion?.motion?.clip === name ) return state.stallMotion.motion.definition;
		if ( state.combatIdle?.motion?.clip === name ) return state.combatIdle.motion.definition;
		return update.metadata?.[name] ?? published.animationStates.get( update.resource.codename )?.[name];
	}
	/*
	================
	motionDuration

	A clip's length in milliseconds for the dispatch: its metadata's, else
	the model clip's.
	================
	*/
	function motionDuration( name: string ): number {
		const { resources } = owner;
		return motionMetadata( name )?.durationMs ??
			Math.round( resources.duration( update.resource.glb, name ) * 1000 );
	}
	/*
	================
	soundSource

	Equipment, surface and world position, resolved only when a cue is
	due: cursor advancement stays independent of visibility.
	================
	*/
	function soundSource() {
		const { entity, resource, decision } = update,
			{ published, soundSurface } = owner,
			{ soundContext } = update.frame;
		const context = soundContext( entity, decision.cast?.skill, decision.state.hitCritical );
		return {
			profile: resource.soundProfileName ?? published.soundProfiles.get( resource.codename ) ?? resource.codename,
			position: worldAudioPosition( decision.nativePose ),
			surface: context.player ? soundSurface( decision.nativePose ) : undefined,
			context
		};
	}
	/*
	================
	recordStamp

	The inputs of a steady decision's published actor beyond the decision
	and the resolved appearance (RecordStamp), read as the actor's own
	fields read them, into the owner's one scratch stamp. Pure reads.
	================
	*/
	function recordStamp(
		entity: EntityState,
		resolved: ActorAppearance,
		decision: MotionDecision,
		frame: ActorFrame
	): RecordStamp {
		const { effects, entityLod, published } = owner;
		const { gameplay, localMover, seconds } = frame;
		const { resource } = resolved, { state, renderPose, cast, dead } = decision, stamp = scratch;
		stamp.resolved = resolved;
		stamp.manifest = published.manifest;
		stamp.localGid = gameplay?.localGid;
		stamp.shadowSize = !entity.groundItem ? published.shadowSizes.get( entity.refObjId ) : undefined;
		stamp.bloodEffects = published.bloodEffects.get( resource.codename );
		stamp.appearance = effects.appearance( entity.gid );
		stamp.fraction = entityLod.fraction( entity.gid );
		stamp.crowded = entityLod.crowded();
		stamp.optional = !localMover( entity.gid ) && !entity.mountedOn && !cast && !dead &&
			entity.gid !== gameplay?.target && entity.gid !== gameplay?.targetPending &&
			entityLod.distance( entity.gid ) > PROTECTED_ANIMATION_DISTANCE &&
			!gameplay?.casts.some( cast => cast.target === entity.gid );
		stamp.regionId = renderPose.regionId;
		stamp.x = renderPose.x;
		stamp.y = renderPose.y;
		stamp.z = renderPose.z;
		stamp.yaw = characterHeadingYaw( renderPose.angle );
		stamp.height = published.heights.has( resource.codename ) ?
			published.heights.get( resource.codename )! *
			(state.actionHeight ?
				state.actionHeight.from +
				(state.actionHeight.to - state.actionHeight.from) *
					Math.min( 1, Math.max( 0, seconds - state.actionHeight.at ) ) :
				1) :
			undefined;
		stamp.petResolve = (entity.petResolve?.untilMs ?? 0) > seconds * 1000;
		stamp.modifierId = state.modifierId;
		stamp.entity = entity;
		stamp.clip = decision.clip;
		stamp.looping = decision.looping;
		stamp.armedIdle = decision.armedIdle;
		stamp.seat = decision.seat;
		stamp.authorityDead = decision.authorityDead;
		return stamp;
	}
	/*
	================
	frameClock

	The published actor's clocks this frame. A single WAIT/SHOT layer can
	differ from the base clip: only a full-weight timed layer that the base
	fields reproduce collapses into them (decide installs the locomotion
	blend before it returns). Steps the model animation, so it runs once
	per actor per frame.
	================
	*/
	function frameClock(
		resolved: ActorAppearance,
		decision: MotionDecision,
		dispatch: readonly AnimationDispatch[],
		seconds: number
	): ActorClock {
		const { resource } = resolved, { state, layers, clip, looping, posture } = decision;
		const single = layers.length === 1 ? layers[0]! : undefined;
		const collapsed = !posture && single !== undefined && single.clip === clip && single.loop === looping &&
			single.weight === 1 && single.lane !== "event" && !state.locomotion!.outgoing.length;
		const bindings = resource.modifierBindings;
		return {
			modelAnimation: bindings?.length ?
				(state.modelAnimation ??= createModelAnimation()).step(
					dispatch,
					bindings,
					resource.modifierSelectors ?? []
				) :
				undefined,
			layers: collapsed ? undefined : layers,
			time: single?.clip === clip ? single.time : Math.max( 0, seconds - state.started ),
			// The line the actor's own time follows (emitters, ribbons, row
			// clocks and pose sharing read it): its one layer's when that
			// layer plays the clip, else the base clip's from its start.
			clock: single?.clip === clip ? single.clock : baseClock( decision, seconds )
		};
	}
	/*
	================
	baseClock

	The line a plain base clip follows: an actor with no layers and no
	posture plays its clip from state.started at rate 1, the time frameClock
	publishes. With the line the GPU skeleton pass samples it from the render
	clock and the pose keeps its revision, so an idle monster or a standing
	party member is not resampled and its batch not rebuilt every frame
	(teamfight census 2026-12-08: 42 of 59 rows a frame were unclocked
	single clips). Before its start the published time holds at zero, which
	no line reproduces, so it has none.

	A layered actor carries it too: its layers pose it (the single clip's
	line is read only without layers, animation-pose.ts readLayerRequest),
	and the line says what its own published time is, so every actor's
	time follows one line, as an AnimToTexture instance's start and rate
	give its frame in Unreal.

	The line is anchored at the clip's start (time 0 at state.started), so
	its time at seconds is seconds - state.started bit for bit, and it is
	one object while the clip runs: a steady body's clock is clean for the
	slot ingest (#6049 S3), as a playing effect's is (createTimeEntries).
	================
	*/
	function baseClock( decision: MotionDecision, seconds: number ): LayerClock | undefined {
		const { state, posture } = decision;
		if ( posture || seconds < state.started ) return undefined;
		if ( state.baseLine?.at !== state.started ) {
			state.baseLine = { at: state.started, time: 0, rate: 1, weight: 1, weightRate: 0, end: NO_CLOCK_END };
		}
		return state.baseLine;
	}
	/*
	================
	movedRecord

	The kept actor moved to this frame's drawn pose: a frozen copy whose
	every other field is the kept actor's, recorded with the actor it was
	first moved from, so a walker's every copy names one base.
	================
	*/
	function movedRecord( kept: Omit<KeptRecord, "retained" | "frame">, stamp: RecordStamp ) {
		const pose = { regionId: stamp.regionId, x: stamp.x, y: stamp.y, z: stamp.z, yaw: radians( stamp.yaw ) };
		const actor: CharacterActor = Object.freeze( { ...kept.actor, pose } );
		return { actor, stamp: { ...stamp }, base: kept.base ?? kept.actor };
	}
	return {
		/*
		================
		advance

		Advances the decided layers' clocks and sounds and publishes the
		actor into frame.next.
		================
		*/
		advance(
			entity: EntityState,
			resolved: ActorAppearance,
			decision: MotionDecision,
			frame: ActorFrame,
			pass: ActorPass,
			kept?: KeptRecord
		): Omit<KeptRecord, "retained" | "frame"> | undefined {
			const {
				committedAuxiliary,
				displayedDependencies,
				effects,
				entityLod,
				footContact,
				published,
				renderer,
				resources,
				soundSurface,
				sounds
			} = owner;
			const {
				animationDeltaMs,
				gameplay,
				localMover,
				next,
				clocks,
				probe,
				sampleActorDetails,
				seconds,
				soundContext
			} = frame;
			const { animationHolders, particleHolders } = pass;
			const {
				resource,
				model,
				dependencies,
				auxiliaryCommit,
				particleCommit,
				defaultWearCommit
			} = resolved;
			const {
				state,
				nativePose,
				renderPose,
				layers,
				activationKeys,
				installations,
				cast,
				dead,
				authorityDead,
				seat,
				clip,
				looping,
				posture,
				armedIdle,
				actionMask
			} = decision;
			if ( sampleActorDetails ) probe?.detailBegin( "actor-sounds" );
			update.entity = entity;
			update.resource = resource;
			update.decision = decision;
			update.frame = frame;
			update.metadata = resource.animationStates ?? published.animationStates.get( resource.codename );
			// ADD670 retains both outgoing and incoming installations. Clip
			// names and weights cannot identify cursors across a reinstallation.
			const retainedActivations = state.retainedActivations ??= new Set<AnimationActivation>();
			retainedActivations.clear();
			const dispatch = (state.dispatch ??= createAnimationDispatch()).step(
				layers,
				animationDeltaMs,
				motionDuration,
				seconds
			);
			// Most actors have one installation. Keep that row directly; blends
			// share one index for both pose and sound instead of copying two maps.
			// Dispatch omits zero-duration rows, so even the single row must match
			// by installation identity rather than by its position in the list.
			const single = dispatch.length === 1 ? dispatch[0] : undefined;
			const sampled = dispatch.length > 1 ? sampledRows : undefined;
			sampledRows.clear();
			if ( sampled ) {
				for ( let rowIndex = 0, rowList = dispatch; rowIndex < rowList.length; rowIndex++ ) {
					const row = rowList[rowIndex]!;
					sampled.set( row.activation, row );
				}
			}
			for ( let i = 0; i < layers.length; i++ ) {
				const layer = layers[i]!;
				const row = single?.activation === layer.activation ? single : sampled?.get( layer.activation! );
				layers[i] = row?.layer ?? layer;
			}
			for ( let layerIndex = 0, layerList = layers; layerIndex < layerList.length; layerIndex++ ) {
				const layer = layerList[layerIndex]!;
				if ( !layer.activation ) throw Error( "Missing animation installation" );
				retainedActivations.add( layer.activation );
				const row = single?.activation === layer.activation ? single : sampled?.get( layer.activation );
				sounds.advance(
					entity.gid,
					layer.clip,
					layer.activation.started,
					(row?.elapsedMs ?? 0) / 1000,
					layer.loop,
					flightSoundDefinition( layer.clip, motionMetadata( layer.clip ) ),
					seconds,
					soundSource,
					layer.activation
				);
			}
			sounds.retainActivations( entity.gid, retainedActivations );
			for ( const key of installations.keys() ) {
				if ( !activationKeys.has( key ) ) installations.delete( key );
			}
			// Off view but heard (presentation-view.ts): the cursors and sound
			// keys above advanced; nothing visual is rebuilt or published (the
			// presentation republishes the actor last shown).
			if ( pass.listening ) {
				if ( sampleActorDetails ) probe?.detailEnd( "actor-sounds" );
				return undefined;
			}
			if ( sampleActorDetails ) {
				probe?.detailEnd( "actor-sounds" );
				probe?.detailBegin( "actor-record" );
			}
			// A steady decision's actor: kept for the next frame, and when this
			// frame reuses the decision that published it with the same
			// stamp, published again with only its clocks advanced. Every
			// other field is a function of the decision, the resolved
			// appearance, the entity row (all three the same) and the stamp.
			// A stamp that differs in the drawn pose alone publishes the kept
			// actor moved, naming the actor it was moved from (movedRecord).
			const stamp = recordStamp( entity, resolved, decision, frame );
			const clock = frameClock( resolved, decision, dispatch, seconds );
			const same = !owner.due.record( kept, stamp );
			const moved = !same && owner.due.moved?.( kept, stamp ) === true;
			let record: Omit<KeptRecord, "retained" | "frame"> | undefined;
			if ( kept && stamp && (same || moved) ) {
				displayedDependencies.set( entity.gid, dependencies );
				if ( auxiliaryCommit !== undefined ) committedAuxiliary.set( entity.gid, auxiliaryCommit );
				state.modifierResource = resource;
				state.modifierLayers = layers;
				state.lastDrawnPose = drawnPose( state.lastDrawnPose, renderPose );
				record = moved ? movedRecord( kept, stamp ) : { actor: kept.actor, stamp: kept.stamp, base: kept.base };
				// The kept actor (or its moved copy) is published; its clocks
				// travel in the frame's table (actor-clock.ts).
				clocks.set( record.actor, record.base ? { ...clock, base: record.base } : clock );
				next.set( entity.gid, record.actor );
				if ( sampleActorDetails ) probe?.detailEnd( "actor-record" );
			} else {
				displayedDependencies.set( entity.gid, dependencies );
				if ( auxiliaryCommit !== undefined ) committedAuxiliary.set( entity.gid, auxiliaryCommit );
				const appearance = effects.appearance( entity.gid ),
					baseScale = entity.kind === "monster" ?
						// Port-only, custom (SRO_SERVER_MISSIONS): an Enraged
						// unique stands modelScale times its base's size.
						monsterScale( entity.rarity ?? 0, entity.tidWord ?? 0, resource.scalePercent ) *
						(entity.modelScale ?? 1) :
						entity.kind === "cos" ?
						cosScale( resource.scalePercent ) * jobWarScale( entity ) :
						1;
				state.modifierResource = resource;
				state.modifierLayers = layers;
				state.lastDrawnPose = drawnPose( state.lastDrawnPose, renderPose );
				const last = state.published;
				next.set(
					entity.gid,
					Object.freeze( {
						shadowSize: !entity.groundItem ?
							published.shadowSizes.get( entity.modelRefObjId ?? entity.refObjId ) :
							undefined,
						modelAnimation: clock.modelAnimation,
						animationLod: carriedLod( last?.animationLod, {
							fraction: entityLod.fraction( entity.gid ),
							crowded: entityLod.crowded(),
							local: localMover( entity.gid ),
							// Dispatch and gameplay run above even when a distant skeleton
							// reuses its last sample. Protect combat and the whole ride.
							optional: !localMover( entity.gid ) && !entity.mountedOn && !cast && !dead &&
								entity.gid !== gameplay?.target && entity.gid !== gameplay?.targetPending &&
								entityLod.distance( entity.gid ) > PROTECTED_ANIMATION_DISTANCE &&
								!gameplay?.casts.some( cast => cast.target === entity.gid )
						} ),
						blindable: blindableCharacter( entity, gameplay?.localGid ),
						blindableCompanion: blindableCompanion( entity, gameplay?.localGid ),
						groundItem: !!entity.groundItem,
						dungeonBlock: entity.dungeonBlock,
						previewClip: resource.clipFacts.names.has( armedIdle ) ? armedIdle : "stand",
						materialTint: carriedTint( last?.materialTint, appearance.materialTint ),
						pointLight: appearance.pointLight,
						...(appearance.boneRotation ? { boneRotation: appearance.boneRotation } : {}),
						modifierId: state.modifierId,
						bloodEffects: published.bloodEffects.get( resource.codename ),
						effectBaseScale: baseScale,
						heightFactor: published.heightFactors.get( resource.codename ),
						effectAnchor: published.effectAnchors.get( resource.codename ),
						pickable: !authorityDead || entity.gid === gameplay?.localGid,
						// 692680: a filtered pick (SHIFT, or a dead local player) takes a
						// dead player; dead monsters and companions stay out of it.
						pickWhenFiltered: authorityDead && entity.kind === "player",
						pickByMesh: entity.kind === "structure",
						height: published.heights.has( resource.codename ) ?
							published.heights.get( resource.codename )! *
							(state.actionHeight ?
								state.actionHeight.from +
								(state.actionHeight.to - state.actionHeight.from) *
									Math.min( 1, Math.max( 0, seconds - state.actionHeight.at ) ) :
								1) :
							undefined,
						mountedOn: seat,
						gid: entity.gid,
						model,
						pose: carriedPose( last?.pose, {
							regionId: renderPose.regionId,
							x: renderPose.x,
							y: renderPose.y,
							z: renderPose.z,
							yaw: characterHeadingYaw( renderPose.angle )
						} ),
						clip,
						layers: clock.layers,
						time: clock.time,
						clock: clock.clock,
						loop: looping,
						scale: Math.fround(
							baseScale * appearance.scale *
								(1 +
									((entity.petResolve?.untilMs ?? 0) > seconds * 1000 ?
										entity.petResolve!.stacks * .012 :
										0))
						)
					} )
				);
				if ( sampleActorDetails ) probe?.detailEnd( "actor-record" );
				record = stamp && { actor: next.get( entity.gid )!, stamp: { ...stamp } };
			}
			state.published = next.get( entity.gid );
			// The record's tail, the same after either record above: foot
			// contacts over the dispatched ranges, the emission holders, the
			// committed default wear and equipment particles.
			if ( actionMask & 0x200 ) {
				const actor = next.get( entity.gid )!;
				for ( let rowIndex2 = 0, rowList2 = dispatch; rowIndex2 < rowList2.length; rowIndex2++ ) {
					const row = rowList2[rowIndex2]!;
					for ( let rowIndex3 = 0, rowList3 = row.ranges; rowIndex3 < rowList3.length; rowIndex3++ ) {
						const [from, to] = rowList3[rowIndex3]!;
						for (
							let eventIndex = 0, eventList = motionMetadata( row.layer.clip )?.trackEvents ?? [];
							eventIndex < eventList.length;
							eventIndex++
						) {
							const event = eventList[eventIndex]!;
							if ( event.eventCode === 2 && event.cursorMs > from && event.cursorMs <= to ) {
								footContact(
									entity,
									actorQueryRows( next, [ actor ], clocks ),
									actor,
									nativePose,
									event.param0 !== 0,
									seconds
								);
							}
						}
					}
				}
			}
			if ( resource.animationParticles?.length ) {
				// The instance stepped in this advance (actorClock above): its
				// queue goes to the emission with the holder (AnimationHolder).
				animationHolders.push( {
					actor: next.get( entity.gid )!,
					sets: resource.animationParticles,
					notifies: resource.modifierBindings?.length ? state.modelAnimation?.notifies : undefined
				} );
			}
			if ( defaultWearCommit !== undefined ) state.defaultWear = { resource, keys: defaultWearCommit };
			if ( particleCommit !== undefined ) state.equipmentParticles = particleCommit;
			if ( state.equipmentParticles?.length ) {
				particleHolders.push( { actor: next.get( entity.gid )!, particles: state.equipmentParticles } );
			}
			return record;
		}
	};
}
