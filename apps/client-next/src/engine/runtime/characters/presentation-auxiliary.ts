/*
===========================================================================

presentation-auxiliary.ts - presentation-owned hair, rides, booths and avatar children

Children follow the committed body selection. Their ids and locomotion
survive frame publication, and retirement can borrow their current actors.

===========================================================================
*/
import {
	actorClock,
	createMontageLines,
	createRepublisher,
	playedLayer,
	type FrameClocks
} from "@/engine/foundation/animation/actor-clock";
import type { CharacterActor } from "@/engine/contracts/character";
import type { EntityState, WorldEvent } from "@/engine/contracts/world";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { Renderer } from "@/engine/contracts/runtime";
import type { DressCatalog } from "@/engine/foundation/animation/equipment-appearance";
import { CHARACTER_ACTORS } from "@/engine/foundation/animation/character-budget";
import { effectDistanceSq, trimToEffectBudget } from "@/engine/foundation/animation/effect-room";
import {
	changeLocomotion,
	locomotionLayers,
	type LocomotionBlend
} from "@/engine/foundation/animation/locomotion-blend";
import { movementGait } from "@/engine/foundation/gameplay/native-movement";
import { auxiliaryLocomotion, castAnimating } from "@/engine/foundation/animation/auxiliary-motion";
import { animationActivation, type AnimationActivation } from "@/engine/foundation/animation/animation-activation";
import { NO_CLOCK_END } from "@/engine/foundation/animation/gpu-pose-layers";
import { createModifierDelta } from "@/engine/foundation/rendering/modifier-delta";
import { createAnimationDispatch } from "@/engine/foundation/animation/animation-dispatch";
import {
	createModelAnimation,
	modelAnimationBindings,
	modelModifierSets,
	type ModelAnimationBinding,
	type ModelAnimationNotifies,
	type ModifierSelector
} from "@/engine/foundation/animation/model-animation";
import {
	modelAnimationParticles,
	type AnimationParticleSet,
	type AnimationHolder
} from "@/engine/foundation/animation/animation-emission";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";
import { modelAmbientParticles } from "@/engine/foundation/animation/model-emission";
import type { ItemPresentation, LinkedRide, Resource, SecondaryModel } from "./internal/catalogue-rows";
import type { Auxiliary } from "./internal/character-state";
import { compoundPart } from "@/engine/foundation/rendering/compound-part";
import { STALL_TITLE_MODE } from "@/engine/foundation/gameplay/interaction-approach";
import { effectProgramModel } from "@/engine/foundation/assets/effect-programs";

// The ride transform modes 8602C0 reads from ride+0x29D (EffectSyntax_RotationType
// table CCDB10: none = 0, RT_FIXED = 1, RT_DUMMY = 2).
const RIDER_ON_SADDLE = 0;
const RIDE_COPIES_RIDER = 2;
const CHINESE_BOOTH = "res/item/china/item/cj_store.bsr";
const EUROPEAN_BOOTH = "res/item/europe/item/euro_streetstall01.bsr";

/*
================
AuxiliaryChild

One auxiliary handle's actor id, locomotion and its own animation clocks.
================
*/
interface AuxiliaryChild {
	gid: number;
	model: string;
	motion: LocomotionBlend;
	readonly delta: ReturnType<typeof createModifierDelta>;
	readonly dispatch: ReturnType<typeof createAnimationDispatch>;
	readonly selection: ReturnType<typeof createModelAnimation>;
	// The published actor, kept while what it was built from holds; only
	// its clocks move (publishChild).
	kept?: { actor: CharacterActor; pose: CharacterActor["pose"]; tint: unknown; bone: string; clip: string; };
}

/*
================
publishChild

The auxiliary child's actor this frame. Its fields come from the owner's
pose and tint, the entry's bone and model, and the child's clip
(compoundPart); while those hold, the actor published last frame is
published again, and its time, layers and model animation travel in the
frame's clock table (actor-clock.ts), so the renderer copies only its
clocks. An owner that stands still is republished as the same object, so
its pose and tint keep their identity.
================
*/
function publishChild(
	child: AuxiliaryChild,
	part: { owner: CharacterActor; ownerGid: number; bone: string; seconds: number; },
	clock: { layers: CharacterActor["layers"]; modelAnimation: CharacterActor["modelAnimation"]; },
	clocks: FrameClocks
): CharacterActor {
	const { owner, ownerGid, bone, seconds } = part, clip = child.motion.clip, held = child.kept;
	const time = seconds - child.motion.started;
	const reusable = held !== undefined && held.pose === owner.pose && held.tint === owner.materialTint &&
		held.bone === bone && held.clip === clip && held.actor.model === child.model;
	if ( !reusable ) {
		const actor = Object.freeze( {
			...compoundPart( owner, ownerGid, bone ),
			shadowAttachment: true,
			gid: child.gid,
			model: child.model,
			clip,
			time,
			layers: clock.layers
		} );
		child.kept = { actor, pose: owner.pose, tint: owner.materialTint, bone, clip };
	}
	const actor = child.kept!.actor;
	// A child without its own animation has no model animation field at all.
	const { modelAnimation } = clock;
	clocks.set(
		actor,
		modelAnimation ? { time, layers: clock.layers, modelAnimation } : { time, layers: clock.layers }
	);
	return actor;
}

