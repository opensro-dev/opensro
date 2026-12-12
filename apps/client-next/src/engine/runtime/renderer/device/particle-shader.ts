/*
===========================================================================

particle-shader.ts - the emitted particle presentation pass

One invocation draws one particle slot. A workgroup descriptor selects its
stream's resident records, output slots and immutable frame rows. It writes
the slot's instance (geometry.ts's 40-float instance layout) and its
one-joint palette, continuing the last tick by the frame's fraction of
the next one (particle-presentation.ts, a deliberate smoothing
deviation). The steps follow the CPU order they replace:

  instance  the tick matrix, turned by its rotation step and moved by its
            motion (ribbonElementFrames), then carried by the actor's
            holder follow when its links ride the holder
            (particle-holder-link.ts followMatrix, native B153A0);
  palette   the actor palette; columns scaled by the presented scale and,
            for a primitive's own program, moved to the presented
            position; faced by the view mode (faceEffectMesh); then
            times the presented rotation;
  look      the material frame at the particle's age.

An empty slot, or one outside its lifetime, is a zero matrix: the draw
keeps one instance per slot and the slot's vertices collapse.

A stream with GPU ticks (params.sampling.z, particle-streams.ts
gpuParticlePrimitive: a primitive's own emission, no graph) is simulated
here after each birth: the CPU writes a slot's record once, at its birth
(character-emitters.ts advanceGpuBirths), and this pass runs the
program's ticks from it (advanceTicks, advanceParticle's steps, from the
program block params.sampling.w names, particle-gpu-program.ts),
keeping the advanced state in the record. A stale upload of the birth
record only replays the same ticks to the same state. A following
emission draws at the actor's transform (actor.follow); any other is
shifted by the region crossing since its birth (regionShift: the birth's
region rides the velocity's w). actor.pivot carries the current region,
the emission end (a birth at or past it is not drawn) and the follow
flag.

===========================================================================
*/
import {
	ACTOR_GRAPH_RECORDS,
	PARTICLE_RECORD,
	REBASE_POINT_SHIFT,
	RECORD_REBASE
} from "@/engine/foundation/animation/particle-records";
import {
	GRAPH_FRAME_FLOATS,
	GRAPH_FRAME_FOLLOW,
	GRAPH_FRAMES_START,
	GRAPH_VIEW_FLOATS,
	GRAPH_VIEW_Y,
	RETAINED_GRAPH,
	VEC4_FLOATS
} from "./particle-layout";

