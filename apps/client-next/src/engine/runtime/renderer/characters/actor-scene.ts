/*
===========================================================================

actor-scene.ts - the drawn actors' persistent records, at stable slots

The one scene of the character renderer (foundation/rendering/
actor-scene-layout.ts): every drawn actor holds a slot, and its record
holds what each GPU subsystem needs of it. Nothing else keeps a table of
actors for the GPU, and no subsystem walks the actors for itself:

- sync, once a frame from the frame's actor hierarchy, admits new actors
  (a free slot, a new generation), frees the slots of actors gone, and
  keeps each actor's identity (flags, parent slot);
- the owner that produces a value writes it where it already has it: the
  placement and its socket job (actor-transforms.ts), the skeleton's
  sample and revision (character-rows.ts), cloth (character-draws.ts),
  emitters (character-emitters.ts), the batch row (character-draws.ts);
- a write that changes nothing marks nothing, so update lists only the
  slots this frame changed, with the components that changed, and the
  device uploads those alone (device/actor-table.ts).

Writes outside the frame's placement cache (socket and matrix queries
compose into caches of their own) do not reach the scene.

===========================================================================
*/

import type { CharacterActor } from "@/engine/contracts/character";
import {
	ACTOR_BATCH_DRAWS,
	ACTOR_BATCH_ROW,
	ACTOR_BATCH_ROWS,
	ACTOR_BONE_BASE,
	ACTOR_CHANGED_ANIMATION,
	ACTOR_CHANGED_ATTACHMENT,
	ACTOR_CHANGED_CLOTH,
	ACTOR_CHANGED_EMITTER,
	ACTOR_CHANGED_IDENTITY,
	ACTOR_CHANGED_INSTANCES,
	ACTOR_CHANGED_SKELETON,
	ACTOR_CHANGED_WORLD,
	ACTOR_CLOTH,
	ACTOR_CLOTH_PRIMITIVES,
	ACTOR_DEPTH,
	ACTOR_EMITTER,
	ACTOR_EMITTER_REGION,
	ACTOR_FLAG_ATTACHED,
	ACTOR_FLAG_EFFECT,
	ACTOR_FLAG_RIDER,
	ACTOR_FLAGS,
	ACTOR_GENERATION,
	ACTOR_GENERATION_LIMIT,
	ACTOR_GPU_SAMPLED,
	ACTOR_JOB,
	ACTOR_LOD,
	ACTOR_PARENT,
	ACTOR_PARENT_GENERATION,
	ACTOR_POSE_REVISION,
	ACTOR_RECORD,
	ACTOR_SLOT,
	ACTOR_SLOT_LIMIT,
	ACTOR_SOCKET_NODE,
	ACTOR_TIME,
	ACTOR_VISIBILITY,
	ACTOR_VISIBLE_CULLED,
	ACTOR_WORLD,
	actorHandle,
	NO_ACTOR_SLOT,
	type ActorSceneUpdate
} from "@/engine/foundation/rendering/actor-scene-layout";

// The first slot capacity; the table doubles past it.
const INITIAL_SLOTS = 256;
const GROWTH = 2;
// A 4x4 matrix's floats.
const MATRIX_FLOATS = 16;
// Every component: a slot new to the device, or a grown table.
const ALL_CHANGED = 0xff;
// A slot that holds no actor.
const NO_GID = -1;
// Attachment links followed for a depth (actor-transforms.ts allows 8).
const MAX_DEPTH = 8;

/*
================
ActorInstances

An actor's render instance: its row of its batch, the batch's rows, the
batch's primitive draws, and its ACTOR_VISIBLE_* state.
================
*/
export type ActorInstances = { row: number; rows: number; draws: number; visibility: number; };

/*
================
ActorAnimation

An actor's skeletal sample this frame: its owner (the pose, the key the
GPU skeletal pass evaluates it by; null for a CPU pose), the pose
revision, whether the GPU sampled it, its level-of-detail fraction and
its clock.
================
*/
export type ActorAnimation = { owner: object | null; revision: number; sampled: boolean; lod: number; time: number; };

