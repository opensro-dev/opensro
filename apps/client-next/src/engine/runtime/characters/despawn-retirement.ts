/*
===========================================================================

despawn-retirement.ts - despawned characters and their fading copies

A despawn turns the character into a fading copy (its particles, animation
and children) under a fresh actor id; the copies fade out over
FADE_SECONDS. A gid whose despawn removes the body at once
(EntityState.vanishes) leaves no copy. characters.ts runs retire once per
frame before selection; presentation-finalize.ts presentDisappearing draws
the copies. The code is the retireDespawned body it replaced.

===========================================================================
*/
import { clocked } from "@/engine/foundation/animation/actor-clock";
import type { createModelEmission } from "@/engine/foundation/animation/model-emission";
import type { EntityState } from "@/engine/contracts/world";
import type { CharacterPresentationState, PresentationDisappear } from "./internal/character-state";
import type { PresentationOutput } from "./internal/presentation-contract";

// How long a fading copy lasts.
const FADE_SECONDS = 1.5;

/*
================
RetirementPorts

The presenter's owners the retirement reads and clears. avatarOverrides,
committedAuxiliary and auxiliaryActors forget a retired gid.
================
*/
export interface RetirementPorts {
	output: Pick<PresentationOutput, "displayed" | "displayedClocks">;
	states: Map<number, CharacterPresentationState>;
	allocateActor: () => number;
	modelEmission: Pick<ReturnType<typeof createModelEmission>, "transfer">;
	auxiliaryActors: Map<number, Map<string, { gid: number; }>>;
	avatarOverrides: Pick<Map<number, unknown>, "delete">;
	committedAuxiliary: Pick<Map<number, unknown>, "delete">;
}

/*
================
createDespawnRetirement
================
*/
export function createDespawnRetirement( ports: RetirementPorts ) {
	const output = ports.output, states = ports.states, allocateActor = ports.allocateActor;
	const retiring = new Set<number>();
	// Gids whose despawn removes the body at once (EntityState.vanishes):
	// CIGIDObject_Despawn's 0 s branch (0x852848) for MOB_AUTOMOB.
	const vanishing = new Set<number>();
	const disappearing = new Map<number, PresentationDisappear>();

	/*
	================
	fadingChildren

	The retired gid's attached children, re-attached to its copy, at the
	clocks they were last drawn with.
	================
	*/
	function fadingChildren( gid: number, id: number ) {
		const children = [ ...(ports.auxiliaryActors.get( gid )?.values() ?? []) ].flatMap( child => {
			const actor = output.displayed.get( child.gid );
			return actor ? [ clocked( actor, output.displayedClocks ) ] : [];
		} );
		return children.map( child => ({ ...child, attachment: { ...child.attachment!, gid: id } }) );
	}

	/*
	================
	fadeOut

	Turns one despawned gid into a fading copy under a fresh actor id. A
	gid that respawned before its copy faded keeps the copy on the old
	material owner and hands the new body a fresh one (#2438).
	================
	*/
	function fadeOut( gid: number, seconds: number, entities: readonly EntityState[] ) {
		const shown = vanishing.has( gid ) ? undefined : output.displayed.get( gid );
		// The copy fades on from the clocks it was last drawn with.
		const actor = shown && clocked( shown, output.displayedClocks );
		if ( !actor ) return;
		const id = allocateActor(), state = states.get( gid );
		const respawned = !!state && entities.some( entity => entity.gid === gid );
		if ( respawned ) state.modifierId = allocateActor();
		const animation = state?.modifierResource && state.dispatch && state.modelAnimation ?
			{
				resource: state.modifierResource,
				dispatch: state.dispatch,
				selection: state.modelAnimation
			} :
			undefined;
		// The copy keeps the old key cursor and selection too: one cursor
		// stepped by two bodies in a frame advanced twice and rewrote the
		// ranges the other had published (#6049). The new body's advance
		// makes its own (actor-advance.ts ??=).
		if ( respawned && animation ) {
			state.dispatch = undefined;
			state.modelAnimation = undefined;
		}
		disappearing.set( id, {
			actor: {
				...actor,
				layers: state?.modifierLayers ?? actor.layers,
				gid: id,
				mountedOn: undefined,
				attachment: undefined,
				pickable: false
			},
			started: seconds,
			particles: ports.modelEmission.transfer( gid, id ),
			animation,
			children: fadingChildren( gid, id )
		} );
	}

	return {
		disappearing: disappearing as ReadonlyMap<number, PresentationDisappear>,
		/*
		================
		retire

		Fades every gid despawned since the last frame, forgets them, and
		drops fading copies older than FADE_SECONDS.
		================
		*/
		retire( seconds: number, entities: readonly EntityState[] ) {
			for ( const gid of retiring ) fadeOut( gid, seconds, entities );
			for ( const gid of retiring ) {
				ports.avatarOverrides.delete( gid );
				ports.committedAuxiliary.delete( gid );
				ports.auxiliaryActors.delete( gid );
				vanishing.delete( gid );
			}
			retiring.clear();
			for ( const [id, row] of disappearing ) {
				if ( seconds - row.started >= FADE_SECONDS ) disappearing.delete( id );
			}
		},
		/*
		================
		despawn
		================
		*/
		despawn( gid: number ) {
			retiring.add( gid );
		},
		/*
		================
		vanishes

		A spawn or state row's vanishes flag, kept until the gid retires.
		================
		*/
		vanishes( gid: number, value: boolean | undefined ) {
			if ( value ) vanishing.add( gid );
			else vanishing.delete( gid );
		},
		/*
		================
		reset
		================
		*/
		reset() {
			retiring.clear();
			vanishing.clear();
			disappearing.clear();
		}
	};
}
