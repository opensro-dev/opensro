/*
===========================================================================

gpu-animation-plan.ts - the GPU skeletal animation inputs of a model

The compute pass (renderer/device/animation-shader.ts) reads two storage
buffers:

- a clip set: every clip's keyframe tables. It depends only on the clips,
  so models that share a clip array share one buffer. An assembled
  character (body plus equipment) is a new model per assembly but reuses
  its body's clips; copying every channel into each model's buffer was
  21 ms on the main thread when a character came into view.
- a skeleton: the model's own hierarchy, rest pose and bind data. It is a
  few kilobytes and built per model.

Both are float arrays; offsets into them are stored as floats (exact below
2^24) or in the 48-byte configuration of each primitive.

===========================================================================
*/
import type { CharacterClip, CharacterModel, CharacterPrimitive } from "@/engine/contracts/character";
import { bodyBoneRange } from "./body-shape";

// One workgroup evaluates one skeleton, an invocation per node, and keeps one
// world matrix per node in workgroup storage: 256 nodes are 16 KiB and 256
// invocations, the limits every WebGPU device guarantees
// (maxComputeWorkgroupStorageSize, maxComputeInvocationsPerWorkgroup). The
// largest rig built is 221 nodes (the Arabia curse monsters; 8 rigs pass 128).
// A larger rig is declined: with a GPU pass its batch draws the bind pose and
// is reported (palette-streams.ts gpuStream). Static admission has its own cap;
// the device additionally limits the sum of resident GPU animation tables.
export const GPU_ANIMATION_NODES = 256;
// The largest clip set or skeleton admitted to one GPU buffer.
export const GPU_ANIMATION_MODEL_BYTES = 8388608;
// Floats per node of the skeleton buffer: depth, parent, rest TRS (12),
// fixed flag and fixed matrix (16).
const NODE_FLOATS = 31;
// Floats per node of the body volume ranges: male low and high, female low
// and high (body-shape.ts bodyBoneRange).
const VOLUME_FLOATS = 4;
// Floats per node in a clip table: translation, rotation, scale entries of
// [ key count, times offset, values offset, interpolation ].
const TABLE_FLOATS_PER_NODE = 12;
// Floats of one table entry: key count, times offset, values offset,
// interpolation.
const TABLE_ENTRY_FLOATS = 4;
// Table entries per node: translation, rotation, scale.
const TABLE_PROPERTIES = 3;
// Header floats per clip: duration, table offset.
const HEADER_FLOATS_PER_CLIP = 2;
// Interpolation words of a table entry, as the shader reads them.
const INTERPOLATION_LINEAR = 0, INTERPOLATION_STEP = 1, INTERPOLATION_CUBIC = 2;
// Floats of one rotation key (a quaternion).
const ROTATION_WIDTH = 4;
// A rotation key shorter than this has no direction to normalize.
const DEGENERATE_ROTATION = 1e-12;

/*
================
GpuClipPlan

data: per clip [ duration, table offset ], then each clip's table of
nodes x 12 floats and its channel keys. index: a clip's position in the
header. eligible: clips the GPU evaluator runs exactly like the CPU one.
================
*/
export interface GpuClipPlan {
	readonly data: Float32Array;
	readonly nodes: number;
	readonly index: ReadonlyMap<CharacterClip, number>;
	readonly eligible: ReadonlySet<CharacterClip>;
}

/*
================
GpuSkeletonPlan

data: depths, parents, rest pose, fixed flags and matrices of the nodes,
then each primitive's joint nodes and inverse binds. configurations: the
48-byte uniform of each primitive (see the shader's Configuration).
================
*/
export interface GpuSkeletonPlan {
	readonly data: Float32Array;
	readonly configurations: ReadonlyMap<CharacterPrimitive, Uint32Array>;
}

