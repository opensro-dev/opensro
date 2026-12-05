/*
===========================================================================

gpu-sockets.ts - sockets from GPU bones: attached actors drawn on the
GPU, socket reads served from a readback

A pose the GPU skeletal pass samples has no CPU skeleton. Its sockets
used to build one anyway (the socket's ancestor chain) for every held
item, compound part, rider and socket query. This owner removes that:

- While the frame's placements are composed (actor-transforms.ts), each
  actor that follows a GPU-sampled bone, or an actor that follows one,
  becomes a socket job (foundation/rendering/socket-jobs.ts): the CPU
  half of its composition. After the frame's batches are written the
  jobs learn their holders' GPU slots and the instance rows they draw
  in, and the device's socket pass (device/socket-pass.ts) composes them
  from this frame's bones straight into those rows: exact, no readback.
- Every bone a job reads comes back a frame or more later, without a
  synchronous map. A CPU consumer of a GPU-sampled pose's socket (the
  frame's placements for culling and emitters, socket queries) reads
  that copy; only a bone never read back yet builds its CPU chain once.
  A bone a consumer asked for keeps being read back while it is asked
  for (WANTED_FRAMES).

A job whose holder the GPU did not sample this frame (refused, declined
or not drawn) is dropped with its dependants, and their rows keep the
CPU placement.

An attached actor's valid job is kept as its descriptor
(attachment-descriptors.ts) with the world the GPU composed from it.
While the descriptor's inputs hold, a frame replays it (replay): no
socket is resolved and no attachment step runs on the CPU, and the CPU's
placement of the actor is the read-back world.

===========================================================================
*/
import type { CharacterActor, CharacterPrimitive } from "@/engine/contracts/character";
import { GPU_ANIMATION_NODES } from "@/engine/foundation/animation/gpu-animation-plan";
import { multiply } from "@/engine/foundation/math/pose-math";
import {
	createSocketJobs,
	SOCKET_FLAG_BASIS,
	SOCKET_FLAG_BONE,
	SOCKET_JOB_BASIS,
	SOCKET_JOB_DELTA,
	SOCKET_JOB_FLAGS,
	SOCKET_JOB_FLOATS,
	SOCKET_JOB_LEFT,
	SOCKET_JOB_PARENT,
	SOCKET_JOB_POST,
	SOCKET_JOB_RIGHT,
	SOCKET_MAX_LEVELS
} from "@/engine/foundation/rendering/socket-jobs";
import type { MatrixAt } from "@/engine/foundation/animation/pose-palette";
import type { GeometryCommands, GeometryDraw, SocketChannel } from "../internal/gpu-contract";
import {
	captureSite,
	copyRecord,
	createDescriptor,
	sameRecord,
	siteMatches,
	type AttachmentDescriptor,
	type DescriptorSite
} from "./attachment-descriptors";
import type { CharacterPoses } from "./character-poses";
import type { CharacterPose, GroupFrame } from "./character-types";
import type { createPaletteStreams } from "./palette-streams";

// A 4x4 matrix's floats; a 3x3 basis's size and a column's stride.
const MATRIX_FLOATS = 16;
const BASIS = 3;
const COLUMN = 4;
// A readback key: gid x GPU_ANIMATION_NODES + node (a GPU rig has at most
// GPU_ANIMATION_NODES nodes).
const KEY_NODES = GPU_ANIMATION_NODES;
// Tickets whose job keys are kept until their bones land.
const KEY_RING = 8;
// Frames a bone stays read back after its last read.
const WANTED_FRAMES = 30;
// A job that reads no bone, or a dropped one.
const NO_NODE = -1;
// A ticket key's job that places no actor.
const NO_ACTOR = -1;

type PaletteStreams = ReturnType<typeof createPaletteStreams>;
/*
================
PaletteOut

Where a read-back palette goes: out at offset, every entry or entries
alone (ascending palette indices).
================
*/
export type PaletteOut = { data: Float32Array; offset: number; entries: Int32Array | undefined; };
/*
================
TicketKeys

The bones one queued ticket reads back: job j's holder gid and node
(NO_NODE for a job without a bone), and the gid of the actor it places
(NO_ACTOR for a wanted bone or an invalid job).
================
*/
type TicketKeys = { ticket: number; count: number; gids: Float64Array; nodes: Int32Array; actors: Float64Array; };
/*
================
Wanted

A bone a CPU consumer reads: its holder, the holder's model and node,
and the frames it stays read back.
================
*/
type Wanted = { gid: number; model: string; node: number; frames: number; };
/*
================
AttachmentJob

What actor-transforms.ts knows when an attached actor's matrix is
parent x socket: the actor, the holder whose bone it reads (node, or
NO_NODE for its root), the compound factor, the holder's own matrix and
the right factors the attachment adds after the socket.
================
*/
export type AttachmentJob = {
	actor: CharacterActor;
	owner: CharacterActor;
	holder: CharacterActor;
	node: number;
	compound: Float32Array | null;
	parent: Float32Array;
};

