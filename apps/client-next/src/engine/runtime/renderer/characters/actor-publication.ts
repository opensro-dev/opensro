/*
===========================================================================

actor-publication.ts - the published world and portrait actor lists

Owns the actor snapshots the presentation publishes (actor-snapshots.ts):
the world actors poses, picking and rendering read, and the portrait
copies the dolls draw. A publication reports whether either list's model
membership changed, which is what residency depends on.

===========================================================================
*/
import type { ActorClocks, CharacterActor, CharacterSlots } from "@/engine/contracts/character";
import { createActorSnapshots } from "./actor-snapshots";

/*
================
createActorPublication
================
*/
export function createActorPublication() {
	const snapshots = createActorSnapshots(), portraitSnapshots = createActorSnapshots();
	let actors: readonly CharacterActor[] = [], portraits: readonly CharacterActor[] = [];
	// Which producer path the world snapshots were adopted under: the two
	// keep different liveness bookkeeping (gid sets vs slot indices), so
	// adopting one after the other restarts both owners.
	let slotPath = false;
	return {
		snapshots,
		portraitSnapshots,
		actors: (): readonly CharacterActor[] => actors,
		portraits: (): readonly CharacterActor[] => portraits,
		/*
		================
		publish

		Takes the frame's actor lists; true when either list's models changed.
		================
		*/
		publish(
			value: readonly CharacterActor[],
			portraitActors: readonly CharacterActor[],
			clocks: ActorClocks | undefined
		): boolean {
			if ( slotPath ) {
				snapshots.reset();
				portraitSnapshots.reset();
				slotPath = false;
			}
			const portraitRevision = portraitSnapshots.modelRevision();
			portraits = portraitSnapshots.update( portraitActors, clocks );
			const portraitChanged = portraitSnapshots.modelRevision() !== portraitRevision;
			const revision = snapshots.modelRevision();
			actors = snapshots.update( value, clocks );
			return portraitChanged || snapshots.modelRevision() !== revision;
		},
		/*
		================
		publishSlots

		Takes the frame's slot publication (contracts/character.ts
		CharacterSlots) for the world actors; portraits keep the list path.
		True when either list's models changed.
		================
		*/
		publishSlots(
			value: CharacterSlots,
			portraitActors: readonly CharacterActor[]
		): boolean {
			if ( !slotPath ) {
				snapshots.reset();
				portraitSnapshots.reset();
				slotPath = true;
			}
			const portraitRevision = portraitSnapshots.modelRevision();
			portraits = portraitSnapshots.update( portraitActors, undefined );
			const portraitChanged = portraitSnapshots.modelRevision() !== portraitRevision;
			const revision = snapshots.modelRevision();
			actors = snapshots.updateSlots( value );
			return portraitChanged || snapshots.modelRevision() !== revision;
		},
		/*
		================
		takeDegradations

		Both snapshot owners' held-clock reports since the last take (#2407).
		================
		*/
		takeDegradations() {
			return [ ...snapshots.takeDegradations(), ...portraitSnapshots.takeDegradations() ];
		},
		/*
		================
		reset
		================
		*/
		reset() {
			snapshots.reset();
			portraitSnapshots.reset();
			portraits = [];
			actors = [];
			slotPath = false;
		}
	};
}

export type ActorPublication = ReturnType<typeof createActorPublication>;
