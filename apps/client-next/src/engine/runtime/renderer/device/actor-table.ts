/*
===========================================================================

actor-table.ts - the device's mirror of the persistent actor records

One storage buffer of ACTOR_RECORD floats a slot (foundation/rendering/
actor-scene-layout.ts), the GPU side of the character renderer's one scene
(characters/actor-scene.ts). Each frame it takes the scene's update and
writes only the slots that changed, in runs of adjacent slots; a grown
scene grows the buffer, and the whole table goes up once.

The skeleton words (ACTOR_BONE_*) are the device's: a slot's skeletal
sample owner resolves to its bone range here (skeletal-samples.ts view),
and a range taken or given back with no CPU change (skeletal-samples.ts
takeMoved) rewrites the slots of its owner. Every GPU subsystem that needs
an actor binds this buffer and reads a slot: none keeps its own table.

===========================================================================
*/

import {
	ACTOR_BONE_ARENA,
	ACTOR_BONE_BASE,
	ACTOR_BONE_GENERATION,
	ACTOR_BONE_NODES,
	ACTOR_CHANGED_SKELETON,
	ACTOR_GPU_SAMPLED,
	ACTOR_RECORD,
	NO_ACTOR_SLOT,
	type ActorSceneUpdate
} from "@/engine/foundation/rendering/actor-scene-layout";
import type { SkeletonView } from "./skeletal-samples";
import { destroyNow, type Retire } from "./retirement";

// Bytes a float, and a record.
const FLOAT_BYTES = 4;
const RECORD_BYTES = ACTOR_RECORD * FLOAT_BYTES;
// Custom upload policy: trade a small run of unchanged slots for a single queue write.
const MERGE_GAP_SLOTS = 8;

/*
================
ActorTablePorts

The device and its retirement, and the skeletal samples' bone lookup:
view (an owner's newest evaluated range) and moved (owners whose range
changed since the last call).
================
*/
export type ActorTablePorts = {
	device: GPUDevice;
	retire?: Retire;
	view: ( owner: object ) => SkeletonView | null;
	moved: () => readonly object[];
};

/*
================
createActorTable
================
*/
export function createActorTable( ports: ActorTablePorts ) {
	const device = ports.device, retire = ports.retire ?? destroyNow;
	let buffer: GPUBuffer | null = null, capacity = 0, generation = 0;
	// The scene's table and each slot's skeleton owner, kept for moves.
	let table: Float32Array | null = null;
	const owners: (object | null)[] = [], slotsOf = new Map<object, Set<number>>();
	// The slots this upload writes, in ascending order.
	let dirty = new Uint8Array( 0 );

	/*
	================
	ensure

	A buffer of capacity records; a new one takes the whole table.
	================
	*/
	function ensure( slots: number ): boolean {
		if ( buffer && slots <= capacity ) return false;
		if ( buffer ) retire( buffer );
		capacity = slots;
		buffer = device.createBuffer( {
			label: "actor-table",
			size: capacity * RECORD_BYTES,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
		} );
		dirty = new Uint8Array( capacity );
		generation++;
		return true;
	}

	/*
	================
	own

	slot's skeleton owner becomes owner. An owner left with no slot leaves
	slotsOf: the key is the actor's pose evaluator, and every monster that
	ever left the frame kept its pose, skeleton and samples alive through
	an empty set (live 12-07, about 100 MB a minute while hunting).
	================
	*/
	function own( slot: number, owner: object | null ) {
		const before = owners[slot] ?? null;
		if ( before === owner ) return;
		if ( before ) disown( before, slot );
		owners[slot] = owner;
		if ( !owner ) return;
		let set = slotsOf.get( owner );
		if ( !set ) slotsOf.set( owner, set = new Set() );
		set.add( slot );
	}

	/*
	================
	disown

	owner gives up slot; an owner with no slot left is forgotten.
	================
	*/
	function disown( owner: object, slot: number ) {
		const set = slotsOf.get( owner );
		if ( !set ) return;
		set.delete( slot );
		if ( !set.size ) slotsOf.delete( owner );
	}

	/*
	================
	resolve

	slot's bone words from its owner's newest range (none: NO_ACTOR_SLOT).
	================
	*/
	function resolve( slot: number ) {
		const at = slot * ACTOR_RECORD, owner = owners[slot];
		const view = owner && table![at + ACTOR_GPU_SAMPLED] ? ports.view( owner ) : null;
		table![at + ACTOR_BONE_BASE] = view ? view.base : NO_ACTOR_SLOT;
		table![at + ACTOR_BONE_GENERATION] = view ? view.generation : 0;
		table![at + ACTOR_BONE_NODES] = view ? view.nodes : 0;
		table![at + ACTOR_BONE_ARENA] = view ? view.arena : 0;
		dirty[slot] = 1;
	}

	/*
	================
	resolveMoved

	Rewrites the bone words of every slot whose owner's range moved.
	================
	*/
	function resolveMoved() {
		for ( const owner of ports.moved() ) {
			for ( const slot of slotsOf.get( owner ) ?? [] ) resolve( slot );
		}
	}

	/*
	================
	flush

	Bridge up to eight unchanged records (1,280 bytes) between writes.
	The CPU owns the whole table, including clean records inside a run.
	================
	*/
	function flush() {
		let start = -1, end = 0;
		for ( let slot = 0; slot < capacity; slot++ ) {
			if ( !dirty[slot] ) continue;
			if ( start >= 0 && slot - end > MERGE_GAP_SLOTS ) {
				writeRun( start, end );
				start = -1;
			}
			if ( start < 0 ) start = slot;
			end = slot + 1;
		}
		if ( start >= 0 ) writeRun( start, end );
	}

	/*
	================
	writeRun
	================
	*/
	function writeRun( from: number, to: number ) {
		const words = (to - from) * ACTOR_RECORD;
		device.queue.writeBuffer(
			buffer!,
			from * RECORD_BYTES,
			table as Float32Array<ArrayBuffer>,
			from * ACTOR_RECORD,
			words
		);
		dirty.fill( 0, from, to );
	}

	return {
		/*
		================
		update

		Takes the scene's changes for this frame (ActorSceneUpdate).
		================
		*/
		update( scene: ActorSceneUpdate ) {
			table = scene.table;
			const grown = ensure( scene.capacity );
			for ( let i = 0; i < scene.count; i++ ) {
				const slot = scene.slots[i]!;
				dirty[slot] = 1;
				own( slot, scene.skeletons[i] ?? null );
				if ( scene.changed[i]! & ACTOR_CHANGED_SKELETON ) resolve( slot );
			}
			resolveMoved();
			if ( grown ) dirty.fill( 1 );
			flush();
		},
		buffer: () => buffer,
		generation: () => generation,
		capacity: () => capacity,
		/*
		================
		dispose
		================
		*/
		dispose() {
			buffer?.destroy();
			buffer = null;
			capacity = 0;
			owners.length = 0;
			slotsOf.clear();
		}
	};
}

export type ActorTable = ReturnType<typeof createActorTable>;