/*
================
gpuClipRefusal

Why the GPU skeleton pass cannot evaluate clip as the CPU does (null when
it can): it reads one channel per node and property, linear or step keys,
at least one key each. A clip without channels animates no node, so both
sides draw the rest pose: its table is all zero (createGpuClipPlan).
================
*/
export function gpuClipRefusal( clip: CharacterClip ): string | null {
	const keys = new Set<string>();
	for ( const channel of clip.channels ) {
		const key = channel.node + ":" + channel.path;
		if ( keys.has( key ) ) return "duplicate track";
		if ( channel.interpolation === "CUBICSPLINE" ) return "cubic spline";
		if ( !channel.times.length ) return "keyless channel";
		keys.add( key );
	}
	return null;
}

/*
================
GpuClipPlanSource

A clip array and the plan built for it: what an appended array extends.
================
*/
export type GpuClipPlanSource = { readonly clips: readonly CharacterClip[]; readonly plan: GpuClipPlan; };

/*
================
animatedNodes

The node count a clip table covers: one past the highest animated node.
================
*/
function animatedNodes( clips: readonly CharacterClip[], nodes = 1 ): number {
	for ( const clip of clips ) {
		for ( const channel of clip.channels ) nodes = Math.max( nodes, channel.node + 1 );
	}
	return nodes;
}

/*
================
clipFloats

The floats one clip occupies after the header: its table and its keys.
================
*/
function clipFloats( clip: CharacterClip, nodes: number ): number {
	let floats = nodes * TABLE_FLOATS_PER_NODE;
	for ( const channel of clip.channels ) floats += channel.times.length + channel.values.length;
	return floats;
}

/*
================
finite

Whether every value is a finite number.
================
*/
function finite( values: ArrayLike<number> ): boolean {
	for ( let i = 0; i < values.length; i++ ) if ( !Number.isFinite( values[i] ) ) return false;
	return true;
}

/*
================
degenerateRotation

Whether a rotation channel holds a key with no direction, which the GPU
slerp cannot normalize (the CPU validator refuses it too).
================
*/
function degenerateRotation( channel: CharacterClip["channels"][number] ): boolean {
	if ( channel.path !== "rotation" || channel.interpolation === "CUBICSPLINE" ) return false;
	const v = channel.values;
	for ( let i = 0; i < v.length; i += ROTATION_WIDTH ) {
		if ( Math.hypot( v[i]!, v[i + 1]!, v[i + 2]!, v[i + 3]! ) < DEGENERATE_ROTATION ) return true;
	}
	return false;
}

/*
================
unsafeClip

Whether a clip holds data the GPU must not run: a non-finite duration,
time or value, or a degenerate rotation key. The header and table words a
plan adds are counts and offsets, finite by construction.
================
*/
function unsafeClip( clip: CharacterClip ): boolean {
	if ( !Number.isFinite( clip.duration ) ) return true;
	for ( const channel of clip.channels ) {
		if ( !finite( channel.times ) || !finite( channel.values ) || degenerateRotation( channel ) ) return true;
	}
	return false;
}

/*
================
packClip

Writes clip at header slot index: its duration and table offset in the
header, then its table and keys from cursor. Returns the next cursor.
================
*/
function packClip( data: Float32Array, index: number, clip: CharacterClip, nodes: number, cursor: number ): number {
	data[index * HEADER_FLOATS_PER_CLIP] = clip.duration;
	data[index * HEADER_FLOATS_PER_CLIP + 1] = cursor;
	const table = cursor;
	cursor += nodes * TABLE_FLOATS_PER_NODE;
	for ( const channel of clip.channels ) {
		const property = channel.path === "translation" ? 0 : channel.path === "rotation" ? 1 : 2,
			at = table + (channel.node * TABLE_PROPERTIES + property) * TABLE_ENTRY_FLOATS;
		data[at] = channel.times.length;
		data[at + 1] = cursor;
		data.set( channel.times, cursor );
		cursor += channel.times.length;
		data[at + 2] = cursor;
		data.set( channel.values, cursor );
		cursor += channel.values.length;
		data[at + 3] = channel.interpolation === "STEP" ?
			INTERPOLATION_STEP :
			channel.interpolation === "CUBICSPLINE" ?
			INTERPOLATION_CUBIC :
			INTERPOLATION_LINEAR;
	}
	return cursor;
}

