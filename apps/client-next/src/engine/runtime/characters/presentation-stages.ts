/*
===========================================================================

presentation-stages.ts - the orb and effect actors' stage

Split out of presentation-auxiliary.ts (moves only): the stage admits the
orb and effect actors into the frame within the shared actor room, keeps
their model animation holders and reports the effects that gave way.

===========================================================================
*/
import { actorClock, createRepublisher, type FrameClocks } from "@/engine/foundation/animation/actor-clock";
import type { CharacterActor } from "@/engine/contracts/character";
import type { EntityState } from "@/engine/contracts/world";
import type { Renderer } from "@/engine/contracts/runtime";
import { CHARACTER_ACTORS } from "@/engine/foundation/animation/character-budget";
import { effectDistanceSq, trimToEffectBudget } from "@/engine/foundation/animation/effect-room";
import { animationActivation, type AnimationActivation } from "@/engine/foundation/animation/animation-activation";
import { createModifierDelta } from "@/engine/foundation/rendering/modifier-delta";
import { createAnimationDispatch } from "@/engine/foundation/animation/animation-dispatch";
import {
	createModelAnimation,
	type ModelAnimationBinding,
	type ModelAnimationNotifies,
	type ModifierSelector
} from "@/engine/foundation/animation/model-animation";
import type { AnimationParticleSet, AnimationHolder } from "@/engine/foundation/animation/animation-emission";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";

/*
================
StageFrame
================
*/
export interface StageFrame {
	readonly poolEffects?: boolean;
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
export interface StageBindings {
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
createStagePresentation

The orb and effect actors' stage: admits them into the frame within the
shared actor room and keeps their model animation holders. republish
is the auxiliary presenter's, so a held stage copy is the same copy
its other children see.
================
*/
export function createStagePresentation( republish: ReturnType<typeof createRepublisher> ) {
	// The previous frame's effect actors' squared distances to the player,
	// ascending, for the shared actor room (presentStages); undefined with
	// no local player.
	let effectDistances: number[] | undefined;
	// Custom crowd path. Keep simultaneous casts in separate depth-sorted
	// batches. The assembly only borrows a partless model. Gids (and thus
	// animation, particle and sound ownership) never come from the pool.
	type Slot = { source: string; id: string; seen: number; };
	const byGid = new Map<number, Slot>(), occupied = new Set<string>();
	const cursors = new Map<string, number>();
	let serial = 0;

	function assignSlots( actors: readonly CharacterActor[] ) {
		serial++;
		cursors.clear();
		for ( let i = 0; i < actors.length; i++ ) {
			const actor = actors[i]!, held = byGid.get( actor.gid );
			if ( held && held.source === actor.model ) held.seen = serial;
		}
		for ( const gid of byGid.keys() ) {
			const held = byGid.get( gid )!;
			if ( held.seen === serial ) continue;
			occupied.delete( held.id );
			byGid.delete( gid );
		}
	}

	// Scheduling can change between consecutive publications, even twice
	// in one display frame when a late refresh follows a staged update.
	// Choose a storage policy at birth. A live cast keeps its assembly
	// until the source changes or the cast leaves, across either schedule.
	function slotOf( actor: CharacterActor, pool: boolean ) {
		const previous = byGid.get( actor.gid );
		if ( previous ) return previous.id;
		const source = actor.model;
		if ( !pool ) {
			const id = `effect:${actor.gid}:${source}`;
			byGid.set( actor.gid, { source, id, seen: serial } );
			return id;
		}
		let cursor = cursors.get( source ) ?? 0, id: string;
		do {
			id = `effect:slot-${cursor++}:${source}`;
		} while ( occupied.has( id ) );
		cursors.set( source, cursor );
		occupied.add( id );
		byGid.set( actor.gid, { source, id, seen: serial } );
		return id;
	}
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
	return {
		/*
	================
	presentStages

	Admits the orb and effect actors into the frame and counts, for the
	frame probe, the effects that gave way to either bound.
	================
	*/
		present( frame: StageFrame, bindings: StageBindings ) {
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
			const actors = [ ...orbActors, ...admitted ];
			assignSlots( actors );
			for ( const actor of actors ) {
				if ( next.size >= CHARACTER_ACTORS ) continue;
				const model = slotOf( actor, !!frame.poolEffects );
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
		reset
		================
		*/
		reset() {
			stageAnimations.clear();
			assignSlots( [] );
			effectDistances = undefined;
		},
		/*
		================
		effectDistances

		The shared actor room's effect distances, or undefined with no player.
		================
		*/
		effectDistances: () => effectDistances
	};
}