/*
================
AuxiliaryAnimation
================
*/
interface AuxiliaryAnimation {
	readonly sets: readonly AnimationParticleSet[];
	readonly paths: readonly string[];
	readonly bindings: readonly ModelAnimationBinding[];
	readonly selectors: readonly ModifierSelector[];
}

/*
================
auxiliaryAnimation

An auxiliary resource's animation-keyed particle sets, the clips its
states bind and the programs they need, as admitSecondaryModel reads
them for booths.
================
*/
function auxiliaryAnimation(
	entry: { particleModifiers?: unknown; animationBindings?: unknown; modifierSets?: unknown; }
): AuxiliaryAnimation {
	const sets = modelAnimationParticles( entry.particleModifiers );
	return {
		sets,
		paths: [ ...new Set( sets.flatMap( set => set.particles.map( p => effectProgramModel( p.effectPath ) ) ) ) ],
		bindings: modelAnimationBindings( entry.animationBindings ),
		selectors: modelModifierSets( entry.modifierSets )
	};
}

/*
================
BoothFrame
================
*/
interface BoothFrame {
	// The frame's off-view owners (presentation-view.ts) and the republish
	// of an actor last shown; absent in direct drives, where all are seen.
	readonly unseen?: ( gid: number ) => boolean;
	readonly keepShown?: ( gid: number ) => boolean;
	readonly entities: readonly EntityState[];
	readonly seconds: number;
	readonly next: Map<number, CharacterActor>;
	readonly animationHolders: AnimationHolder[];
	readonly particleHolders: { actor: CharacterActor; particles: readonly ModelParticle[]; }[];
	// The frame's clock table (actor-clock.ts): a held booth is republished
	// through it. Absent in direct test drives, which read the copies'
	// own fields as before.
	readonly clocks?: FrameClocks;
}

/*
================
BoothBindings
================
*/
interface BoothBindings {
	readonly boothModels: ReadonlyMap<string, SecondaryModel>;
	readonly items: Readonly<Record<string, ItemPresentation>>;
	readonly resources: {
		plan( paths: readonly string[] ): boolean;
		ready( path: string ): boolean;
		duration( path: string, clip: string ): number;
	};
	readonly renderer: Pick<Renderer, "setCharacterAssembly">;
}

/*
================
boothResourcePath

86A90E falls through to the race default only when the item lookup is null.
An existing item with no model does not silently substitute a default booth.
================
*/
function boothResourcePath( entity: EntityState, items: BoothBindings["items"] ): string | undefined {
	if ( (entity.titleId ?? 0) > 0 ) {
		const item = items[String( entity.titleId )];
		if ( item ) {
			const path = item.wornModelPath?.replaceAll( "\\", "/" ).toLowerCase();
			// Itemcommon names are relative to res; the NPC catalog keys full BSRs.
			return path ? (path.startsWith( "res/" ) ? path : "res/" + path) : undefined;
		}
	}
	return entity.countryByte9c === 0 ? CHINESE_BOOTH : entity.countryByte9c === 1 ? EUROPEAN_BOOTH : undefined;
}

/*
================
AuxiliaryFrame
================
*/
interface AuxiliaryFrame {
	// The frame's off-view owners (presentation-view.ts) and the republish
	// of an actor last shown; absent in direct drives, where all are seen.
	readonly unseen?: ( gid: number ) => boolean;
	readonly keepShown?: ( gid: number ) => boolean;
	readonly entities: readonly EntityState[];
	readonly seconds: number;
	readonly next: Map<number, CharacterActor>;
	readonly clocks: FrameClocks;
	readonly gameplay: GameplayState | null;
	readonly localMover: ( gid: number ) => boolean;
	// The owner's cast and its playing action layers: the wing stands only
	// while castAnimating holds, not for mere membership in gameplay.casts,
	// which outlives the animation.
	readonly castByActor: ReadonlyMap<number, { readonly cancelledAtMs?: number; }>;
	readonly actionLayersByActor: ReadonlyMap<number, readonly unknown[]>;
	readonly particleHolders: { actor: CharacterActor; particles: readonly ModelParticle[]; }[];
	readonly animationHolders: AnimationHolder[];
}