/*
================
shiftTable

Moves a packed table's key offsets by shift floats. A written entry's
offsets are never zero (the header comes first); an unwritten one stays
all zero.
================
*/
function shiftTable( data: Float32Array, table: number, nodes: number, shift: number ) {
	const end = table + nodes * TABLE_FLOATS_PER_NODE;
	for ( let at = table; at < end; at += TABLE_ENTRY_FLOATS ) {
		const times = data[at + 1]!;
		if ( times === 0 ) continue;
		data[at + 1] = times + shift;
		data[at + 2] = data[at + 2]! + shift;
	}
}

/*
================
extendClipPlan

The plan of clips when they are previous.clips with clips appended, as the
renderer's native clip admission builds them (characters.ts animation):
the earlier clips' packed bytes are copied once and their offsets moved
past the longer header, and only the appended clips are checked and
packed. Rebuilding the whole set for each admitted clip was a 10 ms frame
the first time a character played an action. Undefined when clips does
not extend previous or widens its tables (a full build follows); null when
an appended clip must not run or the set outgrows the buffer. The bytes
equal a full build's.
================
*/
function extendClipPlan(
	clips: readonly CharacterClip[],
	previous: GpuClipPlanSource
): GpuClipPlan | null | undefined {
	const old = previous.clips, plan = previous.plan, nodes = plan.nodes;
	if ( clips.length <= old.length ) return undefined;
	for ( let i = 0; i < old.length; i++ ) if ( clips[i] !== old[i] ) return undefined;
	const added = clips.slice( old.length );
	if ( animatedNodes( added ) > nodes ) return undefined;
	if ( added.some( unsafeClip ) ) return null;
	const oldHeader = old.length * HEADER_FLOATS_PER_CLIP,
		header = clips.length * HEADER_FLOATS_PER_CLIP,
		shift = header - oldHeader;
	let floats = plan.data.length + shift;
	for ( const clip of added ) floats += clipFloats( clip, nodes );
	if ( floats * 4 > GPU_ANIMATION_MODEL_BYTES ) return null;
	const data = new Float32Array( floats );
	data.set( plan.data.subarray( oldHeader ), header );
	for ( let i = 0; i < old.length; i++ ) {
		const table = plan.data[i * HEADER_FLOATS_PER_CLIP + 1]! + shift;
		data[i * HEADER_FLOATS_PER_CLIP] = plan.data[i * HEADER_FLOATS_PER_CLIP]!;
		data[i * HEADER_FLOATS_PER_CLIP + 1] = table;
		shiftTable( data, table, nodes, shift );
	}
	let cursor = plan.data.length + shift;
	added.forEach( ( clip, k ) => {
		cursor = packClip( data, old.length + k, clip, nodes, cursor );
	} );
	if ( cursor !== data.length ) throw Error( "GPU clip plan accounting mismatch" );
	const eligible = new Set( plan.eligible );
	for ( const clip of added ) if ( !gpuClipRefusal( clip ) ) eligible.add( clip );
	return { data, nodes, index: new Map( clips.map( ( clip, index ) => [ clip, index ] ) ), eligible };
}

