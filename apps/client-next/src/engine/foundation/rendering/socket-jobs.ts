/*
===========================================================================

socket-jobs.ts - one frame's GPU socket jobs: what the socket pass reads
and where it writes

A job is one actor whose world matrix follows a GPU-sampled bone (a held
item, a compound part, a rider on a saddle), or one bone a CPU consumer
reads back a frame later. Its record is the CPU half of the composition
actor-transforms.ts runs on the CPU:

	holder = (parent job's world, or identity) x left
	world  = holder x bone x right
	then, by flag: an identity basis (native '@Bone' binding), the native
	offset along the holder's unit axes, unit basis columns, a producer's
	basis; and last world x post.

The character renderer fills it (gpu-sockets.ts); the device's socket
pass (device/socket-pass.ts) runs it, one dispatch a level: a job's
parent is always a job of a lower level, so it is composed first.

===========================================================================
*/

// A vec4's floats.
// A record's vec4s, in order: header (parent, flags, level), the native offset
// (x, y, z), the producer basis (three columns), left, right, post.
export const SOCKET_JOB_VEC4S = 17;
// SOCKET_JOB_VEC4S vec4s of four floats.
export const SOCKET_JOB_FLOATS = 68;
export const SOCKET_JOB_PARENT = 0;
export const SOCKET_JOB_FLAGS = 1;
export const SOCKET_JOB_LEVEL = 2;
export const SOCKET_JOB_DELTA = 4;
export const SOCKET_JOB_BASIS = 8;
export const SOCKET_JOB_LEFT = 20;
export const SOCKET_JOB_RIGHT = 36;
export const SOCKET_JOB_POST = 52;
// Flags: the job reads its bone; an identity basis; the native offset;
// unit basis columns; the producer's basis.
export const SOCKET_FLAG_BONE = 1;
export const SOCKET_FLAG_CLEAR = 2;
export const SOCKET_FLAG_DELTA = 4;
export const SOCKET_FLAG_NORMALIZE = 8;
export const SOCKET_FLAG_BASIS = 16;
// The deepest attachment chain (actor-transforms.ts MAX_ATTACHMENT_DEPTH).
export const SOCKET_MAX_LEVELS = 8;
// Jobs a frame starts with room for; storage doubles past it.
const INITIAL_JOBS = 64;
const MATRIX_FLOATS = 16;
// An identity matrix's diagonal words.
const DIAGONAL = [ 0, 5, 10, 15 ] as const;

/*
================
SocketJobs

One frame's jobs. sources[i] is job i's holder's skeletal sample (its
pose, device/animation.ts skeleton), slots[i] its palette slot, and
nodes[i] its node; a job without SOCKET_FLAG_BONE reads no bone. Targets
name the instance rows (draw, row) a job's world is copied into.
================
*/
export type SocketJobs<D = unknown> = {
	count: number;
	records: Float32Array;
	sources: (object | null)[];
	slots: Int32Array;
	nodes: Int32Array;
	levels: Uint8Array;
	targets: number;
	targetJobs: Int32Array;
	targetDraws: D[];
	targetRows: Int32Array;
	// valid[i]: job i's holder was GPU-sampled this frame, so its composed
	// world is exact (gpu-sockets.ts queue); an invalid job's is not.
	valid: Uint8Array;
};

/*
================
SocketReadback

The bones and worlds of one submitted frame, read back a frame or more
later: bones[i * 16..] is job i's bone of the frame ticket names, and
bones[(count + i) * 16..] its composed world.
================
*/
export type SocketReadback = { readonly ticket: number; readonly bones: Float32Array; readonly count: number; };

/*
================
writeIdentity
================
*/
function writeIdentity( records: Float32Array, at: number ) {
	records.fill( 0, at, at + MATRIX_FLOATS );
	for ( const d of DIAGONAL ) records[at + d] = 1;
}

/*
================
grown

values copied into storage twice as large.
================
*/
function grown<T extends Float32Array | Int32Array | Uint8Array>( values: T, make: ( n: number ) => T ): T {
	const next = make( values.length * 2 );
	next.set( values );
	return next;
}

/*
================
createSocketJobs

Reusable job storage: begin clears it, add appends a job with identity
matrices and no flags, target names a row the job writes.
================
*/
export function createSocketJobs<D>() {
	const jobs: SocketJobs<D> = {
		count: 0,
		records: new Float32Array( INITIAL_JOBS * SOCKET_JOB_FLOATS ),
		sources: [],
		slots: new Int32Array( INITIAL_JOBS ),
		nodes: new Int32Array( INITIAL_JOBS ),
		levels: new Uint8Array( INITIAL_JOBS ),
		targets: 0,
		targetJobs: new Int32Array( INITIAL_JOBS ),
		targetDraws: [],
		targetRows: new Int32Array( INITIAL_JOBS ),
		valid: new Uint8Array( 0 )
	};

	/*
	================
	reserve
	================
	*/
	function reserve() {
		if ( jobs.count < jobs.slots.length ) return;
		jobs.records = grown( jobs.records, n => new Float32Array( n ) );
		jobs.slots = grown( jobs.slots, n => new Int32Array( n ) );
		jobs.nodes = grown( jobs.nodes, n => new Int32Array( n ) );
		jobs.levels = grown( jobs.levels, n => new Uint8Array( n ) );
	}

	return {
		jobs,
		/*
		================
		begin
		================
		*/
		begin() {
			jobs.count = 0;
			jobs.targets = 0;
			jobs.sources.length = 0;
			jobs.targetDraws.length = 0;
		},
		/*
		================
		add

		A new job at level with parent (-1: none); returns its index and its
		record's first float.
		================
		*/
		add( level: number, parent: number ): number {
			reserve();
			const i = jobs.count++, at = i * SOCKET_JOB_FLOATS;
			jobs.records.fill( 0, at, at + SOCKET_JOB_LEFT );
			jobs.records[at + SOCKET_JOB_PARENT] = parent;
			jobs.records[at + SOCKET_JOB_LEVEL] = level;
			writeIdentity( jobs.records, at + SOCKET_JOB_LEFT );
			writeIdentity( jobs.records, at + SOCKET_JOB_RIGHT );
			writeIdentity( jobs.records, at + SOCKET_JOB_POST );
			jobs.sources[i] = null;
			jobs.slots[i] = -1;
			jobs.nodes[i] = -1;
			jobs.levels[i] = level;
			return i;
		},
		/*
		================
		target
		================
		*/
		target( job: number, draw: D, row: number ) {
			if ( jobs.targets === jobs.targetJobs.length ) {
				jobs.targetJobs = grown( jobs.targetJobs, n => new Int32Array( n ) );
				jobs.targetRows = grown( jobs.targetRows, n => new Int32Array( n ) );
			}
			jobs.targetJobs[jobs.targets] = job;
			jobs.targetDraws[jobs.targets] = draw;
			jobs.targetRows[jobs.targets++] = row;
		}
	};
}

export type SocketJobWriter<D> = ReturnType<typeof createSocketJobs<D>>;
