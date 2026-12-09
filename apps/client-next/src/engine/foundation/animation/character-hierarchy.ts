/*
===========================================================================

character-hierarchy.ts - parent chains of drawn character actors

A character actor hangs from another through an attachment (a bone of a
parent actor) or a mount (the vehicle it rides). The chains are rebuilt only
when that topology changes; ordinary frames replace the actor values in
place. A missing attachment parent hides the attachment, a missing mount
leaves the rider standing alone.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";

/*
================
createCharacterHierarchy

Frame values change continuously; parent links change only with actor
topology.
================
*/
export function createCharacterHierarchy() {
	const byGid = new Map<number, CharacterActor>(), parents = new Map<number, number | undefined>();
	let chains = new Map<number, CharacterActor[]>(), rebuilds = 0, valid = false;
	return {
		update( actors: readonly CharacterActor[] ) {
			let changed = !valid || actors.length !== byGid.size;
			for ( let actorIndex = 0, actorList = actors; actorIndex < actorList.length; actorIndex++ ) {
				const actor = actorList[actorIndex]!;
				const parent = actor.attachment?.gid ?? actor.mountedOn;
				if ( !byGid.has( actor.gid ) || parents.get( actor.gid ) !== parent ) changed = true;
			}
			// Retire records at the topology boundary. Ordinary frames only replace values.
			if ( changed ) {
				byGid.clear();
				parents.clear();
			}
			for ( let actorIndex2 = 0, actorList2 = actors; actorIndex2 < actorList2.length; actorIndex2++ ) {
				const actor = actorList2[actorIndex2]!;
				byGid.set( actor.gid, actor );
				parents.set( actor.gid, actor.attachment?.gid ?? actor.mountedOn );
			}
			if ( changed ) {
				valid = false;
				const next = new Map<number, CharacterActor[]>();
				for ( let actorIndex3 = 0, actorList3 = actors; actorIndex3 < actorList3.length; actorIndex3++ ) {
					const actor = actorList3[actorIndex3]!;
					const chain: CharacterActor[] = [];
					for ( let current: CharacterActor | undefined = actor; current; ) {
						if ( chain.some( row => row.gid === current!.gid ) || chain.length >= 8 ) {
							parents.clear();
							throw Error( "Cyclic or excessive character attachment" );
						}
						chain.push( current );
						const parent = parents.get( current.gid );
						if ( parent === undefined ) break;
						// A missing attachment parent hides the attachment; a missing mount leaves
						// the rider standing on its own (it rides nothing until the mount spawns).
						const mounted = current.attachment === undefined;
						current = byGid.get( parent );
						if ( !current ) {
							if ( !mounted ) chain.length = 0;
							break;
						}
					}
					next.set( actor.gid, chain );
				}
				chains = next;
				rebuilds++;
				valid = true;
			} else {
				for ( const chain of chains.values() ) {
					for ( let i = 0; i < chain.length; i++ ) chain[i] = byGid.get( chain[i]!.gid )!;
				}
			}
			return { byGid, chains };
		},
		stats: () => ({ rebuilds }),
		reset() {
			byGid.clear();
			parents.clear();
			chains.clear();
			valid = false;
		}
	};
}
