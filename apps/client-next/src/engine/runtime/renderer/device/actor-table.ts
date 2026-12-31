/*
===========================================================================

actor-table.ts - upload only changed GPU mesh placements

The table serves the instance cull shader. Skeleton ranges belong to
the animation pass. A placement never borrows a skeleton owner.

===========================================================================
*/
import { ACTOR_RECORD, type ActorSceneUpdate } from "@/engine/foundation/rendering/actor-scene-layout";
import { destroyNow, type Retire } from "./retirement";

// Bytes a float, and a record.
const FLOAT_BYTES = 4;
const RECORD_BYTES = ACTOR_RECORD * FLOAT_BYTES;
// Custom upload policy: trade a small run of unchanged slots for a single queue write.
const MERGE_GAP_SLOTS = 8;

/*
================
ActorTablePorts

The device and its retirement.
================
*/
export type ActorTablePorts = { device: GPUDevice; retire?: Retire; };

/*
================
createActorTable
================
*/
export function createActorTable( ports: ActorTablePorts ) {
	const device = ports.device, retire = ports.retire ?? destroyNow;
	let buffer: GPUBuffer | null = null, capacity = 0, generation = 0;
	let table: Float32Array | null = null;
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
	flush

	Bridge up to eight unchanged records (640 bytes) between writes.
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
			}
			if ( !grown && !scene.count ) return;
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
			table = null;
		}
	};
}

export type ActorTable = ReturnType<typeof createActorTable>;
