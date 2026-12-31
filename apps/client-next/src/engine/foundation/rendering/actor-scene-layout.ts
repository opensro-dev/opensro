/*
===========================================================================

actor-scene-layout.ts - the placement records read by instance-cull.ts

Four vec4s hold the world matrix. A nonnegative job in the last vec4
means the socket pass places that row instead. The last three lanes pad
the stride. Skeletons, clocks, particles and cloth have their own inputs.

===========================================================================
*/
export const ACTOR_RECORD_VEC4S = 5;
export const ACTOR_RECORD = 20;
export const ACTOR_WORLD = 0;
export const ACTOR_JOB = 16;
export const NO_ACTOR_SLOT = -1;

// Only the first count slots are dirty. A grown device mirror uploads
// the whole CPU table once. The receiver consumes the update inline.
export type ActorSceneUpdate = {
	readonly table: Float32Array;
	readonly capacity: number;
	readonly count: number;
	readonly slots: Int32Array;
};