/*
================
AuxiliaryBindings
================
*/
interface AuxiliaryBindings {
	readonly resourceFor: ( entity: EntityState ) => Resource | undefined;
	readonly dress: DressCatalog;
	readonly resources: { ready( path: string ): boolean; duration( path: string, clip: string ): number; };
	readonly ridesByRider: ReadonlyMap<string, LinkedRide>;
	readonly riderModes: ReadonlyMap<string, number>;
	readonly committedAuxiliary: Map<number, readonly Auxiliary[]>;
}

/*
================
StageFrame
================
*/
interface StageFrame {
	readonly arenaLoot?: readonly EntityState[];
	readonly particleHolders?: { actor: CharacterActor; particles: readonly ModelParticle[]; }[];
	readonly orbActors: readonly CharacterActor[];
	readonly effectActors: readonly CharacterActor[];
	readonly next: Map<number, CharacterActor>;
	readonly seconds: number;
	readonly animationHolders: AnimationHolder[];
	// The local player's pose: past the actor room the nearest effects draw.
	readonly player: { readonly regionId: number; readonly x: number; readonly z: number; } | undefined;
	// The frame's clock table (actor-clock.ts), as in BoothFrame.
	readonly clocks?: FrameClocks;
}

/*
================
StageBindings
================
*/
interface StageBindings {
	readonly renderer: Pick<Renderer, "setCharacterAssembly">;
	readonly resources: { duration( path: string, clip: string ): number; };
	readonly effects: {
		animationModel( path: string ): {
			bindings: readonly ModelAnimationBinding[];
			selectors: readonly ModifierSelector[];
			particles: readonly AnimationParticleSet[];
		} | undefined;
		// The actors the effect owner drew and the effects its budget turned away.
		takeBudget(): { readonly actors: number; readonly gaveWay: number; };
	};
	// The frame probe, when a bench installed one.
	readonly probe: Pick<import("@/engine/contracts/runtime").RenderFrameProbe, "characterCount"> | undefined;
}

/*
================
keptUnseen

An off-view owner's child actor republished as last shown: no hair, ride,
wing or booth work for what the camera cannot see (owner 2026-12-08).
False when the owner is in view or the child was never shown.
================
*/
function keptUnseen(
	frame: Pick<AuxiliaryFrame, "unseen" | "keepShown">,
	owner: number,
	child: number | undefined
): boolean {
	if ( child === undefined || !frame.unseen?.( owner ) ) return false;
	return frame.keepShown?.( child ) === true;
}

/*
================
keptChildren

keptUnseen for every auxiliary child of an off-view owner.
================
*/
function keptChildren(
	frame: Pick<AuxiliaryFrame, "unseen" | "keepShown">,
	owner: number,
	children: ReadonlyMap<unknown, { readonly gid: number; }> | undefined
): boolean {
	if ( !children || !frame.unseen?.( owner ) ) return false;
	for ( const child of children.values() ) frame.keepShown?.( child.gid );
	return true;
}