/*
================
createActorScene
================
*/
export function createActorScene() {
	let capacity = INITIAL_SLOTS, top = 0, grown = false;
	let table = new Float32Array( capacity * ACTOR_RECORD );
	let gids = new Float64Array( capacity ).fill( NO_GID );
	let generations = new Float64Array( capacity );
	let masks = new Uint16Array( capacity );
	// The frame each slot was last instanced in; one not instanced this
	// frame is culled (update).
	let instancedIn = new Uint32Array( capacity );
	let frame = 0;
	const slots = new Map<number, number>(), free: number[] = [];
	// Each slot's skeletal sample owner, for the device's bone range.
	const owners: (object | null)[] = [];
	// This frame's changed slots, in first-change order, and the update.
	let changedSlots = new Int32Array( INITIAL_SLOTS ), changedMasks = new Uint16Array( INITIAL_SLOTS );
	let changedCount = 0;
	const changedOwners: (object | null)[] = [];
	const published: { -readonly [K in keyof ActorSceneUpdate]: ActorSceneUpdate[K]; } = {
		table,
		capacity,
		count: 0,
		slots: changedSlots,
		changed: changedMasks,
		skeletons: changedOwners
	};
	// The frame's placement cache: only its writes reach the scene.
	let frameCache: Map<number, Float32Array> | null = null;
	let byGidNow: ReadonlyMap<number, CharacterActor> | null = null;

	/*
	================
	mark
	================
	*/
	function mark( slot: number, bits: number ) {
		if ( !masks[slot] ) reserveChanged( slot );
		masks[slot]! |= bits;
	}

	/*
	================
	reserveChanged

	slot joins this frame's changed list.
	================
	*/
	function reserveChanged( slot: number ) {
		if ( changedCount === changedSlots.length ) {
			const slotsNext = new Int32Array( changedSlots.length * GROWTH );
			slotsNext.set( changedSlots );
			changedSlots = slotsNext;
			changedMasks = new Uint16Array( slotsNext.length );
		}
		changedSlots[changedCount++] = slot;
	}

	/*
	================
	write

	Word at of slot's record becomes value; marks bits when it changed.
	================
	*/
	function write( slot: number, at: number, value: number, bits: number ) {
		const word = slot * ACTOR_RECORD + at;
		if ( table[word] === value ) return;
		table[word] = value;
		mark( slot, bits );
	}

	/*
	================
	grow

	Doubles every per-slot array; the device takes the whole table again.
	================
	*/
	function grow() {
		capacity *= GROWTH;
		const next = new Float32Array( capacity * ACTOR_RECORD );
		next.set( table );
		table = next;
		gids = copied( gids, new Float64Array( capacity ).fill( NO_GID ) );
		generations = copied( generations, new Float64Array( capacity ) );
		masks = copied( masks, new Uint16Array( capacity ) );
		instancedIn = copied( instancedIn, new Uint32Array( capacity ) ) as Uint32Array<ArrayBuffer>;
		grown = true;
	}

	/*
	================
	admit

	A slot for gid: a freed one (its generation moves on) or a new one.
	================
	*/
	function admit( gid: number ): number {
		if ( !free.length && top === capacity ) grow();
		const slot = free.pop() ?? top++;
		if ( slot >= ACTOR_SLOT_LIMIT ) throw Error( "Actor scene slot limit exceeded" );
		gids[slot] = gid;
		generations[slot] = (generations[slot]! + 1) % ACTOR_GENERATION_LIMIT;
		slots.set( gid, slot );
		table.fill( 0, slot * ACTOR_RECORD, (slot + 1) * ACTOR_RECORD );
		table[slot * ACTOR_RECORD + ACTOR_SLOT] = slot;
		table[slot * ACTOR_RECORD + ACTOR_GENERATION] = generations[slot]!;
		table[slot * ACTOR_RECORD + ACTOR_JOB] = NO_ACTOR_SLOT;
		table[slot * ACTOR_RECORD + ACTOR_BONE_BASE] = NO_ACTOR_SLOT;
		table[slot * ACTOR_RECORD + ACTOR_SOCKET_NODE] = NO_ACTOR_SLOT;
		owners[slot] = null;
		mark( slot, ALL_CHANGED );
		return slot;
	}

	/*
	================
	retire

	Frees gid's slot: its record empties (slot NO_ACTOR_SLOT), and the
	device clears it.
	================
	*/
	function retire( gid: number, slot: number ) {
		slots.delete( gid );
		gids[slot] = NO_GID;
		owners[slot] = null;
		table.fill( 0, slot * ACTOR_RECORD, (slot + 1) * ACTOR_RECORD );
		table[slot * ACTOR_RECORD + ACTOR_SLOT] = NO_ACTOR_SLOT;
		table[slot * ACTOR_RECORD + ACTOR_GENERATION] = generations[slot]!;
		free.push( slot );
		mark( slot, ALL_CHANGED );
	}

	/*
	================
	identify

	actor's flags and parent slot (the holder it is attached to, or the
	mount it rides), from this frame's hierarchy.
	================
	*/
	function identify( actor: CharacterActor, slot: number ) {
		const parentGid = actor.attachment?.gid ?? actor.mountedOn;
		const parent = parentGid === undefined ? undefined : slots.get( parentGid );
		const flags = (actor.attachment ? ACTOR_FLAG_ATTACHED : 0) |
			(!actor.attachment && actor.mountedOn !== undefined ? ACTOR_FLAG_RIDER : 0) |
			(actor.effectBasis || actor.effectRotation ? ACTOR_FLAG_EFFECT : 0);
		write( slot, ACTOR_FLAGS, flags, ACTOR_CHANGED_IDENTITY );
		write( slot, ACTOR_PARENT, parent ?? NO_ACTOR_SLOT, ACTOR_CHANGED_IDENTITY );
		write( slot, ACTOR_PARENT_GENERATION, parent === undefined ? 0 : generations[parent]!, ACTOR_CHANGED_IDENTITY );
		write( slot, ACTOR_DEPTH, depthOf( actor, byGidNow! ), ACTOR_CHANGED_ATTACHMENT );
	}

	/*
	================
	depthOf

	Links from actor to the root of its attachment or mount chain.
	================
	*/
	function depthOf( actor: CharacterActor, byGid: ReadonlyMap<number, CharacterActor> ): number {
		let depth = 0, at: CharacterActor | undefined = actor;
		while ( depth < MAX_DEPTH ) {
			const parent: number | undefined = at.attachment?.gid ?? at.mountedOn;
			at = parent === undefined ? undefined : byGid.get( parent );
			if ( !at ) return depth;
			depth++;
		}
		return depth;
	}

	/*
	================
	cullUninstanced

	Slots drawn before and not instanced this frame become culled.
	================
	*/
	function cullUninstanced() {
		for ( let slot = 0; slot < top; slot++ ) {
			if ( gids[slot] === NO_GID || instancedIn[slot] === frame ) continue;
			write( slot, ACTOR_VISIBILITY, ACTOR_VISIBLE_CULLED, ACTOR_CHANGED_INSTANCES );
		}
	}

	/*
	================
	slotOf

	gid's slot in the frame's cache, or NO_ACTOR_SLOT.
	================
	*/
	function slotOf( gid: number, cache?: Map<number, Float32Array> ): number {
		if ( cache !== undefined && cache !== frameCache ) return NO_ACTOR_SLOT;
		return slots.get( gid ) ?? NO_ACTOR_SLOT;
	}

	return {
		/*
		================
		sync

		The frame's one pass over its actors: admits, retires and identifies,
		and names the frame's placement cache.
		================
		*/
		sync( byGid: ReadonlyMap<number, CharacterActor>, cache: Map<number, Float32Array> ) {
			frameCache = cache;
			byGidNow = byGid;
			frame = (frame + 1) >>> 0;
			// Avoid an entry tuple per actor. Admit everyone before resolving
			// attachments, including parents published after their children.
			slots.forEach( ( slot, gid ) => {
				if ( !byGid.has( gid ) ) retire( gid, slot );
			} );
			byGid.forEach( ( _, gid ) => {
				if ( !slots.has( gid ) ) admit( gid );
			} );
			byGid.forEach( ( actor, gid ) => identify( actor, slots.get( gid )! ) );
		},
		slotOf,
		/*
		================
		handleOf

		gid's slot and generation as one number (actorHandle), or -1.
		================
		*/
		handleOf( gid: number ): number {
			const slot = slots.get( gid );
			return slot === undefined ? NO_ACTOR_SLOT : actorHandle( slot, generations[slot]! );
		},
		/*
		================
		placed

		actor's placement this frame and its socket job (-1: none), from the
		frame's cache alone.
		================
		*/
		placed( cache: Map<number, Float32Array>, actor: CharacterActor, matrix: Float32Array, job: number ) {
			const slot = slotOf( actor.gid, cache );
			if ( slot === NO_ACTOR_SLOT ) return;
			for ( let n = 0; n < MATRIX_FLOATS; n++ ) write( slot, ACTOR_WORLD + n, matrix[n]!, ACTOR_CHANGED_WORLD );
			write( slot, ACTOR_JOB, job, ACTOR_CHANGED_ATTACHMENT );
		},
		/*
		================
		attached

		actor's socket on its holder this frame: the holder's node (-1: its
		root).
		================
		*/
		attached( cache: Map<number, Float32Array>, actor: CharacterActor, node: number ) {
			const slot = slotOf( actor.gid, cache );
			if ( slot === NO_ACTOR_SLOT ) return;
			write( slot, ACTOR_SOCKET_NODE, node, ACTOR_CHANGED_ATTACHMENT );
		},
		/*
		================
		animated

		gid's skeletal sample this frame (ActorAnimation). A new owner asks
		the device for its bone range again.
		================
		*/
		animated( gid: number, animation: ActorAnimation ) {
			const slot = slots.get( gid );
			if ( slot === undefined ) return;
			if ( owners[slot] !== animation.owner ) {
				owners[slot] = animation.owner;
				mark( slot, ACTOR_CHANGED_SKELETON );
			}
			write( slot, ACTOR_POSE_REVISION, animation.revision, ACTOR_CHANGED_ANIMATION );
			write( slot, ACTOR_GPU_SAMPLED, animation.sampled ? 1 : 0, ACTOR_CHANGED_SKELETON );
			write( slot, ACTOR_LOD, animation.lod, ACTOR_CHANGED_ANIMATION );
			write( slot, ACTOR_TIME, animation.time, ACTOR_CHANGED_ANIMATION );
		},
		/*
		================
		clothed

		gid's cloth: whether it steps on the GPU, and its cloth primitives.
		================
		*/
		clothed( gid: number, gpu: boolean, primitives: number ) {
			const slot = slots.get( gid );
			if ( slot === undefined ) return;
			write( slot, ACTOR_CLOTH, gpu ? 1 : 0, ACTOR_CHANGED_CLOTH );
			write( slot, ACTOR_CLOTH_PRIMITIVES, primitives, ACTOR_CHANGED_CLOTH );
		},
		/*
		================
		emitting

		gid emits particles, its births recorded in region.
		================
		*/
		emitting( gid: number, region: number ) {
			const slot = slots.get( gid );
			if ( slot === undefined ) return;
			write( slot, ACTOR_EMITTER, 1, ACTOR_CHANGED_EMITTER );
			write( slot, ACTOR_EMITTER_REGION, region, ACTOR_CHANGED_EMITTER );
		},
		/*
		================
		instanced

		gid's render instance (ActorInstances).
		================
		*/
		instanced( gid: number, instances: ActorInstances ) {
			const slot = slots.get( gid );
			if ( slot === undefined ) return;
			instancedIn[slot] = frame;
			write( slot, ACTOR_BATCH_ROW, instances.row, ACTOR_CHANGED_INSTANCES );
			write( slot, ACTOR_BATCH_ROWS, instances.rows, ACTOR_CHANGED_INSTANCES );
			write( slot, ACTOR_BATCH_DRAWS, instances.draws, ACTOR_CHANGED_INSTANCES );
			write( slot, ACTOR_VISIBILITY, instances.visibility, ACTOR_CHANGED_INSTANCES );
		},
		/*
		================
		update

		This frame's changes (ActorSceneUpdate), then a clean slate. A grown
		table lists every live slot.
		================
		*/
		update(): ActorSceneUpdate {
			cullUninstanced();
			for ( let slot = 0; grown && slot < top; slot++ ) if ( gids[slot] !== NO_GID ) mark( slot, ALL_CHANGED );
			grown = false;
			changedOwners.length = changedCount;
			for ( let i = 0; i < changedCount; i++ ) {
				const slot = changedSlots[i]!;
				changedMasks[i] = masks[slot]!;
				changedOwners[i] = owners[slot] ?? null;
				masks[slot] = 0;
			}
			published.table = table;
			published.capacity = capacity;
			published.count = changedCount;
			published.slots = changedSlots;
			published.changed = changedMasks;
			changedCount = 0;
			return published;
		},
		/*
		================
		invalidate

		The device mirror is gone: the next update holds every live slot.
		================
		*/
		invalidate() {
			grown = true;
		},
		stats: () => ({ actors: slots.size, capacity, free: free.length })
	};
}

/*
================
copied

to with from's values at its start.
================
*/
function copied<T extends Float64Array | Uint16Array | Uint32Array>( from: T, to: T ): T {
	to.set( from );
	return to;
}

export type ActorScene = ReturnType<typeof createActorScene>;
