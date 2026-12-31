/*
===========================================================================

actor-scene.ts - stable placements for GPU-culled meshes

Only mapSlots can acquire a slot. Particles, portraits and unrelated
placements never create records. A mesh keeps its slot while its actor
is in the hierarchy, including frames that reuse the previous draw.
An actor leaving the hierarchy frees its slot before the next mapping.
Every slot is overwritten on acquisition, even after a release and
reuse in the same frame. Nothing on the device follows a retired slot.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import {
	ACTOR_RECORD,
	ACTOR_JOB,
	NO_ACTOR_SLOT,
	type ActorSceneUpdate
} from "@/engine/foundation/rendering/actor-scene-layout";

const INITIAL_SLOTS = 64;
const MATRIX_FLOATS = 16;

/*
================
createActorScene
================
*/
export function createActorScene() {
	const slots = new Map<number, number>(), free: number[] = [];
	let cache: Map<number, Float32Array> | undefined;
	let capacity = INITIAL_SLOTS, top = 0;
	let table = new Float32Array( capacity * ACTOR_RECORD );
	let changed = new Int32Array( capacity ), dirty = new Uint8Array( capacity ), count = 0;
	let uploadAll = false;

	/*
	================
	admit
	================
	*/
	function admit( gid: number ): number {
		if ( !free.length && top === capacity ) {
			capacity *= 2;
			const larger = new Float32Array( capacity * ACTOR_RECORD );
			larger.set( table );
			table = larger;
			dirty = new Uint8Array( capacity );
			changed = new Int32Array( capacity );
			uploadAll = true;
		}
		const slot = free.pop() ?? top++;
		slots.set( gid, slot );
		return slot;
	}

	/*
	================
	place

	Compare the actual shader inputs. A changed socket job number has
	the same meaning as any other nonnegative job.
	================
	*/
	function place( slot: number, matrix: Float32Array, job: number, fresh: boolean ) {
		const at = slot * ACTOR_RECORD;
		const socket = job < 0 ? -1 : 0;
		if ( !fresh && table[at + ACTOR_JOB] === socket ) {
			if ( socket >= 0 ) return;
			let i = 0;
			while ( i < MATRIX_FLOATS && table[at + i] === matrix[i] ) i++;
			if ( i === MATRIX_FLOATS ) return;
		}
		table.set( matrix, at );
		table[at + ACTOR_JOB] = socket;
		if ( !dirty[slot] && !uploadAll ) {
			dirty[slot] = 1;
			changed[count++] = slot;
		}
	}

	return {
		sync( byGid: ReadonlyMap<number, CharacterActor>, transforms: Map<number, Float32Array> ) {
			cache = transforms;
			slots.forEach( ( slot, gid ) => {
				if ( byGid.has( gid ) ) return;
				slots.delete( gid );
				free.push( slot );
			} );
		},
		// A retained mesh may skip mapSlots. Update its placement when
		// another consumer resolves the same actor in the world cache.
		placed( transforms: Map<number, Float32Array>, actor: CharacterActor, matrix: Float32Array, job: number ) {
			if ( transforms !== cache ) return;
			const slot = slots.get( actor.gid );
			if ( slot !== undefined ) place( slot, matrix, job, false );
		},
		slotFor( gid: number, transforms: Map<number, Float32Array>, job: number ): number {
			if ( transforms !== cache ) return NO_ACTOR_SLOT;
			const matrix = transforms.get( gid );
			if ( !matrix ) return NO_ACTOR_SLOT;
			const previous = slots.get( gid );
			if ( previous !== undefined ) return previous;
			const slot = admit( gid );
			place( slot, matrix, job, true );
			return slot;
		},
		update(): ActorSceneUpdate {
			if ( uploadAll ) {
				count = top;
				for ( let i = 0; i < top; i++ ) changed[i] = i;
				uploadAll = false;
			}
			const update = { table, capacity, count, slots: changed };
			count = 0;
			dirty.fill( 0 );
			return update;
		},
		invalidate() {
			uploadAll = true;
		},
		stats: () => ({ actors: slots.size, capacity, free: free.length })
	};
}

export type ActorScene = ReturnType<typeof createActorScene>;
