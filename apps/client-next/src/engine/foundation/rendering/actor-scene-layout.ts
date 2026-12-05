/*
===========================================================================

actor-scene-layout.ts - the shared persistent actor contract

One record a drawn character actor, at a stable slot, is the one scene
every GPU subsystem reads: placement, attachment, skeleton, animation,
cloth, emitter and render instances are fields of the same record, not
databases of their own. The character renderer owns the records
(characters/actor-scene.ts) and the device mirrors them in one storage
buffer (device/actor-table.ts); a subsystem names an actor by its slot and
checks the generation, and updates reach the GPU incrementally (only the
slots a frame changed).

Slots and generations: an actor keeps its slot while it is drawn; a slot
freed and taken again carries a new generation, so a reference to the old
actor (a job, a render instance, a GPU table row) can be told apart. A
handle packs both for CPU maps (actorHandle).

The record is ACTOR_RECORD floats (ten vec4s), every index a whole float a
shader reads as is: no word holds bits a float cannot hold exactly.

===========================================================================
*/

// Floats a record, and its vec4s.
export const ACTOR_RECORD = 40;
export const ACTOR_RECORD_VEC4S = ACTOR_RECORD / 4;

// Placement: the actor's world matrix this frame, origin-relative, as the
// CPU composed it (an attached actor's is replaced on the GPU by its job's
// composed world, ACTOR_JOB).
export const ACTOR_WORLD = 0;
// Identity: the slot, its generation, ACTOR_FLAG_* and the slot of the
// actor this one is attached to or rides (-1 for none).
export const ACTOR_SLOT = 16;
export const ACTOR_GENERATION = 17;
export const ACTOR_FLAGS = 18;
export const ACTOR_PARENT = 19;
// Attachment: the holder's socket node (-1: the holder's root), this
// frame's socket job (-1: none, the CPU placement stands), the parent's
// generation when attached, and the attachment depth.
export const ACTOR_SOCKET_NODE = 20;
export const ACTOR_JOB = 21;
export const ACTOR_PARENT_GENERATION = 22;
export const ACTOR_DEPTH = 23;
// Skeleton: the skeletal sample's first bone in the bone arena (-1: none,
// a CPU pose), that range's generation, its node count and the arena's
// generation (device/skeletal-samples.ts SkeletonView). The device writes
// these: a range moves without any CPU change (a catalog extension).
export const ACTOR_BONE_BASE = 24;
export const ACTOR_BONE_GENERATION = 25;
export const ACTOR_BONE_NODES = 26;
export const ACTOR_BONE_ARENA = 27;
// Animation: the pose revision its skeleton holds, 1 when the GPU samples
// it, the level-of-detail fraction and the actor's clock.
export const ACTOR_POSE_REVISION = 28;
export const ACTOR_GPU_SAMPLED = 29;
export const ACTOR_LOD = 30;
export const ACTOR_TIME = 31;
// Cloth and emitter: 1 when a cloth primitive steps on the GPU, its cloth
// primitive count, 1 when the actor emits particles, and the region its
// births are recorded in.
export const ACTOR_CLOTH = 32;
export const ACTOR_CLOTH_PRIMITIVES = 33;
export const ACTOR_EMITTER = 34;
export const ACTOR_EMITTER_REGION = 35;
// Render instances: the actor's row in its batch (every primitive draw of
// the batch draws the row's instance), the batch's rows, its first
// primitive draw count and the visibility (ACTOR_VISIBLE_*).
export const ACTOR_BATCH_ROW = 36;
export const ACTOR_BATCH_ROWS = 37;
export const ACTOR_BATCH_DRAWS = 38;
export const ACTOR_VISIBILITY = 39;

// ACTOR_FLAGS: attached to a holder's socket, riding a mount, an effect
// actor (no body), drawn in a portrait view.
export const ACTOR_FLAG_ATTACHED = 1;
export const ACTOR_FLAG_RIDER = 2;
export const ACTOR_FLAG_EFFECT = 4;
export const ACTOR_FLAG_PREVIEW = 8;
// ACTOR_VISIBILITY: drawn this frame, culled, held but not drawn.
export const ACTOR_VISIBLE_DRAWN = 1;
export const ACTOR_VISIBLE_CULLED = 2;
export const ACTOR_VISIBLE_HELD = 3;

// The components a frame can change: one bit each, so an update names what
// changed in a slot and a consumer skips what it does not read.
export const ACTOR_CHANGED_IDENTITY = 1;
export const ACTOR_CHANGED_WORLD = 2;
export const ACTOR_CHANGED_ATTACHMENT = 4;
export const ACTOR_CHANGED_SKELETON = 8;
export const ACTOR_CHANGED_ANIMATION = 16;
export const ACTOR_CHANGED_CLOTH = 32;
export const ACTOR_CHANGED_EMITTER = 64;
export const ACTOR_CHANGED_INSTANCES = 128;

// A free slot's or an absent reference's value.
export const NO_ACTOR_SLOT = -1;
// Slots a handle packs (2^20: a million live actors), and the generation a
// slot wraps at (2^24): exact as a float, and a handle stays a safe integer.
export const ACTOR_SLOT_LIMIT = 1048576;
export const ACTOR_GENERATION_LIMIT = 16777216;

/*
================
ActorSceneUpdate

One frame's changes to the records: table holds every record (capacity
slots), slots[0..count) the slots that changed with changed[i] their
ACTOR_CHANGED_* bits, and skeletons[i] the skeletal sample owner (the
pose) of a changed slot with a GPU skeleton, which the device resolves to
its bone range. capacity changing means the table grew: every live slot
is in the update.
================
*/
export type ActorSceneUpdate = {
	readonly table: Float32Array;
	readonly capacity: number;
	readonly count: number;
	readonly slots: Int32Array;
	readonly changed: Uint16Array;
	readonly skeletons: readonly (object | null)[];
};

/*
================
actorHandle

slot and generation as one safe integer.
================
*/
export function actorHandle( slot: number, generation: number ): number {
	return generation * ACTOR_SLOT_LIMIT + slot;
}

/*
================
handleSlot
================
*/
export function handleSlot( handle: number ): number {
	return handle % ACTOR_SLOT_LIMIT;
}

/*
================
handleGeneration
================
*/
export function handleGeneration( handle: number ): number {
	return Math.floor( handle / ACTOR_SLOT_LIMIT );
}