/*
================
keyOf
================
*/
function keyOf( gid: number, node: number ): number {
	return gid * KEY_NODES + node;
}

/*
================
createGpuSockets
================
*/
export function createGpuSockets( poses: CharacterPoses ) {
	const writer = createSocketJobs<GeometryDraw>(), jobs = writer.jobs;
	// This frame's job by actor gid, and each job's holder (gid, model).
	const jobOf = new Map<number, number>();
	const holderGids: number[] = [], holderModels: string[] = [];
	// Each job's site (attach, replay), pooled; placed[j] is false for a
	// wanted bone's job, which places no actor.
	const sites: DescriptorSite[] = [], placed: boolean[] = [];
	// Each attached actor's kept job, by gid, and the frame counter that
	// ages a descriptor out.
	const descriptors = new Map<number, AttachmentDescriptor>();
	let frame = 0, replays = 0;
	// Each job's validity at queue time, and the holders' palette streams.
	let valid = new Uint8Array( 0 );
	const residency = new Map<number, PaletteStreams>();
	const wanted = new Map<number, Wanted>();
	const ring: TicketKeys[] = Array.from( { length: KEY_RING }, () => ({
		ticket: 0,
		count: 0,
		gids: new Float64Array( 0 ),
		nodes: new Int32Array( 0 ),
		actors: new Float64Array( 0 )
	}) );
	// The landed readback: its ticket, bones and each key's row in them.
	let landed = 0, bones: Float32Array = new Float32Array( 0 );
	const landedRows = new Map<number, number>();
	let channel: SocketChannel | null = null, channelOf: GeometryCommands | null = null;
	// The frame cache whose placements record jobs (begin); null records none.
	let recording: Map<number, Float32Array> | null = null;
	// Scratch for appending a right or post factor.
	const product = new Float32Array( MATRIX_FLOATS );
	// The read-back bone and palette entry places (palette).
	const bone: MatrixAt = { data: bones, at: 0 }, target: MatrixAt = { data: product, at: 0 };
	// The particle row's pose (particlePose): one reused adapter.
	const particleOut: PaletteOut = { data: product, offset: 0, entries: undefined };
	let particleHolder: CharacterActor | null = null, particleSource: CharacterPose | null = null;
	const particleAdapter = {
		palette( primitive: CharacterPrimitive, out: Float32Array, offset: number ) {
			particleOut.data = out;
			particleOut.offset = offset;
			if ( palette( particleHolder!, particleSource!, primitive, particleOut ) ) return;
			particleSource!.palette( primitive, out, offset );
		}
	};

	/*
	================
	land

	Adopts the channel's newest readback when a new ticket landed and its
	keys are still kept.
	================
	*/
	function land() {
		const readback = channel?.readback();
		if ( !readback || readback.ticket === landed ) return;
		const keys = ring[readback.ticket % KEY_RING]!;
		if ( keys.ticket !== readback.ticket ) return;
		landed = readback.ticket;
		bones = readback.bones;
		landedRows.clear();
		for ( let j = 0; j < keys.count; j++ ) {
			if ( keys.nodes[j]! !== NO_NODE ) landedRows.set( keyOf( keys.gids[j]!, keys.nodes[j]! ), j );
		}
		for ( let j = 0; j < keys.count; j++ ) landWorld( keys, j, readback.count );
	}

	/*
	================
	landWorld

	Job j's composed world (after count bones in the readback) becomes its
	actor's descriptor's world, when the descriptor is as old as the
	ticket's record.
	================
	*/
	function landWorld( keys: TicketKeys, j: number, count: number ) {
		const gid = keys.actors[j]!, desc = gid === NO_ACTOR ? undefined : descriptors.get( gid );
		if ( !desc || keys.ticket < desc.ticket ) return;
		const from = (count + j) * MATRIX_FLOATS;
		for ( let n = 0; n < MATRIX_FLOATS; n++ ) desc.world[n] = bones[from + n]!;
		desc.landed = true;
	}

	/*
	================
	placeSite

	Job's pooled site becomes input's actors.
	================
	*/
	function placeSite( job: number, input: Omit<DescriptorSite, "parented">, parented: boolean ) {
		const site = sites[job] ??= { actor: input.actor, owner: input.owner, holder: input.holder, parented };
		site.actor = input.actor;
		site.owner = input.owner;
		site.holder = input.holder;
		site.parented = parented;
		placed[job] = true;
	}

	/*
	================
	retain

	After the ticket is queued: each valid attachment job's record becomes
	(or stays) its actor's descriptor; an invalid one drops it, and a
	descriptor not queued this frame ages out.
	================
	*/
	function retain( ticket: number ) {
		for ( let i = 0; i < jobs.count; i++ ) retainJob( i, ticket );
		for ( const [gid, desc] of descriptors ) if ( desc.frame !== frame ) descriptors.delete( gid );
	}

	/*
	================
	retainJob
	================
	*/
	function retainJob( i: number, ticket: number ) {
		const site = sites[i]!;
		if ( !placed[i] ) return;
		if ( !valid[i] ) {
			descriptors.delete( site.actor.gid );
			return;
		}
		let desc = descriptors.get( site.actor.gid );
		const at = i * SOCKET_JOB_FLOATS;
		desc ??= createDescriptor();
		descriptors.set( site.actor.gid, desc );
		desc.frame = frame;
		if ( desc.ticket && siteMatches( desc, site ) && sameRecord( desc, jobs.records, at ) ) return;
		captureSite( desc, site );
		desc.record.set( jobs.records.subarray( at, at + SOCKET_JOB_FLOATS ) );
		desc.node = jobs.nodes[i]!;
		desc.ticket = ticket;
		desc.landed = false;
	}

	/*
	================
	want

	Keeps holder's node read back for WANTED_FRAMES more frames.
	================
	*/
	function want( holder: CharacterActor, node: number ) {
		const key = keyOf( holder.gid, node ), entry = wanted.get( key );
		if ( entry ) {
			entry.frames = WANTED_FRAMES;
			entry.model = holder.model;
			return;
		}
		wanted.set( key, { gid: holder.gid, model: holder.model, node, frames: WANTED_FRAMES } );
	}

	/*
	================
	palette

	primitive's palette of holder's GPU-sampled pose into out, from
	read-back bones: every entry, or entries alone. False (nothing written)
	when the pose is the CPU's or a joint has not landed yet; either way
	its joints stay read back while asked for.
	================
	*/
	function palette( holder: CharacterActor, pose: CharacterPose, primitive: CharacterPrimitive, out: PaletteOut ) {
		if ( !channel || !pose.gpuOwned() ) return false;
		const joints = pose.paletteJoints( primitive ), entries = out.entries;
		const count = entries ? entries.length : joints.length;
		let landedAll = true;
		for ( let k = 0; k < count; k++ ) {
			landedAll = wantJoint( holder, joints[entries ? entries[k]! : k]! ) && landedAll;
		}
		if ( !landedAll ) return false;
		bone.data = bones;
		target.data = out.data;
		for ( let k = 0; k < count; k++ ) {
			const i = entries ? entries[k]! : k;
			bone.at = landedRows.get( keyOf( holder.gid, joints[i]! ) )! * MATRIX_FLOATS;
			target.at = out.offset + i * MATRIX_FLOATS;
			pose.paletteEntryFrom( primitive, i, bone, target );
		}
		return true;
	}

	/*
	================
	wantJoint

	Keeps holder's node read back; whether it has landed.
	================
	*/
	function wantJoint( holder: CharacterActor, node: number ): boolean {
		if ( node >= KEY_NODES ) return false;
		want( holder, node );
		return landedRows.has( keyOf( holder.gid, node ) );
	}

	/*
	================
	appendTo

	The job's matrix at at becomes itself x factor.
	================
	*/
	function appendTo( job: number, at: number, factor: ArrayLike<number> ) {
		const start = job * SOCKET_JOB_FLOATS + at;
		multiply( jobs.records.subarray( start, start + MATRIX_FLOATS ), factor, product );
		jobs.records.set( product, start );
	}

	/*
	================
	flag

	Sets a step flag (socket-jobs.ts SOCKET_FLAG_*) on job.
	================
	*/
	function flag( job: number, bit: number ) {
		const at = job * SOCKET_JOB_FLOATS + SOCKET_JOB_FLAGS;
		jobs.records[at] = jobs.records[at]! | bit;
	}

	/*
	================
	resolveJob

	Job i's holder GPU slot, or false: a bone job whose holder this frame's
	batches did not GPU-sample, or a job whose parent was dropped.
	================
	*/
	function resolveJob( i: number ): boolean {
		const parent = jobs.records[i * SOCKET_JOB_FLOATS + SOCKET_JOB_PARENT]!;
		if ( parent >= 0 && !valid[parent] ) return false;
		if ( jobs.nodes[i]! === NO_NODE ) return true;
		const streams = residency.get( holderGids[i]! );
		const pose = streams && poses.resident( holderGids[i]!, holderModels[i]! );
		const slot = pose ? streams!.gpuSlot( pose ) : -1;
		if ( slot < 0 ) return false;
		jobs.sources[i] = streams!.boneSource();
		jobs.slots[i] = slot;
		return true;
	}

	/*
	================
	addWanted

	A read-only job for each wanted bone no attachment job reads; a want
	not renewed for WANTED_FRAMES frames ends.
	================
	*/
	function addWanted() {
		for ( const [key, entry] of wanted ) {
			if ( --entry.frames <= 0 ) wanted.delete( key );
			if ( entry.frames <= 0 ) continue;
			const job = writer.add( 0, -1 );
			jobs.records[job * SOCKET_JOB_FLOATS + SOCKET_JOB_FLAGS] = SOCKET_FLAG_BONE;
			jobs.nodes[job] = entry.node;
			holderGids[job] = entry.gid;
			holderModels[job] = entry.model;
			placed[job] = false;
		}
	}

	/*
	================
	collectResidency

	Each drawn actor's palette streams, from this frame's groups.
	================
	*/
	function collectResidency( groups: Iterable<GroupFrame> ) {
		residency.clear();
		for ( const group of groups ) {
			const streams = group.batch.streams;
			if ( !streams ) continue;
			for ( const row of group.rows ) if ( !residency.has( row.gid ) ) residency.set( row.gid, streams );
		}
	}

	/*
	================
	targetGroup

	Every valid job's rows in group: each drawn primitive's row of its
	actor.
	================
	*/
	function targetGroup( group: GroupFrame ) {
		for ( let i = 0; i < group.rows.length; i++ ) {
			const job = jobOf.get( group.rows[i]!.gid );
			if ( job === undefined || !valid[job] ) continue;
			targetRow( group, job, i );
		}
	}

	/*
	================
	targetRow

	Job's row in each of group's skinned draws: a ribbon, particle, cloth
	or emission draw places its row another way.
	================
	*/
	function targetRow( group: GroupFrame, job: number, row: number ) {
		for ( let p = 0; p < group.batch.draws.length; p++ ) {
			const draw = group.batch.draws[p], primitive = group.model.primitives[p];
			if ( !draw || !primitive || group.batch.particles[p] ) continue;
			if ( !primitive.emission && !primitive.ribbon && !primitive.cloth ) writer.target( job, draw, row );
		}
	}

	/*
	================
	keepKeys

	The ticket's job keys, kept until its bones land.
	================
	*/
	function keepKeys( ticket: number ) {
		const keys = ring[ticket % KEY_RING]!;
		if ( keys.gids.length < jobs.count ) {
			keys.gids = new Float64Array( jobs.slots.length );
			keys.nodes = new Int32Array( jobs.slots.length );
			keys.actors = new Float64Array( jobs.slots.length );
		}
		keys.ticket = ticket;
		keys.count = jobs.count;
		for ( let j = 0; j < jobs.count; j++ ) {
			keys.gids[j] = holderGids[j]!;
			keys.nodes[j] = valid[j] && jobs.sources[j] ? jobs.nodes[j]! : NO_NODE;
			keys.actors[j] = valid[j] && placed[j] ? sites[j]!.actor.gid : NO_ACTOR;
		}
	}

	return {
		/*
		================
		begin

		Opens a frame on geometry: its channel (made once per geometry), the
		newest readback, and jobs recorded into cache, the frame's placement
		cache, while the channel runs.
		================
		*/
		begin( geometry: GeometryCommands, cache: Map<number, Float32Array> ) {
			if ( channelOf !== geometry ) {
				channel?.dispose();
				channel = geometry.socketChannel?.() ?? null;
				channelOf = geometry;
			}
			writer.begin();
			jobOf.clear();
			frame++;
			recording = channel?.available() ? cache : null;
			land();
		},
		/*
		================
		socket

		holder's socket name from pose: for a GPU-sampled pose its landed
		GPU bone (no CPU skeleton), its CPU chain only before one landed.
		Either way the bone stays read back while it is asked for.
		================
		*/
		socket( holder: CharacterActor, pose: CharacterPose, name: string, compound: boolean ): Float32Array | null {
			if ( !channel || !pose.gpuOwned() ) return pose.socket( name, compound );
			const node = pose.socketNode( name );
			if ( node === undefined ) return null;
			if ( node >= KEY_NODES ) return pose.socket( name, compound );
			want( holder, node );
			const row = landedRows.get( keyOf( holder.gid, node ) );
			if ( row === undefined ) return pose.socket( name, compound );
			const bone = bones.slice( row * MATRIX_FLOATS, (row + 1) * MATRIX_FLOATS );
			if ( !compound ) return bone;
			const socket = new Float32Array( MATRIX_FLOATS );
			multiply( bone, pose.compoundRight( node ), socket );
			return socket;
		},
		palette,
		/*
		================
		particlePose

		holder's pose as a particle row's pose (particle-streams.ts): its
		emitter palette from read-back bones when they landed, the CPU's
		otherwise. One reused adapter, valid until the next call.
		================
		*/
		particlePose( holder: CharacterActor, pose: CharacterPose ) {
			particleHolder = holder;
			particleSource = pose;
			return particleAdapter;
		},
		/*
		================
		gpuNode

		The node a job reads for holder's socket name, or NO_NODE when the
		GPU does not sample holder's pose (its socket is the CPU's).
		================
		*/
		gpuNode( pose: CharacterPose, name: string ): number {
			if ( !recording || !pose.gpuOwned() ) return NO_NODE;
			const node = pose.socketNode( name );
			return node === undefined || node >= KEY_NODES ? NO_NODE : node;
		},
		/*
		================
		attach

		A job for an attached actor whose matrix is parent x socket: when its
		holder's bone is GPU-sampled (node) or its parent is a job. Returns
		the job, or -1 when the CPU placement stands. Only the recording
		cache's placements make jobs.
		================
		*/
		attach( input: AttachmentJob, cache: Map<number, Float32Array> ): number {
			if ( cache !== recording ) return -1;
			const parentJob = jobOf.get( input.holder.gid ) ?? -1;
			if ( input.node === NO_NODE && parentJob < 0 ) return -1;
			const level = parentJob < 0 ? 0 : jobs.levels[parentJob]! + 1;
			if ( level >= SOCKET_MAX_LEVELS ) return -1;
			const job = writer.add( level, parentJob );
			const at = job * SOCKET_JOB_FLOATS;
			if ( parentJob < 0 ) jobs.records.set( input.parent, at + SOCKET_JOB_LEFT );
			if ( input.compound ) jobs.records.set( input.compound, at + SOCKET_JOB_RIGHT );
			if ( input.node !== NO_NODE ) jobs.records[at + SOCKET_JOB_FLAGS] = SOCKET_FLAG_BONE;
			jobs.nodes[job] = input.node;
			holderGids[job] = input.holder.gid;
			holderModels[job] = input.holder.model;
			placeSite( job, input, parentJob >= 0 );
			jobOf.set( input.actor.gid, job );
			return job;
		},
		/*
		================
		retainedHolder

		The holder actor's kept job read, when its world has landed and that
		holder is still in rows; null otherwise (the CPU path builds it).
		================
		*/
		retainedHolder(
			actor: CharacterActor,
			cache: Map<number, Float32Array>,
			rows: ReadonlyMap<number, CharacterActor>
		): CharacterActor | null {
			if ( cache !== recording ) return null;
			const desc = descriptors.get( actor.gid );
			return desc?.landed ? rows.get( desc.holder ) ?? null : null;
		},
		/*
		================
		replay

		Queues input.actor's kept job again when its inputs hold, and returns
		the world the GPU last composed from it (the CPU's placement of the
		actor, a frame or more late); null when the job must be built again.
		The returned matrix is the descriptor's: read it, never write it.
		================
		*/
		replay( input: DescriptorSite & { parent: Float32Array; }, cache: Map<number, Float32Array> ) {
			const desc = cache === recording ? descriptors.get( input.actor.gid ) : undefined;
			const parentJob = jobOf.get( input.holder.gid ) ?? -1;
			input.parented = parentJob >= 0;
			if ( !desc?.landed || !siteMatches( desc, input ) ) return null;
			const level = parentJob < 0 ? 0 : jobs.levels[parentJob]! + 1;
			if ( level >= SOCKET_MAX_LEVELS ) return null;
			const job = writer.add( level, parentJob ), at = job * SOCKET_JOB_FLOATS;
			copyRecord( desc, jobs.records, at );
			if ( parentJob < 0 ) jobs.records.set( input.parent, at + SOCKET_JOB_LEFT );
			jobs.nodes[job] = desc.node;
			holderGids[job] = input.holder.gid;
			holderModels[job] = input.holder.model;
			placeSite( job, input, input.parented );
			jobOf.set( input.actor.gid, job );
			replays++;
			return desc.world;
		},
		/*
		================
		jobOf

		actor's job in this frame's recording cache, or -1.
		================
		*/
		jobOf( actor: CharacterActor, cache: Map<number, Float32Array> ): number {
			if ( cache !== recording ) return -1;
			return jobOf.get( actor.gid ) ?? -1;
		},
		/*
		================
		right / post

		Appends a factor after the socket (the attachment's own steps) or
		after the producer's basis steps (rotation, mirror, scale).
		================
		*/
		right( job: number, factor: ArrayLike<number> ) {
			appendTo( job, SOCKET_JOB_RIGHT, factor );
		},
		post( job: number, factor: ArrayLike<number> ) {
			appendTo( job, SOCKET_JOB_POST, factor );
		},
		flag,
		/*
		================
		delta

		The native offset along the holder's unit axes, already scaled and
		mapped to native space (x, y, z words of the job).
		================
		*/
		delta( job: number, x: number, y: number, z: number ) {
			const at = job * SOCKET_JOB_FLOATS + SOCKET_JOB_DELTA;
			jobs.records[at] = x;
			jobs.records[at + 1] = y;
			jobs.records[at + 2] = z;
		},
		/*
		================
		basis

		The producer's column-major 3x3 basis replaces the job's basis.
		================
		*/
		basis( job: number, basis: ArrayLike<number> ) {
			const at = job * SOCKET_JOB_FLOATS + SOCKET_JOB_BASIS;
			for ( let c = 0; c < BASIS; c++ ) {
				for ( let r = 0; r < BASIS; r++ ) jobs.records[at + c * COLUMN + r] = basis[c * BASIS + r]!;
			}
			flag( job, SOCKET_FLAG_BASIS );
		},
		/*
		================
		drop

		The job's actor took a step the GPU cannot run: it and its
		dependants keep the CPU placement.
		================
		*/
		drop( actor: CharacterActor ) {
			const job = jobOf.get( actor.gid );
			if ( job === undefined ) return;
			jobOf.delete( actor.gid );
			jobs.records[job * SOCKET_JOB_FLOATS + SOCKET_JOB_PARENT] = job;
		},
		/*
		================
		queue

		After the frame's batches are written: wanted bones join, each job
		learns its holder's GPU slot (or is dropped with its dependants) and
		its rows, and the channel runs them at the frame's encode.
		================
		*/
		queue( groups: Iterable<GroupFrame> ) {
			recording = null;
			if ( !channel?.available() ) return;
			addWanted();
			if ( !jobs.count ) return;
			collectResidency( groups );
			if ( valid.length < jobs.count ) valid = new Uint8Array( jobs.slots.length );
			valid.fill( 0 );
			for ( let i = 0; i < jobs.count; i++ ) valid[i] = resolveJob( i ) ? 1 : 0;
			for ( let i = 0; i < jobs.count; i++ ) {
				if ( !valid[i] ) jobs.records[i * SOCKET_JOB_FLOATS + SOCKET_JOB_FLAGS] = 0;
			}
			for ( const group of groups ) targetGroup( group );
			const ticket = channel.queue( jobs );
			if ( !ticket ) return;
			keepKeys( ticket );
			retain( ticket );
		},
		stats: () => ({
			jobs: jobs.count,
			targets: jobs.targets,
			wanted: wanted.size,
			landed,
			descriptors: descriptors.size,
			replays
		}),
		/*
		================
		dispose
		================
		*/
		dispose() {
			channel?.dispose();
			channel = channelOf = null;
			wanted.clear();
			landedRows.clear();
			residency.clear();
			descriptors.clear();
			sites.length = 0;
			placed.length = 0;
		}
	};
}

export type GpuSockets = ReturnType<typeof createGpuSockets>;
export { NO_NODE as NO_SOCKET_NODE };