/*
================
createAuxiliaryPresentation
================
*/
export function createAuxiliaryPresentation( allocateActor: () => number ) {
	// The booths' stand loops' lines, by installation (createMontageLines).
	const montageLine = createMontageLines();
	// The previous frame's effect actors' squared distances to the player,
	// ascending, for the shared actor room (presentStages); undefined with
	// no local player.
	let effectDistances: number[] | undefined;
	const booths = new Map<number, {
		gid: number;
		resource: SecondaryModel;
		started?: number;
		activation?: AnimationActivation;
		delta: ReturnType<typeof createModifierDelta>;
		dispatch: ReturnType<typeof createAnimationDispatch>;
		selection: ReturnType<typeof createModelAnimation>;
		// The published booth actor kept while the owner pose's values,
		// the start and the clip hold; only its clocks move (actor-clock.ts).
		kept?: {
			actor: CharacterActor;
			regionId: number;
			x: number;
			y: number;
			z: number;
			yaw: number;
			started: number;
			clip: string;
		};
	}>();
	const stageAnimations = new Map<
		number,
		{
			model: string;
			clip: string;
			activation: AnimationActivation;
			delta: ReturnType<typeof createModifierDelta>;
			dispatch: ReturnType<typeof createAnimationDispatch>;
			selection: ReturnType<typeof createModelAnimation>;
		}
	>();
	const hwanHairActors = new Map<number, { gid: number; started: number; }>();
	const linkedRides = new Map<number, number>();
	// This presenter's held copies (a rider on its saddle): the same copy
	// again while the mount holds (actor-clock.ts createRepublisher).
	const republish = createRepublisher();
	const auxiliaryActors = new Map<
		number,
		Map<number, AuxiliaryChild>
	>();
	// Each published auxiliary entry's ambient set, read once per entry.
	const auxiliaryParticles = new WeakMap<object, readonly ModelParticle[]>();
	// Each published auxiliary entry's animation-keyed sets, read once per entry.
	const auxiliaryAnimations = new WeakMap<object, AuxiliaryAnimation>();
	return {
		linkedRides,
		auxiliaryActors,
		/*
		================
		receiveBooths

		A close or despawn can be followed by a reopen/spawn before the next
		frame. Retire at the event boundary so reused gids cannot inherit it.
		================
		*/
		receiveBooths( events: readonly WorldEvent[] ) {
			for ( let eventIndex = 0, eventList = events; eventIndex < eventList.length; eventIndex++ ) {
				const event = eventList[eventIndex]!;
				if ( event.kind === "reset" ) booths.clear();
				else if ( event.kind === "despawn" ) booths.delete( event.gid );
				else if (
					event.kind === "spawn" ||
					event.kind === "state" && event.entity.appearanceState?.[6] !== STALL_TITLE_MODE
				) {
					booths.delete( event.entity.gid );
				}
			}
		},
		/*
		================
		presentBooths

		The separate CCObjAnimation is cached until close (86A880). It never
		borrows the character's stall posture clip or animation clock.
		================
		*/
		presentBooths( frame: BoothFrame, bindings: BoothBindings ) {
			const { entities, seconds, next, animationHolders, particleHolders, clocks } = frame;
			const { boothModels, items, resources, renderer } = bindings;
			const alive = new Set<number>();
			for ( let entityIndex = 0, entityList = entities; entityIndex < entityList.length; entityIndex++ ) {
				const entity = entityList[entityIndex]!;
				if (
					(entity.kind !== "player" && entity.kind !== "local-player") ||
					entity.appearanceState?.[6] !== STALL_TITLE_MODE
				) continue;
				alive.add( entity.gid );
				const owner = next.get( entity.gid );
				if ( !owner || keptUnseen( frame, entity.gid, booths.get( entity.gid )?.gid ) ) continue;
				let state = booths.get( entity.gid );
				if ( !state ) {
					const path = boothResourcePath( entity, items ),
						resource = path ? boothModels.get( path ) : undefined;
					if ( !resource ) continue;
					state = {
						gid: allocateActor(),
						resource,
						delta: createModifierDelta(),
						dispatch: createAnimationDispatch(),
						selection: createModelAnimation()
					};
					booths.set( entity.gid, state );
				}
				const resource = state.resource;
				const paths = [
					resource.glb,
					...(resource.animationParticlePaths ?? []),
					...(resource.ambientParticles ?? []).map( particle => effectProgramModel( particle.effectPath ) )
				];
				// Start only after the model and particle programs are resident, so
				// admission cannot consume a time-zero animation modifier key.
				const ready = paths.map( path => resources.ready( path ) ).every( Boolean );
				if ( !ready || !resources.plan( paths ) || next.size >= CHARACTER_ACTORS ) continue;
				if ( state.started === undefined ) {
					state.started = seconds;
					state.activation = animationActivation( seconds );
				}
				const clip = resource.clips.includes( "stand" ) ? "stand" : "";
				const layers: NonNullable<CharacterActor["layers"]> = clip ?
					// The stand loop runs on the render clock: one line from its start.
					[ playedLayer(
						{ clip, loop: true, lane: "timed", activation: state.activation },
						montageLine( state.activation!, {
							started: state.started,
							hold: 0,
							rate: 1,
							end: NO_CLOCK_END,
							blendIn: 0,
							outAt: Infinity,
							blendOut: 0
						}, seconds ),
						seconds
					) ] :
					[];
				const dispatch = state.dispatch.step(
					layers,
					state.delta( seconds ),
					name =>
						resource.animationStates?.[name]?.durationMs ??
							Math.trunc( resources.duration( resource.glb, name ) * 1000 )
				);
				const model = `booth:${state.gid}:${resource.glb}`;
				renderer.setCharacterAssembly( model, resource.glb, [] );
				const modelAnimation = state.selection.step(
					dispatch,
					resource.modifierBindings ?? [],
					resource.modifierSelectors ?? []
				);
				// 86AB90 copies the body's complete geometry matrix. Root attachment
				// retains its scale; the renderer also inherits current body alpha.
				let actor: CharacterActor;
				if ( !clocks ) {
					actor = {
						gid: state.gid,
						model,
						pose: owner.pose,
						clip,
						time: seconds - state.started,
						loop: true,
						layers,
						scale: 1,
						pickable: false,
						attachment: { gid: entity.gid, bone: "", root: true, offset: [ 0, 0, 0 ] },
						modelAnimation
					};
				} else {
					// While the owner pose's values, the start and the clip
					// hold, only the booth's clocks move: the kept actor is
					// published again, its clock in the frame's table.
					const pose = owner.pose,
						held = state.kept,
						reusable = held !== undefined &&
							held.regionId === pose.regionId && held.x === pose.x &&
							held.y === pose.y && held.z === pose.z && held.yaw === pose.yaw &&
							held.started === state.started && held.clip === clip;
					const built: CharacterActor = {
						gid: state.gid,
						model,
						pose,
						clip,
						time: 0,
						loop: true,
						layers,
						scale: 1,
						pickable: false,
						attachment: { gid: entity.gid, bone: "", root: true, offset: [ 0, 0, 0 ] },
						modelAnimation
					};
					const kept = reusable && held ? held : {
						regionId: pose.regionId,
						x: pose.x,
						y: pose.y,
						z: pose.z,
						yaw: pose.yaw,
						started: state.started,
						clip,
						actor: Object.freeze( built )
					};
					if ( !reusable ) state.kept = kept;
					clocks.set( kept.actor, { time: seconds - state.started, layers, modelAnimation } );
					actor = kept.actor;
				}
				next.set( actor.gid, actor );
				if ( resource.ambientParticles?.length ) {
					particleHolders.push( { actor, particles: resource.ambientParticles } );
				}
				if ( resource.animationParticles?.length ) {
					animationHolders.push( {
						actor,
						sets: resource.animationParticles,
						notifies: state.selection.notifies
					} );
				}
			}
			for ( const gid of booths.keys() ) if ( !alive.has( gid ) ) booths.delete( gid );
		},
		/*
		================
		presentStages

		Admits the orb and effect actors into the frame and counts, for the
		frame probe, the effects that gave way to either bound.
		================
		*/
		presentStages( frame: StageFrame, bindings: StageBindings ) {
			const { orbActors, effectActors, next, seconds, animationHolders, player, clocks } = frame;
			const { renderer, resources, effects, probe } = bindings;
			// Port-only, not native (owner 2026-11-21: the default, no row): the
			// shared actor room; next frame's selection ranks these effects with
			// the characters (character-selection.ts).
			effectDistances = player ?
				effectActors.map( actor => effectDistanceSq( actor.pose, player ) ).filter( Number.isFinite )
					.sort( ( a, b ) => a - b ) :
				undefined;
			const stageAlive = new Set<number>();
			// Port-only arena: accumulated loot must not consume every combat-effect slot.
			const needed = next.size + orbActors.length + effectActors.length - CHARACTER_ACTORS;
			if ( needed > 0 && player && frame.arenaLoot?.length ) {
				const loot = frame.arenaLoot.filter( entity => next.has( entity.gid ) ).sort( ( a, b ) =>
					effectDistanceSq( b, player ) - effectDistanceSq( a, player ) || b.gid - a.gid
				);
				for ( let i = 0; i < Math.min( needed, loot.length ); i++ ) next.delete( loot[i]!.gid );
				for ( const holders of [ animationHolders, frame.particleHolders ?? [] ] ) {
					for ( let i = holders.length - 1; i >= 0; i-- ) {
						if ( !next.has( holders[i]!.actor.gid ) ) holders.splice( i, 1 );
					}
				}
			}
			// The original draws every decoration (85C020 appends to an
			// unbounded list); the port's renderer holds CHARACTER_ACTORS in
			// all. When the effects outnumber the room left, the nearest draw
			// instead of the first listed: the same number drop, never more.
			const room = CHARACTER_ACTORS - next.size - orbActors.length;
			let admitted = effectActors, gaveWay = 0;
			if ( effectActors.length > room ) {
				const nearest = [ ...effectActors ];
				gaveWay = trimToEffectBudget( nearest, room, player );
				admitted = nearest;
			}
			for ( const actor of [ ...orbActors, ...admitted ] ) {
				if ( next.size >= CHARACTER_ACTORS ) continue;
				const model = `effect:${actor.gid}:${actor.model}`;
				renderer.setCharacterAssembly( model, actor.model, [] );
				const metadata = effects.animationModel( actor.model );
				// A kept source's clocks ride in the frame's table; the
				// stage is built and dispatched from them (actor-clock.ts).
				const resolved = clocks ? actorClock( actor, clocks ) : actor;
				let modelAnimation: CharacterActor["modelAnimation"];
				let notifies: ModelAnimationNotifies | undefined;
				if ( metadata?.bindings.length ) {
					stageAlive.add( actor.gid );
					let holder = stageAnimations.get( actor.gid );
					if ( !holder || holder.model !== actor.model ) {
						holder = {
							model: actor.model,
							clip: actor.clip,
							activation: animationActivation( seconds ),
							delta: createModifierDelta(),
							dispatch: createAnimationDispatch(),
							selection: createModelAnimation()
						};
						stageAnimations.set( actor.gid, holder );
					}
					if ( holder.clip !== actor.clip ) {
						holder.clip = actor.clip;
						holder.activation = animationActivation( seconds );
					}
					const layers = resolved.layers ??
						[ {
							clip: actor.clip,
							time: resolved.time,
							weight: 1,
							loop: actor.loop,
							lane: actor.loop ? "timed" as const : "event" as const,
							activation: holder.activation
						} ];
					const dispatch = holder.dispatch.step(
						layers,
						holder.delta( seconds ),
						clip => Math.trunc( resources.duration( actor.model, clip ) * 1000 )
					);
					modelAnimation = holder.selection.step( dispatch, metadata.bindings, metadata.selectors );
					notifies = holder.selection.notifies;
				}
				if ( !clocks ) {
					next.set( actor.gid, { ...actor, model, modelAnimation, effectEntity: true } );
				} else {
					// The stage copy is kept while its source holds: the
					// same copy is published again, carrying this frame's
					// source clocks and model animation in the table. Its
					// time is the source's, so the source's line is its line
					// too (actor-clock.ts createTimeEntries).
					const stageActor = republish( actor, { model, effectEntity: true }, clocks );
					clocks.set( stageActor, {
						time: resolved.time,
						clock: resolved.clock,
						layers: resolved.layers,
						modelAnimation
					} );
					next.set( actor.gid, stageActor );
				}
				if ( metadata?.particles.length ) {
					animationHolders.push( { actor: next.get( actor.gid )!, sets: metadata.particles, notifies } );
				}
			}
			for ( const gid of stageAnimations.keys() ) if ( !stageAlive.has( gid ) ) stageAnimations.delete( gid );
			// The benches' evidence of which bound, if either, a scene meets.
			const budget = effects.takeBudget();
			probe?.characterCount( "effect-actors", budget.actors );
			probe?.characterCount( "effect-budget-gave-way", budget.gaveWay );
			probe?.characterCount( "effect-actor-room-gave-way", gaveWay );
		},
		/*
		================
		resetStages
		================
		*/
		resetStages() {
			stageAnimations.clear();
			booths.clear();
			effectDistances = undefined;
		},
		/*
		================
		effectDistances

		The shared actor room's effect distances, or undefined with no player.
		================
		*/
		effectDistances: () => effectDistances,
		/*
		================
		step
		================
		*/
		step( frame: AuxiliaryFrame, bindings: AuxiliaryBindings ) {
			const {
				entities,
				seconds,
				next,
				clocks,
				gameplay,
				localMover,
				castByActor,
				actionLayersByActor,
				particleHolders,
				animationHolders
			} = frame;
			const { resourceFor, dress, resources, ridesByRider, riderModes, committedAuxiliary } = bindings;
			const hairOwners = new Set<number>();
			for ( let entityIndex2 = 0, entityList2 = entities; entityIndex2 < entityList2.length; entityIndex2++ ) {
				const entity = entityList2[entityIndex2]!;
				if ( entity.appearanceState?.[2] !== 1 ) continue;
				if ( keptUnseen( frame, entity.gid, hwanHairActors.get( entity.gid )?.gid ) ) {
					hairOwners.add( entity.gid );
					continue;
				}
				const resource = resourceFor( entity ), owner = next.get( entity.gid );
				if ( !resource?.codename.startsWith( "CHAR_CH_" ) || !owner ) continue;
				const hair = dress.hwan?.[resource.codename.includes( "_MAN_" ) ? "CH_M" : "CH_W"];
				if ( !hair || !resources.ready( hair.glb ) ) continue;
				hairOwners.add( entity.gid );
				let state = hwanHairActors.get( entity.gid );
				if ( !state ) {
					state = { gid: allocateActor(), started: seconds };
					hwanHairActors.set( entity.gid, state );
				}
				// AB5870 cancels the parent bind rotation and keeps its sampled position.
				// A missing hair marker retains the renderer's existing parent fallback.
				next.set( state.gid, {
					...compoundPart( owner, entity.gid, hair.bone ),
					shadowAttachment: true,
					gid: state.gid,
					model: hair.glb,
					clip: hair.clip,
					time: seconds - state.started
				} );
			}
			for ( const gid of hwanHairActors.keys() ) if ( !hairOwners.has( gid ) ) hwanHairActors.delete( gid );
			// CICMonster_DeserializeSpawnPacket (861B00): a characterInfo ride BSR
			// becomes a second entity linked as the rider's ride (+0x2A0), its
			// transform mode (+0x29D) copied from the rider's Ride Type. Every motion
			// the rider plays is forwarded to it (CICharactor_PlayAnimationByMotionId
			// 85ED80; CCObjCharacter_PlayAnimationWithFallback keeps a missing clip on
			// "stand"), and it leaves with the rider (CICharactor_DespawnWithFade
			// 855B00). CICUser_SubmitBodyRideAndAttachments (8602C0) composes them:
			// mode 0 seats the rider on the ride's animated "saddle", mode 2 copies the
			// rider's world matrix onto the ride, mode 1 (RT_FIXED) links neither. The
			// ride carries no scale of its own (861B00 never calls SetModelScale on it).
			const rideOwners = new Set<number>();
			for ( let entityIndex3 = 0, entityList3 = entities; entityIndex3 < entityList3.length; entityIndex3++ ) {
				const entity = entityList3[entityIndex3]!;
				if ( keptUnseen( frame, entity.gid, linkedRides.get( entity.gid ) ) ) {
					rideOwners.add( entity.gid );
					continue;
				}
				const resource = resourceFor( entity ), owner = next.get( entity.gid );
				const ride = resource ? ridesByRider.get( resource.codename ) : undefined;
				if ( !owner || !ride || !resources.ready( ride.glb ) || next.size >= CHARACTER_ACTORS ) continue;
				rideOwners.add( entity.gid );
				let gid = linkedRides.get( entity.gid );
				if ( gid === undefined ) {
					gid = allocateActor();
					linkedRides.set( entity.gid, gid );
				}
				const mode = riderModes.get( resource!.codename ) ?? 0, clock = actorClock( owner, clocks );
				const motion = ( clip: string ) => ride.clips.includes( clip ) ? clip : "stand";
				next.set( gid, {
					gid,
					model: ride.glb,
					pose: owner.pose,
					clip: motion( owner.clip ),
					layers: clock.layers?.map( layer => ({ ...layer, clip: motion( layer.clip ) }) ),
					time: clock.time,
					clock: clock.clock,
					loop: owner.loop,
					scale: 1,
					opacity: owner.opacity,
					height: owner.height,
					// World_PickEntityAtScreenPoint (692680): a ride answers with its rider.
					pickable: owner.pickable,
					pickOwner: entity.gid,
					...(mode === RIDE_COPIES_RIDER ?
						{ attachment: { gid: entity.gid, bone: "", root: true, offset: [ 0, 0, 0 ] as const } } :
						{})
				} );
				if ( mode === RIDER_ON_SADDLE ) {
					next.set( entity.gid, republish( owner, { mountedOn: gid }, clocks ) );
				}
			}
			for ( const gid of linkedRides.keys() ) if ( !rideOwners.has( gid ) ) linkedRides.delete( gid );
			// 8E9DD0 / 8EA7A0: auxiliary resource is the item's second animated
			// handle. Its lifetime follows the COMMITTED body selection, including
			// cold replacement fallback, not the newest unready inventory plan.
			for ( let entityIndex4 = 0, entityList4 = entities; entityIndex4 < entityList4.length; entityIndex4++ ) {
				const entity = entityList4[entityIndex4]!;
				const owner = next.get( entity.gid );
				if ( !owner || keptChildren( frame, entity.gid, auxiliaryActors.get( entity.gid ) ) ) continue;
				const entries = committedAuxiliary.get( entity.gid ) ?? [];
				if ( !entries.length ) {
					auxiliaryActors.delete( entity.gid );
					continue;
				}
				let children = auxiliaryActors.get( entity.gid );
				if ( !children ) {
					children = new Map();
					auxiliaryActors.set( entity.gid, children );
				}
				const alive = new Set<number>();
				let moving = (localMover( entity.gid ) ? gameplay!.moving : entity.moving) ?? false;
				const requested = auxiliaryLocomotion( {
					mounted: entity.mountedOn !== undefined,
					dead: entity.appearanceState?.[0] === 2,
					casting: castAnimating(
						castByActor.get( entity.gid ),
						actionLayersByActor.get( entity.gid )?.length ?? 0
					),
					moving,
					gait: movementGait( entity.movementMode )
				} );
				for ( let rowIndex = 0, rowList = entries; rowIndex < rowList.length; rowIndex++ ) {
					const { id, entry } = rowList[rowIndex]!;
					alive.add( id );
					let child = children.get( id );
					if ( !child || child.model !== entry.glb ) {
						child = {
							gid: allocateActor(),
							model: entry.glb,
							motion: { ...changeLocomotion( undefined, "stand", true, seconds, "stand" ), enter: 0 },
							delta: createModifierDelta(),
							dispatch: createAnimationDispatch(),
							selection: createModelAnimation()
						};
						children.set( id, child );
					}
					// 8E8340 retains the existing track on a missing lookup. Wing
					// BSRs have state 0 and 7, but no fabricated walk animation.
					if ( entry.clips.includes( requested ) && child.motion.clip !== requested ) {
						child.motion = {
							...changeLocomotion( child.motion, requested, true, seconds, requested ),
							enter: 0
						};
					}
					const layers = locomotionLayers( child.motion, seconds );
					if ( next.size >= CHARACTER_ACTORS ) continue;
					let animation = auxiliaryAnimations.get( entry );
					if ( !animation ) {
						animation = auxiliaryAnimation( entry );
						auxiliaryAnimations.set( entry, animation );
					}
					// The resource's kind-1 sets fire on its own animation states
					// (the fairy wings' state 0 and 7 programs). Like a booth, its
					// dispatch starts only once the programs are resident, so
					// admission cannot consume a time-zero key.
					const animated = animation.sets.length > 0 &&
						animation.paths.every( path => resources.ready( path ) );
					const modelAnimation = animated ?
						child.selection.step(
							child.dispatch.step(
								layers,
								child.delta( seconds ),
								name => Math.trunc( resources.duration( entry.glb, name ) * 1000 )
							),
							animation.bindings,
							animation.selectors
						) :
						undefined;
					// Auxiliary BSR skeletons use the same AB5870 attach-root frame as Hwan hair.
					const actor = publishChild(
						child,
						{ owner, ownerGid: entity.gid, bone: entry.bone, seconds },
						{ layers, modelAnimation },
						clocks
					);
					next.set( child.gid, actor );
					// The resource's own ambient set rides its animated bones
					// (the EU shoulder crystals' glow).
					let particles = auxiliaryParticles.get( entry );
					if ( !particles ) {
						particles = modelAmbientParticles( entry.particleModifiers );
						auxiliaryParticles.set( entry, particles );
					}
					if ( particles.length ) particleHolders.push( { actor, particles } );
					if ( animated ) {
						animationHolders.push( { actor, sets: animation.sets, notifies: child.selection.notifies } );
					}
				}
				for ( const id of children.keys() ) if ( !alive.has( id ) ) children.delete( id );
			}
			for ( const gid of committedAuxiliary.keys() ) {
				if ( !next.has( gid ) ) {
					committedAuxiliary.delete( gid );
					auxiliaryActors.delete( gid );
				}
			}
			for ( const gid of auxiliaryActors.keys() ) if ( !next.has( gid ) ) auxiliaryActors.delete( gid );
		},
		/*
		================
		resetHair

		The caller retains the original reset order between independent owners.
		================
		*/
		resetHair() {
			hwanHairActors.clear();
		},
		/*
		================
		resetChildren

		Drop every character's auxiliary children. linkedRides is not cleared
		here: no teardown ever cleared it.
		================
		*/
		resetChildren() {
			auxiliaryActors.clear();
		}
	};
}
