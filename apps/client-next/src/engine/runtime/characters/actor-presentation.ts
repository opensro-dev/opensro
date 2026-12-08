/*
===========================================================================

actor-presentation.ts - each selected entity becomes the actor the renderer draws

The per-actor phase of the character presentation frame: skill objects and
ground items, then for each character its resource, worn appearance and
dress, and the animation layers of death, posture, actions, locomotion, hits
and idles, with their sounds. It writes every actor into frame.next and
returns the particle and animation-emission holders the frame finishes with.

It owns no state that outlives a frame. characters.ts owns the maps and
services in ActorOwner and calls present once per frame, between the
presentation-state phase and finalization.

===========================================================================
*/
import type { AnimationParticleSet } from "@/engine/foundation/animation/animation-emission";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";
import type { CharacterActor } from "@/engine/contracts/character";
import { createActorAppearance } from "./actor-appearance";
import { createActorMotion } from "./actor-motion";
import { createPresentationView, keepShown } from "./presentation-view";
import type { ActorFrame, ActorOwner, ActorPass } from "./internal/presentation-contract";
import type { EntityState } from "@/engine/contracts/world";

/*
================
undroppedLoot

The selected entities without the drops still waiting on their monster's
death. The server publishes a victim's drops at its death transition
(CGObjMob_CreditKillerOnDeath 4C42F0), but the client holds that death until
the killing hit plays; the drops wait with it, unseen and unpickable, so the
item lands when the monster falls instead of before the last blow.
================
*/
export function undroppedLoot( selected: readonly EntityState[], pendingDeaths: ReadonlySet<number> ) {
	if ( !pendingDeaths.size ) return selected;
	return selected.filter( entity => !pendingDeaths.has( entity.groundItem?.dropperGid ?? 0 ) );
}

/*
================
createActorPresentation
================
*/
export function createActorPresentation( owner: ActorOwner ) {
	const actorAppearance = createActorAppearance( owner ), actorMotion = createActorMotion( owner );
	const view = createPresentationView();

	return {
		/*
		================
		present

		Runs each selected entity through appearance.resolve, then motion.present,
		under one per-entity catch that reports the failure and moves on.
		================
		*/
		present( frame: ActorFrame ) {
			const {
				appearances,
				output
			} = owner;
			const {
				active,
				entitiesByGid,
				gameplay,
				pendingDeaths
			} = frame;
			const selected = undroppedLoot( frame.selected, pendingDeaths );
			const appearanceActive = new Set( selected.map( entity => entity.gid ) );
			for ( const gid of appearances.keys() ) if ( !appearanceActive.has( gid ) ) appearances.delete( gid );
			const animationHolders: { actor: CharacterActor; sets: readonly AnimationParticleSet[]; }[] = [];
			const particleHolders: { actor: CharacterActor; particles: readonly ModelParticle[]; }[] = [];
			// Fortress clothing compares every player with the local one; look
			// it up once per frame (the index holds every row by its gid).
			const localEntity = gameplay ? entitiesByGid.get( gameplay.localGid ) : undefined;
			const pass: ActorPass = { animationHolders, particleHolders, localEntity, listening: false };
			const renderer = owner.renderer;
			view.begin(
				renderer.presentationView?.() ?? null,
				renderer.presentationCamera?.() ?? null,
				gameplay?.localGid,
				localEntity?.mountedOn
			);
			for ( const entity of selected ) {
				active.add( entity.gid );
				const tier = view.tier( entity );
				if ( tier === "asleep" && keepShown( owner.output, frame, entity.gid ) ) continue;
				pass.listening = tier === "listening" && owner.output.displayed.has( entity.gid );
				try {
					const appearance = actorAppearance.resolve( entity, frame, pass );
					if ( !appearance ) continue;
					actorMotion.present( entity, appearance, frame, pass );
				} catch ( error ) {
					output.failure = String( error );
					output.failureCause = error;
				}
				// Heard off view: advance stopped after the sound keys; the actor
				// last shown stands for it.
				if ( pass.listening ) keepShown( output, frame, entity.gid );
			}
			return { animationHolders, particleHolders };
		}
	};
}
