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
	const byGid = new Map<number, CharacterActor>(), chains = new Map<number, CharacterActor[]>();
	const links = new Map<number, { parent: number | undefined; attached: boolean; seen: number; }>();
	let rebuilds = 0, valid = false, generation = 0;
	return {
		update( actors: readonly CharacterActor[] ) {
			generation++;
			let changed = !valid || actors.length !== byGid.size;
			for ( let i = 0; i < actors.length; i++ ) {
				const actor = actors[i]!, gid = actor.gid;
				const parent = actor.attachment?.gid ?? actor.mountedOn;
				const attached = actor.attachment !== undefined;
				const link = links.get( gid );
				if ( !link ) {
					links.set( gid, { parent, attached, seen: generation } );
					changed = true;
				} else {
					if ( link.parent !== parent || link.attached !== attached ) changed = true;
					link.parent = parent;
					link.attached = attached;
					link.seen = generation;
				}
				byGid.set( gid, actor );
			}
			// A temporary effect joining or leaving must not rebuild the
			// lookup tables and allocate a chain for every unrelated root.
			if ( changed ) {
				for ( const gid of links.keys() ) {
					if ( links.get( gid )!.seen === generation ) continue;
					links.delete( gid );
					byGid.delete( gid );
					chains.delete( gid );
				}
			}
			if ( changed ) {
				valid = false;
				for ( let actorIndex3 = 0, actorList3 = actors; actorIndex3 < actorList3.length; actorIndex3++ ) {
					const actor = actorList3[actorIndex3]!;
					let chain = chains.get( actor.gid );
					if ( !chain ) {
						chain = [];
						chains.set( actor.gid, chain );
					}
					if ( links.get( actor.gid )!.parent === undefined ) {
						chain[0] = actor;
						if ( chain.length > 1 ) chain.length = 1;
						continue;
					}
					chain.length = 0;
					for ( let current: CharacterActor | undefined = actor; current; ) {
						let cycle = false;
						for ( let i = 0; i < chain.length; i++ ) {
							if ( chain[i]!.gid === current.gid ) cycle = true;
						}
						if ( cycle || chain.length >= 8 ) {
							throw Error( "Cyclic or excessive character attachment" );
						}
						chain.push( current );
						const parent = links.get( current.gid )!.parent;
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
				}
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
			links.clear();
			chains.clear();
			valid = false;
		}
	};
}