export const particleShader = `
struct Actor {
	clock: vec4f,		// time, opacity, graph tick fraction
	palette: mat4x4f,
	follow: mat4x4f,	// the holder's turn and move since the graph's tick
	pivot: vec4f,		// the holder's position at that tick; w, the tint word
}
struct Params {
	shape: vec4u,		// slots per actor, slots, graph, view mode
	timing: vec4f,		// lifetime, loop, frame rate, frames
	sampling: vec4u,	// step sampling
	axis0: vec4f,		// the camera basis of the view mode
	axis1: vec4f,
	axis2: vec4f,
}
struct Instance {
	matrix: mat4x4f,
	opacity: vec4f,
	color: vec4f,
	window: vec4f,
	pointPosition: vec4f,
	pointAmbient: vec4f,
	pointDiffuse: vec4f,
}
@group(0) @binding(0) var<storage, read_write> records: array<vec4f>;
// One descriptor per workgroup, followed by each stream's Params and Actors.
@group(0) @binding(1) var<storage, read> frame: array<vec4u>;
@group(0) @binding(2) var<storage, read> frames: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> instances: array<Instance>;
@group(0) @binding(4) var<storage, read_write> bones: array<mat4x4f>;
// particle-program.ts particleRandomTable: the shared native random table.
@group(0) @binding(5) var<storage, read> randomTable: array<f32>;
// particle-graph-frames.ts: the view header, then each graph slot's frame.
@group(0) @binding(6) var<storage, read> graphFrames: array<vec4f>;
// particle-graphs.ts: a retained batch's graph state page, read-only, by
// word; its records are where the graph steps wrote them, at any word.
@group(0) @binding(7) var<storage, read> graphStates: array<u32>;

const RECORD_LIVE = 1u;
const RECORD_PRESENTED = 2u;
// particle-records.ts RECORD_REBASE, the flags it keeps once applied, and
// REBASE_POINT_SHIFT.
const RECORD_REBASE = ${RECORD_REBASE}u;
const REBASE_KEEP = ${RECORD_REBASE - 1}u;
const REBASE_POINT_SHIFT = ${REBASE_POINT_SHIFT}u;
// particle-holder-link.ts LINK_TRANSLATE, LINK_TURN, LINK_MATRIX.
const LINK_TRANSLATE = 4u;
const LINK_TURN = 8u;
const LINK_MATRIX = 16u;
// vec4s in one slot's record (particle-records.ts PARTICLE_RECORD / 4).
const RECORD_ROW = 16u;
// Words in one slot's record (particle-records.ts PARTICLE_RECORD).
const RECORD_WORDS = ${PARTICLE_RECORD}u;
// particle-records.ts ACTOR_GRAPH_RECORDS: a retained row's record source,
// the vec4 holding its word, page and count.
const GRAPH_SOURCE = ${ACTOR_GRAPH_RECORDS / VEC4_FLOATS}u;
// vec4s in one actor row (particle-records.ts PARTICLE_ACTOR / 4).
const ACTOR_ROW = 10u;
const VIEW_NONE = 0u;
const VIEW_CAMERA = 1u;
const VIEW_Y = 2u;
// A retained graph row (particle-layout.ts RETAINED_GRAPH) names its graph
// frame: where the frames start past the view headers, a header's vec4s,
// a frame's, and where its follow starts.
const RETAINED_GRAPH = ${RETAINED_GRAPH}u;
const GRAPH_VIEW = ${GRAPH_FRAMES_START / VEC4_FLOATS}u;
const GRAPH_VIEW_HEADER = ${GRAPH_VIEW_FLOATS / VEC4_FLOATS}u;
const GRAPH_VIEW_Y = ${GRAPH_VIEW_Y / VEC4_FLOATS}u;
const GRAPH_FRAME = ${GRAPH_FRAME_FLOATS / VEC4_FLOATS}u;
const GRAPH_FOLLOW = ${GRAPH_FRAME_FOLLOW / VEC4_FLOATS}u;
const VIEW_V = 3u;
const TICKS_PER_SECOND = 20.0;
const MIN_DETERMINANT = 1e-12;
// world-space.ts: the dungeon bit, a sector's X and Y fields, its size.
const DUNGEON_REGION = 0x8000u;
const SECTOR_X = 0xffu;
const SECTOR_Y_SHIFT = 8u;
const SECTOR_Y = 0x7fu;
const REGION_SIZE = 1920.0;

// regionOffsetXZ( current, captured ): zero when either is a dungeon.
fn regionShift( current: f32, captured: f32 ) -> vec3f {
	let currentRegion = u32( current );
	let capturedRegion = u32( captured );
	if ( ( ( currentRegion | capturedRegion ) & DUNGEON_REGION ) != 0u ) {
		return vec3f( 0.0 );
	}
	let dx = f32( i32( capturedRegion & SECTOR_X ) - i32( currentRegion & SECTOR_X ) );
	let capturedY = ( capturedRegion >> SECTOR_Y_SHIFT ) & SECTOR_Y;
	let currentY = ( currentRegion >> SECTOR_Y_SHIFT ) & SECTOR_Y;
	let dz = f32( i32( capturedY ) - i32( currentY ) );
	return vec3f( dx, 0.0, dz ) * REGION_SIZE;
}

// The program block's flags, parts (vec4s) and frame bit sets
// (particle-gpu-program.ts), and the random table's length
// (particle-program.ts particleRandomTable).
const PROGRAM_SPIN = 1u;
const PROGRAM_ANGULAR = 2u;
const PROGRAM_SCALE = 4u;
const PROGRAM_ATTRACT = 8u;
const PROGRAM_ATTRACT_ALWAYS = 16u;
const PROGRAM_SPIN_AT = 1u;
const PROGRAM_ANGULAR_AT = 5u;
const PROGRAM_STEP_AT = 9u;
const PROGRAM_KEYS_AT = 10u;
const FRAME_VEC4S = 10u;
const MAX_FRAME = 1200u;
const RANDOM_TABLE = 5000u;
const MIN_ATTRACTION = 1e-6;
const GPU_TICKS = 1u;

fn programAt( block: u32, i: u32 ) -> vec4f {
	return bitcast<vec4f>( frame[block + i] );
}

fn programMatrix( block: u32, i: u32 ) -> mat4x4f {
	return mat4x4f( programAt( block, i ), programAt( block, i + 1u ), programAt( block, i + 2u ),
		programAt( block, i + 3u ) );
}

// Bit n of the frame bit set at vec4 at.
fn frameBit( at: u32, n: u32 ) -> bool {
	let word = frame[at + n / 128u][( n / 32u ) % 4u];
	return ( ( word >> ( n % 32u ) ) & 1u ) != 0u;
}

// sampleScaleInto: the scale graph's keys at at.
fn sampleScale( block: u32, keys: u32, at: f32 ) -> vec3f {
	var right = keys - 1u;
	for ( var i = 0u; i < keys; i++ ) {
		if ( programAt( block, PROGRAM_KEYS_AT + i ).x >= at ) {
			right = i;
			break;
		}
	}
	let a = programAt( block, PROGRAM_KEYS_AT + max( right, 1u ) - 1u );
	let b = programAt( block, PROGRAM_KEYS_AT + right );
	var t = 0.0;
	if ( right > 0u && b.x != a.x ) {
		t = clamp( ( at - a.x ) / ( b.x - a.x ), 0.0, 1.0 );
	}
	return a.yzw * ( 1.0 - t ) + b.yzw * t;
}

// advanceParticle's attraction toward the origin on frame n.
fn attract( block: u32, flags: u32, n: u32, position: vec3f, velocity: vec3f ) -> vec3f {
	let keys = u32( programAt( block, 0u ).z );
	let bits = block + PROGRAM_KEYS_AT + keys + FRAME_VEC4S;
	let always = ( flags & PROGRAM_ATTRACT_ALWAYS ) != 0u;
	if ( ( flags & PROGRAM_ATTRACT ) == 0u || ( !always && !frameBit( bits, n ) ) ) {
		return velocity;
	}
	let toward = -position;
	let distance = length( toward );
	if ( !( distance > MIN_ATTRACTION ) ) {
		return velocity;
	}
	return velocity + toward * ( programAt( block, 0u ).y / distance );
}

// writeEmittedRow's advanceToTick: the record's program state advanced
// from its tick to tick, the last tick's motion kept for presentation.
fn advanceTicks( base: u32, tick: u32, block: u32 ) {
	let state = records[base + 6u];
	let ticked = u32( state.w );
	if ( tick <= ticked ) {
		return;
	}
	let header = programAt( block, 0u );
	let flags = u32( header.x );
	let keys = u32( header.z );
	let scaleBits = block + PROGRAM_KEYS_AT + keys;
	let spin = programMatrix( block, PROGRAM_SPIN_AT );
	let angular = programMatrix( block, PROGRAM_ANGULAR_AT );
	let velocityRow = records[base + 15u];
	let scaleRow = records[base + 8u];
	var position = state.xyz;
	var velocity = velocityRow.xyz;
	var scale = scaleRow.xyz;
	var index = u32( scaleRow.w );
	var rotation = mat4x4f( records[base + 10u], records[base + 11u], records[base + 12u], records[base + 13u] );
	var previousPosition = position;
	var previousScale = scale;
	for ( var n = ticked; n < tick; n++ ) {
		if ( n + 1u == tick ) {
			previousPosition = position;
			previousScale = scale;
		}
		velocity = attract( block, flags, n, position, velocity );
		position = position + velocity;
		if ( ( flags & PROGRAM_SPIN ) != 0u ) {
			rotation = rotation * spin;
		}
		if ( ( flags & PROGRAM_ANGULAR ) != 0u ) {
			rotation = rotation * angular;
		}
		if ( ( flags & PROGRAM_SCALE ) != 0u && frameBit( scaleBits, n + 1u ) ) {
			index = ( index + 1u ) % RANDOM_TABLE;
			scale = sampleScale( block, keys, randomTable[index] );
		}
	}
	let birth = records[base + 7u].w;
	records[base + 6u] = vec4f( position, f32( tick ) );
	records[base + 7u] = vec4f( position - previousPosition, birth );
	records[base + 8u] = vec4f( scale, f32( index ) );
	records[base + 9u] = vec4f( scale - previousScale, records[base + 9u].w );
	records[base + 10u] = rotation[0];
	records[base + 11u] = rotation[1];
	records[base + 12u] = rotation[2];
	records[base + 13u] = rotation[3];
	records[base + 14u] = programAt( block, PROGRAM_STEP_AT );
	records[base + 15u] = vec4f( velocity, velocityRow.w );
}

// turnByStep: m with its 3x3 part times the step's rotation by fraction of
// its angle about its unit axis; the rest of m is kept.
fn turn( m: mat4x4f, step: vec4f, fraction: f32 ) -> mat4x4f {
	if ( step.w == 0.0 || fraction <= 0.0 ) {
		return m;
	}
	let x = step.x;
	let y = step.y;
	let z = step.z;
	let angle = step.w * fraction;
	let c = cos( angle );
	let s = sin( angle );
	let t = 1.0 - c;
	let p0 = vec3f( t * x * x + c, t * x * y + s * z, t * x * z - s * y );
	let p1 = vec3f( t * x * y - s * z, t * y * y + c, t * y * z + s * x );
	let p2 = vec3f( t * x * z + s * y, t * y * z - s * x, t * z * z + c );
	let r = mat3x3f( m[0].xyz, m[1].xyz, m[2].xyz );
	return mat4x4f( vec4f( r * p0, m[0].w ), vec4f( r * p1, m[1].w ), vec4f( r * p2, m[2].w ), m[3] );
}

fn faceColumn(
	r0: vec3f,
	r1: vec3f,
	r2: vec3f,
	det: f32,
	axis: vec3f,
	columnScale: f32,
	fallback: vec4f
) -> vec4f {
	let size = length( axis );
	if ( !( size >= MIN_DETERMINANT ) ) {
		return fallback;
	}
	let turned = vec3f( dot( r0, axis ), dot( r1, axis ), dot( r2, axis ) ) / det / size * columnScale;
	return vec4f( turned, fallback.w );
}

// A birth the CPU recorded at its own transform T (particle-records.ts
// writeRebaseTerms), moved onto the actor's GPU follow F before its first
// tick: the matrix becomes F, and each term the birth sampled through T
// (velocity terms at step, position terms at motion) is mapped by F x T^-1,
// its linear part, plus its translation once a term that is a point. A
// follow the GPU did not compose this frame is T, and the move is none.
fn rebaseBirth( base: u32, follow: mat4x4f ) {
	let a = records[base].xyz;
	let b = records[base + 1u].xyz;
	let c = records[base + 2u].xyz;
	let terms = records[base + 4u];
	let motion = records[base + 5u];
	let flags = u32( motion.w );
	records[base + 4u] = vec4f( 0.0 );
	records[base + 5u] = vec4f( 0.0, 0.0, 0.0, f32( flags & REBASE_KEEP ) );
	let det = dot( a, cross( b, c ) );
	if ( abs( det ) < MIN_DETERMINANT ) {
		return;
	}
	let inverse = transpose( mat3x3f( cross( b, c ), cross( c, a ), cross( a, b ) ) ) * ( 1.0 / det );
	let linear = mat3x3f( follow[0].xyz, follow[1].xyz, follow[2].xyz ) * inverse;
	let shift = follow[3].xyz - linear * records[base + 3u].xyz;
	let points = f32( flags >> REBASE_POINT_SHIFT );
	let velocity = records[base + 15u];
	records[base + 15u] = vec4f( velocity.xyz - terms.xyz + linear * terms.xyz + terms.w * shift, velocity.w );
	let position = records[base + 6u];
	records[base + 6u] = vec4f( position.xyz - motion.xyz + linear * motion.xyz + points * shift, position.w );
	records[base] = follow[0];
	records[base + 1u] = follow[1];
	records[base + 2u] = follow[2];
	records[base + 3u] = follow[3];
}

// The "v" view mode's basis along velocity (ahead, velocity, side), with
// column 3's x at 1 when it exists: no speed, straight up, or a degenerate
// cross product has none.
fn velocityBasis( velocity: vec3f ) -> mat4x4f {
	let speed = length( velocity );
	if ( !( speed > 0.0 ) ) {
		return mat4x4f();
	}
	let v = velocity / speed;
	if ( v.x == 0.0 && v.y == 1.0 && v.z == 0.0 ) {
		return mat4x4f();
	}
	let across = cross( v, vec3f( 0.0, 1.0, 0.0 ) );
	if ( !( length( across ) > 0.0 ) ) {
		return mat4x4f();
	}
	let side = normalize( across );
	let ahead = cross( v, side );
	if ( !( length( ahead ) > 0.0 ) ) {
		return mat4x4f();
	}
	return mat4x4f(
		vec4f( normalize( ahead ), 0.0 ),
		vec4f( v, 0.0 ),
		vec4f( side, 0.0 ),
		vec4f( 1.0, 0.0, 0.0, 0.0 )
	);
}

// faceEffectMesh (effect-billboard.ts): the palette's rotation replaced by
// the view mode's basis, converted back through the instance matrix,
// keeping the palette's scale and translation.
fn face( palette: mat4x4f, instance: mat4x4f, mode: u32, velocity: vec3f, params: Params ) -> mat4x4f {
	let a = instance[0].xyz;
	let b = instance[1].xyz;
	let c = instance[2].xyz;
	let r0 = cross( b, c );
	let r1 = cross( c, a );
	let r2 = cross( a, b );
	let det = dot( a, r0 );
	if ( abs( det ) < MIN_DETERMINANT ) {
		return palette;
	}
	let p0 = palette[0].xyz;
	let p1 = palette[1].xyz;
	let p2 = palette[2].xyz;
	var axis0 = params.axis0.xyz;
	var axis1 = params.axis1.xyz;
	var axis2 = params.axis2.xyz;
	var kept = false;
	if ( mode == VIEW_V ) {
		let basis = velocityBasis( velocity );
		let valid = basis[3].x != 0.0;
		if ( valid ) {
			axis0 = basis[0].xyz;
			axis1 = basis[1].xyz;
			axis2 = basis[2].xyz;
		}
		if ( !valid ) {
			kept = true;
			axis0 = p0;
			axis1 = p1;
			axis2 = p2;
		}
	}
	let s0 = select( length( p0 ), p0.x, !kept && p0.y == 0.0 && p0.z == 0.0 );
	let s1 = select( length( p1 ), p1.y, !kept && p1.x == 0.0 && p1.z == 0.0 );
	let s2 = select( length( p2 ), p2.z, !kept && p2.x == 0.0 && p2.y == 0.0 );
	let scale = vec3f( length( a ) * s0, length( b ) * s1, length( c ) * s2 );
	return mat4x4f(
		faceColumn( r0, r1, r2, det, axis0, scale.x, palette[0] ),
		faceColumn( r0, r1, r2, det, axis1, scale.y, palette[1] ),
		faceColumn( r0, r1, r2, det, axis2, scale.z, palette[2] ),
		palette[3]
	);
}

// A retained graph row (particle-streams.ts writeRetainedRow) holds its
// graph slot, opacity and slot generation: its clock, follow and pivot are
// its graph's frame, published once for all of the graph's streams, and
// its view axes its pass's header (clock.w names it). False when the slot
// now holds another graph.
fn retainedActor( actor: ptr<function, Actor>, params: ptr<function, Params> ) -> bool {
	let at = GRAPH_VIEW + u32( (*actor).clock.x ) * GRAPH_FRAME;
	let header = u32( (*actor).clock.w ) * GRAPH_VIEW_HEADER;
	let head = graphFrames[at];
	if ( head.z != (*actor).clock.z ) {
		return false;
	}
	(*actor).clock = vec4f( head.x, (*actor).clock.y, head.y, 0.0 );
	let follow = at + GRAPH_FOLLOW;
	(*actor).follow = mat4x4f( graphFrames[follow], graphFrames[follow + 1u], graphFrames[follow + 2u],
		graphFrames[follow + 3u] );
	(*actor).pivot = graphFrames[follow + 4u];
	let view = (*params).shape.w;
	if ( view != VIEW_CAMERA && view != VIEW_Y ) {
		return true;
	}
	let axes = header + select( 0u, GRAPH_VIEW_Y, view == VIEW_Y );
	(*params).axis0 = graphFrames[axes];
	(*params).axis1 = graphFrames[axes + 1u];
	(*params).axis2 = graphFrames[axes + 2u];
	return true;
}

// The RGB an actor's particles are multiplied by: its tint word
// (particle-records.ts particleTintWord, 8 bits a channel plus one), or
// white for the zero word. Port-only, custom.
fn tintOf( word: f32 ) -> vec3f {
	if ( word < 1.0 ) {
		return vec3f( 1.0 );
	}
	let packed = u32( word ) - 1u;
	return vec3f( f32( ( packed >> 16u ) & 255u ), f32( ( packed >> 8u ) & 255u ), f32( packed & 255u ) ) / 255.0;
}

// Record vec4 i of a slot: of the retained batch's graph state page at
// word base, or of the arena's records at vec4 base.
fn rec( graph: bool, base: u32, i: u32 ) -> vec4f {
	if ( graph ) {
		let w = base + i * 4u;
		return bitcast<vec4f>( vec4u( graphStates[w], graphStates[w + 1u], graphStates[w + 2u], graphStates[w + 3u] ) );
	}
	return records[base + i];
}

@compute @workgroup_size(64)
fn main( @builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) local: u32 ) {
	let descriptor = frame[group.x];
	let slot = descriptor.w + local;
	let at = descriptor.x;
	var params = Params( frame[at], bitcast<vec4f>( frame[at + 1u] ), frame[at + 2u],
		bitcast<vec4f>( frame[at + 3u] ), bitcast<vec4f>( frame[at + 4u] ), bitcast<vec4f>( frame[at + 5u] ) );
	if ( slot >= params.shape.y ) {
		return;
	}
	let output = descriptor.z + slot;
	let graph = params.sampling.z == RETAINED_GRAPH;
	var base = ( descriptor.y + slot ) * RECORD_ROW;
	let row = at + 6u + ( slot / params.shape.x ) * ACTOR_ROW;
	var actor = Actor( bitcast<vec4f>( frame[row] ), mat4x4f(
		bitcast<vec4f>( frame[row + 1u] ), bitcast<vec4f>( frame[row + 2u] ),
		bitcast<vec4f>( frame[row + 3u] ), bitcast<vec4f>( frame[row + 4u] ) ), mat4x4f(
		bitcast<vec4f>( frame[row + 5u] ), bitcast<vec4f>( frame[row + 6u] ),
		bitcast<vec4f>( frame[row + 7u] ), bitcast<vec4f>( frame[row + 8u] ) ), bitcast<vec4f>( frame[row + 9u] ) );
	// Read before a retained row's pivot is replaced by its graph frame's.
	let tint = tintOf( actor.pivot.w );
	if ( graph ) {
		// A retained row reads its records in place (its record source); a
		// row on another page is another batch's, and past its count, or
		// with its graph gone, it draws nothing.
		let source = frame[row + GRAPH_SOURCE];
		if ( source.y != descriptor.y ) {
			return;
		}
		let index = slot % params.shape.x;
		if ( index >= source.z || !retainedActor( &actor, &params ) ) {
			instances[output].matrix = mat4x4f();
			return;
		}
		base = source.x + index * RECORD_WORDS;
	}
	let lifetime = params.timing.x;
	let gpuTicks = params.sampling.z == GPU_TICKS;
	let birth = rec( graph, base, 7u ).w;
	var age = actor.clock.x - birth;
	if ( params.timing.y > 0.5 && age >= 0.0 && lifetime > 0.0 ) {
		age = age - floor( age / lifetime ) * lifetime;
	}
	let flags = u32( rec( graph, base, 5u ).w );
	let ended = gpuTicks && birth >= actor.pivot.y;
	if ( ( flags & RECORD_LIVE ) == 0u || age < 0.0 || age >= lifetime || ended ) {
		instances[output].matrix = mat4x4f();
		return;
	}
	if ( gpuTicks && ( flags & RECORD_REBASE ) != 0u ) {
		rebaseBirth( base, actor.follow );
	}
	if ( gpuTicks && params.sampling.w != 0u && ( flags & RECORD_PRESENTED ) != 0u ) {
		advanceTicks( base, min( u32( floor( age * TICKS_PER_SECOND ) ), MAX_FRAME ), at + params.sampling.w );
	}
	let motionFlags = rec( graph, base, 5u );
	let positionTick = rec( graph, base, 6u );
	let positionMotionBirth = rec( graph, base, 7u );
	// A graph ticks as a whole: its fraction is the actor's. A program
	// particle is timed by its own age from the tick it was advanced to.
	var fraction = clamp( actor.clock.z, 0.0, 1.0 );
	if ( params.shape.z == 0u ) {
		fraction = clamp( age * TICKS_PER_SECOND - positionTick.w, 0.0, 1.0 );
	}
	var recordMatrix = mat4x4f( rec( graph, base, 0u ), rec( graph, base, 1u ), rec( graph, base, 2u ), rec( graph, base, 3u ) );
	if ( gpuTicks && actor.pivot.z != 0.0 ) {
		recordMatrix = actor.follow;
	}
	var instance = turn( recordMatrix, rec( graph, base, 4u ), fraction );
	instance[3] = vec4f( recordMatrix[3].xyz + motionFlags.xyz * fraction, recordMatrix[3].w );
	if ( gpuTicks && actor.pivot.z == 0.0 ) {
		instance[3] = vec4f( instance[3].xyz + regionShift( actor.pivot.x, rec( graph, base, 15u ).w ), instance[3].w );
	}
	// followMatrix: turn about the holder's tick position, move, turn the frame.
	let turn3 = mat3x3f( actor.follow[0].xyz, actor.follow[1].xyz, actor.follow[2].xyz );
	if ( ( flags & LINK_TURN ) != 0u ) {
		instance[3] = vec4f( turn3 * ( instance[3].xyz - actor.pivot.xyz ) + actor.pivot.xyz, instance[3].w );
	}
	if ( ( flags & LINK_TRANSLATE ) != 0u ) {
		instance[3] = vec4f( instance[3].xyz + actor.follow[3].xyz, instance[3].w );
	}
	if ( ( flags & LINK_MATRIX ) != 0u ) {
		instance[0] = vec4f( turn3 * instance[0].xyz, instance[0].w );
		instance[1] = vec4f( turn3 * instance[1].xyz, instance[1].w );
		instance[2] = vec4f( turn3 * instance[2].xyz, instance[2].w );
	}
	let presented = ( flags & RECORD_PRESENTED ) != 0u;
	var palette = actor.palette;
	if ( presented ) {
		let scale = rec( graph, base, 8u ).xyz + rec( graph, base, 9u ).xyz * fraction;
		palette[0] = vec4f( palette[0].xyz * scale.x, palette[0].w );
		palette[1] = vec4f( palette[1].xyz * scale.y, palette[1].w );
		palette[2] = vec4f( palette[2].xyz * scale.z, palette[2].w );
		if ( params.shape.z == 0u ) {
			let position = positionTick.xyz + positionMotionBirth.xyz * fraction;
			palette[3] = vec4f( palette[3].xyz + position, palette[3].w );
		}
	}
	if ( params.shape.w != VIEW_NONE ) {
		let velocity = select( vec3f( 0.0 ), rec( graph, base, 15u ).xyz, presented );
		palette = face( palette, instance, params.shape.w, velocity, params );
	}
	if ( presented ) {
		let recordRotation = mat4x4f(
			rec( graph, base, 10u ),
			rec( graph, base, 11u ),
			rec( graph, base, 12u ),
			rec( graph, base, 13u )
		);
		palette = palette * turn( recordRotation, rec( graph, base, 14u ), fraction );
	}
	var color = vec4f( 1.0 );
	var window = vec4f( 1.0, 1.0, 0.0, 0.0 );
	let count = u32( params.timing.w );
	if ( count > 0u ) {
		let at = clamp( age * params.timing.z, 0.0, f32( count - 1u ) );
		let index = u32( floor( at ) );
		let next = min( count - 1u, index + 1u );
		let blend = select( at - f32( index ), 0.0, params.sampling.x == 1u );
		let start = params.sampling.y;
		color = frames[start + index] * ( 1.0 - blend ) + frames[start + next] * blend;
		window = frames[start + count + index];
	}
	color = vec4f( color.rgb * tint, color.a );
	instances[output] = Instance(
		instance,
		vec4f( actor.clock.y, 0.0, 0.0, 0.0 ),
		color,
		window,
		vec4f( 0.0 ),
		vec4f( 0.0 ),
		vec4f( 0.0 )
	);
	bones[output] = palette;
}`;