/*
================
createGpuClipPlan

The clip set buffer of a clip array, or null when the GPU must not run it
(oversized, a degenerate rotation key, non-finite data). previous, the
plan of an earlier array this one may extend, makes an appended clip cost
only itself (extendClipPlan).
================
*/
export function createGpuClipPlan(
	clips: readonly CharacterClip[],
	previous?: GpuClipPlanSource
): GpuClipPlan | null {
	const extended = previous ? extendClipPlan( clips, previous ) : undefined;
	if ( extended !== undefined ) return extended;
	const nodes = animatedNodes( clips );
	let floats = clips.length * HEADER_FLOATS_PER_CLIP;
	for ( const clip of clips ) floats += clipFloats( clip, nodes );
	if ( floats * 4 > GPU_ANIMATION_MODEL_BYTES ) return null;
	if ( clips.some( unsafeClip ) ) return null;
	const data = new Float32Array( floats );
	let cursor = clips.length * HEADER_FLOATS_PER_CLIP;
	clips.forEach( ( clip, index ) => {
		cursor = packClip( data, index, clip, nodes, cursor );
	} );
	if ( cursor !== data.length ) throw Error( "GPU clip plan accounting mismatch" );
	return {
		data,
		nodes,
		index: new Map( clips.map( ( clip, index ) => [ clip, index ] ) ),
		eligible: new Set( clips.filter( clip => !gpuClipRefusal( clip ) ) )
	};
}

/*
================
createGpuSkeletonPlan

The skeleton buffer of a model whose clips have clipNodes animated nodes,
or null when the rig is too large or not GPU safe.
================
*/
export function createGpuSkeletonPlan( model: CharacterModel, clipNodes: number ): GpuSkeletonPlan | null {
	const count = model.nodes.length;
	if ( !count || count > GPU_ANIMATION_NODES ) return null;
	let floats = count * (NODE_FLOATS + VOLUME_FLOATS);
	for ( const primitive of model.primitives ) floats += primitive.joints.length * 17;
	if ( floats * 4 > GPU_ANIMATION_MODEL_BYTES ) return null;
	for ( const node of model.nodes ) if ( !node.matrix && Math.hypot( ...node.rotation ) < 1e-12 ) return null;
	const data = new Float32Array( floats );
	let cursor = 0;
	/*
	================
	append
	================
	*/
	function append( values: ArrayLike<number> ): number {
		const at = cursor;
		data.set( values, at );
		cursor += values.length;
		return at;
	}
	const depths = new Uint32Array( count ), state = new Uint8Array( count );
	/*
	================
	visit

	A node's depth below its root, parents first.
	================
	*/
	function visit( n: number ): number {
		if ( n < 0 ) return -1;
		if ( n >= count || state[n] === 1 ) throw Error( "Invalid GPU animation hierarchy" );
		if ( state[n] === 2 ) return depths[n]!;
		state[n] = 1;
		depths[n] = visit( model.nodes[n]!.parent ) + 1;
		state[n] = 2;
		return depths[n]!;
	}
	for ( let n = 0; n < count; n++ ) visit( n );
	const depthAt = append( depths ),
		parents = append( model.nodes.map( n => n.parent ) ),
		rest = append( model.nodes.flatMap( n => [ ...n.translation, 0, ...n.rotation, ...n.scale, 0 ] ) ),
		fixed = append( model.nodes.map( n => n.matrix ? 1 : 0 ) ),
		matrices = append( model.nodes.flatMap( n => n.matrix ? [ ...n.matrix ] : Array<number>( 16 ).fill( 0 ) ) ),
		volumes = append(
			model.nodes.flatMap( n => [ ...bodyBoneRange( n.name, false ), ...bodyBoneRange( n.name, true ) ] )
		);
	let deepest = 0;
	for ( const depth of depths ) deepest = Math.max( deepest, depth );
	const configurations = new Map<CharacterPrimitive, Uint32Array>();
	for ( const primitive of model.primitives ) {
		const joints = append( primitive.joints ), inverse = append( primitive.inverseBind );
		configurations.set(
			primitive,
			Uint32Array.of(
				count,
				deepest + 1,
				primitive.joints.length,
				joints,
				parents,
				rest,
				fixed,
				matrices,
				depthAt,
				clipNodes,
				inverse,
				volumes
			)
		);
	}
	if ( cursor !== data.length ) throw Error( "GPU skeleton plan accounting mismatch" );
	if ( !data.every( Number.isFinite ) ) return null;
	return { data, configurations };
}
