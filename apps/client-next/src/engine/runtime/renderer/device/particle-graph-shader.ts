/*
===========================================================================

particle-graph-shader.ts - the EFP element tree, ticked on the GPU

One workgroup advances one particle graph instance from its last tick to
the frame's target tick at the native 20 Hz (A2E980), in the order the
native interpreter keeps within a graph: per tick, retirement of every
live element (AF2A40), release of identities no descendant holds (AF2AC0),
then every emitter parents first, each with its emission (AEFEA0), its
births, its live elements' links (AF13D0) and commands (AF4410). An
instance runs alone, so instances run concurrently; within one, the
simulation is its first thread's alone, as its order decides the random
draws and the slot reuse. The tick ends by writing the records and ribbon
tick frames of the emitters a primitive draws (particle-records.ts
layout), which the particle presentation pass and the ribbon pass read
without the CPU: a slot's are its own, so every thread writes its share.

Each instance draws from its own cursor into the shared CRT table
(particle-program.ts particleRandomTable): INFERENCE, the native cursor
is one for every effect, an order no port that culls or batches
differently can repeat, so a graph's draws are its own from its creation.

Values are float32, as the native stores them; a region shift is added in
float32 too, so positions far from the origin round where the native's
doubles did not. The plan and state words are particle-graph-image.ts.

After its ticks the first thread writes the instance's holder follow
(particle-holder-link.ts) into its graph frame, which the presentation and
ribbon passes read: the holder the step names this frame against the
holder the last tick ran at, which the root slot keeps (its frame, and its
position moved by every region shift since). A holder on a GPU socket job
reaches the step as this frame's composed world (particle-graphs.ts), so
neither the ticks nor the follow wait for a readback.

===========================================================================
*/
import * as I from "@/engine/foundation/animation/particle-graph-image";
import { SPHERE_POS_PARENT, SPHERE_POS_SELF, SPHERE_POS_SIBLING } from "@/engine/foundation/animation/particle-program";
import {
	GRAPH_FRAME_FLOATS,
	GRAPH_FRAME_FOLLOW,
	GRAPH_FRAMES_START,
	RANDOM_TABLE_FLOATS,
	VEC4_FLOATS
} from "./particle-layout";
import { graphRecordsWgsl } from "./particle-graph-records";

// A step's words (particle-graphs.ts writeStep): plan and state word
// offsets, the last tick and the target, the clock's start tick, the
// emission stop (seconds), keep roots, the region shift, the program
// header scale (x, y, z; x is the length unit), the holder transform before
// that scale, then the instance's graph frame slot.
export const STEP_WORDS = 32;
export const STEP_PLAN = 0;
export const STEP_STATE = 1;
export const STEP_FROM = 2;
export const STEP_TARGET = 3;
export const STEP_START = 4;
export const STEP_STOP = 5;
export const STEP_KEEP = 6;
export const STEP_SHIFT_X = 7;
export const STEP_SHIFT_Z = 8;
export const STEP_SCALE = 9;
export const STEP_TRANSFORM = 12;
export const STEP_FRAME = 28;
// The step buffer opens with the step count, then pads to a vec4.
export const STEPS_HEADER = 4;
// Threads a workgroup; one workgroup a step.
export const GRAPH_WORKGROUP = 64;
// The stop of an emission that never stops: WGSL may assume no infinities.
export const NEVER_STOPS = 3.0e38;
export const particleGraphShader = /* wgsl */ `
@group(0) @binding(0) var<storage, read> plan: array<u32>;
@group(0) @binding(1) var<storage, read_write> state: array<u32>;
@group(0) @binding(2) var<storage, read> steps: array<u32>;
@group(0) @binding(3) var<storage, read> table: array<f32>;
@group(0) @binding(4) var<storage, read_write> frames: array<vec4f>;

const TICKS_PER_SECOND = 20.0;
const GRAPH_THREADS = ${GRAPH_WORKGROUP}u;
const TABLE_SIZE = ${RANDOM_TABLE_FLOATS}u;
const NO_SLOT = -1;
const MAX_SPHERE_ATTEMPTS = 5000;
const MAX_TICK_ROTATION = 1.5707963267948966;
const MIN_DETERMINANT = 1e-12;
const TWO_PI = 6.2831854820251465;
// The graph frames' view header and a frame, in vec4s, and a frame's follow.
const FRAMES_VIEW = ${GRAPH_FRAMES_START / VEC4_FLOATS}u;
const FRAME_VEC4S = ${GRAPH_FRAME_FLOATS / VEC4_FLOATS}u;
const FRAME_FOLLOW = ${GRAPH_FRAME_FOLLOW / VEC4_FLOATS}u;

var<private> P: u32;
var<private> S: u32;
var<private> cursor: u32;
var<private> unit: f32;
var<private> clockStart: i32;
var<private> stopSeconds: f32;
var<private> keepRoots: bool;

struct Sample {
	position: vec3f,
	velocity: vec3f,
	scale: vec3f,
}

// ---------------------------------------------------------------- words

fn pw( i: u32 ) -> u32 { return plan[P + i]; }
fn pi( i: u32 ) -> i32 { return bitcast<i32>( plan[P + i] ); }
fn pf( i: u32 ) -> f32 { return bitcast<f32>( plan[P + i] ); }
fn pv3( i: u32 ) -> vec3f { return vec3f( pf( i ), pf( i + 1u ), pf( i + 2u ) ); }
fn pmat( i: u32 ) -> mat4x4f {
	return mat4x4f(
		pf( i ), pf( i + 1u ), pf( i + 2u ), pf( i + 3u ),
		pf( i + 4u ), pf( i + 5u ), pf( i + 6u ), pf( i + 7u ),
		pf( i + 8u ), pf( i + 9u ), pf( i + 10u ), pf( i + 11u ),
		pf( i + 12u ), pf( i + 13u ), pf( i + 14u ), pf( i + 15u ) );
}
fn sw( i: u32 ) -> u32 { return state[S + i]; }
fn si( i: u32 ) -> i32 { return bitcast<i32>( state[S + i] ); }
fn sf( i: u32 ) -> f32 { return bitcast<f32>( state[S + i] ); }
fn setw( i: u32, v: u32 ) { state[S + i] = v; }
fn seti( i: u32, v: i32 ) { state[S + i] = bitcast<u32>( v ); }
fn setf( i: u32, v: f32 ) { state[S + i] = bitcast<u32>( v ); }
fn sv3( i: u32 ) -> vec3f { return vec3f( sf( i ), sf( i + 1u ), sf( i + 2u ) ); }
fn setv3( i: u32, v: vec3f ) { setf( i, v.x ); setf( i + 1u, v.y ); setf( i + 2u, v.z ); }
fn smat( i: u32 ) -> mat4x4f {
	return mat4x4f( sv4( i ), sv4( i + 4u ), sv4( i + 8u ), sv4( i + 12u ) );
}
fn sv4( i: u32 ) -> vec4f { return vec4f( sf( i ), sf( i + 1u ), sf( i + 2u ), sf( i + 3u ) ); }
fn setv4( i: u32, v: vec4f ) { setf( i, v.x ); setf( i + 1u, v.y ); setf( i + 2u, v.z ); setf( i + 3u, v.w ); }
fn setmat( i: u32, m: mat4x4f ) { setv4( i, m[0] ); setv4( i + 4u, m[1] ); setv4( i + 8u, m[2] ); setv4( i + 12u, m[3] ); }

fn ew( n: u32, field: u32 ) -> u32 { return pw( ${I.PLAN_HEADER}u + n * ${I.EMITTER_WORDS}u + field ); }
fn ei( n: u32, field: u32 ) -> i32 { return bitcast<i32>( ew( n, field ) ); }
fn has( n: u32, flag: u32 ) -> bool { return ( ew( n, ${I.E_FLAGS}u ) & flag ) != 0u; }

// A slot's word, by field.
fn sl( s: i32, field: u32 ) -> u32 { return pw( ${I.PLAN_SLOTS}u ) + u32( s ) * ${I.SLOT_WORDS}u + field; }
fn flagsOf( s: i32 ) -> u32 { return sw( sl( s, ${I.SL_FLAGS}u ) ); }
fn alive( s: i32 ) -> bool { return ( flagsOf( s ) & ${I.SLOT_ALIVE}u ) != 0u; }
fn occupied( s: i32 ) -> bool { return ( flagsOf( s ) & ${I.SLOT_OCCUPIED}u ) != 0u; }
fn parentOf( s: i32 ) -> i32 { return si( sl( s, ${I.SL_PARENT}u ) ); }
fn position( s: i32 ) -> vec3f { return sv3( sl( s, ${I.SL_POSITION}u ) ); }
fn setPositionOf( s: i32, v: vec3f ) { setv3( sl( s, ${I.SL_POSITION}u ), v ); }
fn velocity( s: i32 ) -> vec3f { return sv3( sl( s, ${I.SL_VELOCITY}u ) ); }
fn setVelocity( s: i32, v: vec3f ) { setv3( sl( s, ${I.SL_VELOCITY}u ), v ); }
fn origin( s: i32 ) -> vec3f { return sv3( sl( s, ${I.SL_ORIGIN}u ) ); }
fn frameOf( s: i32 ) -> mat4x4f { return smat( sl( s, ${I.SL_MATRIX}u ) ); }
fn setFrame( s: i32, m: mat4x4f ) { setmat( sl( s, ${I.SL_MATRIX}u ), m ); }
fn deltaOf( s: i32 ) -> mat4x4f { return smat( sl( s, ${I.SL_DELTA}u ) ); }
fn count( n: u32 ) -> i32 { return si( pw( ${I.PLAN_COUNTS}u ) + n ); }
fn setCount( n: u32, v: i32 ) { seti( pw( ${I.PLAN_COUNTS}u ) + n, v ); }
fn orderCount( n: u32 ) -> i32 { return si( pw( ${I.PLAN_ORDER_COUNTS}u ) + n ); }
fn setOrderCount( n: u32, v: i32 ) { seti( pw( ${I.PLAN_ORDER_COUNTS}u ) + n, v ); }
fn order( i: i32 ) -> i32 { return si( pw( ${I.PLAN_ORDERS}u ) + u32( i ) ); }
fn setOrder( i: i32, v: i32 ) { seti( pw( ${I.PLAN_ORDERS}u ) + u32( i ), v ); }
fn groupTotal( i: i32 ) -> f32 { return sf( pw( ${I.PLAN_GROUPS}u ) + u32( i ) ); }
fn setGroupTotal( i: i32, v: f32 ) { setf( pw( ${I.PLAN_GROUPS}u ) + u32( i ), v ); }
fn latest( i: i32 ) -> i32 { return si( pw( ${I.PLAN_LATEST}u ) + u32( i ) ); }
fn setLatest( i: i32, v: i32 ) { seti( pw( ${I.PLAN_LATEST}u ) + u32( i ), v ); }
fn base( n: u32 ) -> i32 { return ei( n, ${I.E_BASE}u ); }

fn identity() -> mat4x4f {
	return mat4x4f( 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0 );
}

// A frame table (particle-graph-image.ts frameTable) holds frame.
fn onFrame( at: u32, frame: i32 ) -> bool {
	if ( at == 0u || frame < 0 ) { return false; }
	if ( u32( frame ) >= pw( at ) ) { return false; }
	return pw( at + 1u + u32( frame ) ) == 1u;
}

fn draw() -> f32 {
	cursor = ( cursor + 1u ) % TABLE_SIZE;
	return table[cursor];
}

fn affine( m: mat4x4f, v: vec3f ) -> vec3f { return ( m * vec4f( v, 1.0 ) ).xyz; }

// An affine inverse; a singular frame inverts to itself
// (AF13D0's D3DXMatrixInverse leaves it unwritten).
fn inverseOf( m: mat4x4f ) -> mat4x4f {
	let a = m[0][0]; let b = m[1][0]; let c = m[2][0];
	let d = m[0][1]; let e = m[1][1]; let f = m[2][1];
	let g = m[0][2]; let h = m[1][2]; let i = m[2][2];
	let det = a * ( e * i - f * h ) - b * ( d * i - f * g ) + c * ( d * h - e * g );
	if ( det == 0.0 ) { return m; }
	var o = mat4x4f(
		( e * i - f * h ) / det, ( f * g - d * i ) / det, ( d * h - e * g ) / det, 0.0,
		( c * h - b * i ) / det, ( a * i - c * g ) / det, ( b * g - a * h ) / det, 0.0,
		( b * f - c * e ) / det, ( c * d - a * f ) / det, ( a * e - b * d ) / det, 0.0,
		0.0, 0.0, 0.0, 1.0 );
	let t = -m[3].xyz;
	o[3] = vec4f( o[0].xyz * t.x + o[1].xyz * t.y + o[2].xyz * t.z, 1.0 );
	return o;
}

// An authored absolute frame in the graph's unit: the holder frame it
// replaces carried the program header scale.
fn unitFrame( s: i32 ) {
	if ( unit == 1.0 ) { return; }
	var m = frameOf( s );
	m[0] = vec4f( m[0].xyz * unit, m[0].w );
	m[1] = vec4f( m[1].xyz * unit, m[1].w );
	m[2] = vec4f( m[2].xyz * unit, m[2].w );
	setFrame( s, m );
}

// ------------------------------------------------------------ programs

fn sampleScale( program: u32, at: f32 ) -> vec3f {
	let points = pw( program + ${I.P_SCALE_COUNT}u );
	let knots = pw( program + ${I.P_SCALE}u );
	var right = points - 1u;
	for ( var i = 0u; i < points; i++ ) {
		if ( pf( knots + i * ${I.KNOT_WORDS}u ) >= at ) { right = i; break; }
	}
	let left = select( right - 1u, 0u, right == 0u );
	let a = knots + left * ${I.KNOT_WORDS}u;
	let b = knots + right * ${I.KNOT_WORDS}u;
	var t = 0.0;
	if ( left != right ) { t = clamp( ( at - pf( a ) ) / ( pf( b ) - pf( a ) ), 0.0, 1.0 ); }
	return pv3( a + 1u ) * ( 1.0 - t ) + pv3( b + 1u ) * t;
}

fn coneVector( cone: vec3f, basis: mat4x4f, turned: bool, translate: bool ) -> vec3f {
	let speed = draw() * ( cone.y - cone.x ) + cone.x;
	let polar = draw() * cone.z;
	let azimuth = draw() * TWO_PI;
	let x = -sin( polar ) * speed;
	let v = vec3f( x * cos( azimuth ), cos( polar ) * speed, x * sin( azimuth ) );
	if ( !turned ) { return v * unit; }
	let r = basis[0].xyz * v.x + basis[1].xyz * v.y + basis[2].xyz * v.z;
	return select( r, r + basis[3].xyz, translate );
}

fn spherePoint( radii: vec3f ) -> vec3f {
	var p = vec3f( 0.0 );
	for ( var attempts = 0; attempts < MAX_SPHERE_ATTEMPTS; attempts++ ) {
		let x = ( draw() - 0.5 ) * 2.0;
		let y = ( draw() - 0.5 ) * 2.0;
		let z = ( draw() - 0.5 ) * 2.0;
		p = vec3f( x, y, z );
		if ( dot( p, p ) <= 1.0 ) { break; }
	}
	return p * radii * unit;
}

// particle-program.ts sampleParticle, through basis.
fn sampleParticle( program: u32, basis: mat4x4f ) -> Sample {
	var o = Sample( vec3f( 0.0 ), vec3f( 0.0 ), vec3f( 1.0 ) );
	if ( program == 0u ) { return o; }
	let bits = pw( program + ${I.P_BITS}u );
	let stepCount = pw( program + ${I.P_ORDER_COUNT}u );
	for ( var k = 0u; k < stepCount; k++ ) {
		let op = pw( program + ${I.P_ORDER}u + k );
		let sphere = pi( program + ${I.P_SPHERE_FLAGS}u ) != ${SPHERE_POS_SIBLING};
		if ( op == ${I.OP_SPHERE}u && ( bits & ${I.PB_SPHERE}u ) != 0u && sphere ) {
			o.position = spherePoint( pv3( program + ${I.P_SPHERE}u ) );
		}
		if ( op == ${I.OP_SCALE}u && ( bits & ${I.PB_SCALE}u ) != 0u ) { o.scale = sampleScale( program, draw() ); }
		if ( op == ${I.OP_CONE}u && ( bits & ${I.PB_CONE}u ) != 0u ) {
			let turned = pi( program + ${I.P_CONE_FLAGS}u ) == 2;
			o.velocity = coneVector( pv3( program + ${I.P_CONE}u ), basis, turned, true );
		}
		if ( op == ${I.OP_CONE_FORCE}u && ( bits & ${I.PB_CONE_FORCE}u ) != 0u ) {
			let turned = pi( program + ${I.P_CONE_FORCE_FLAGS}u ) == 2;
			o.velocity += coneVector( pv3( program + ${I.P_CONE_FORCE}u ), basis, turned, true );
		}
		if ( op == ${I.OP_CONE_POS}u && ( bits & ${I.PB_CONE_POS}u ) != 0u ) {
			let flags = pi( program + ${I.P_CONE_POS_FLAGS}u );
			var v = coneVector( pv3( program + ${I.P_CONE_POS}u ), basis, flags == 2 || flags == 7, false );
			if ( flags == 7 ) { v += basis[3].xyz; }
			o.position += v;
		}
	}
	return o;
}

// ------------------------------------------------------------ commands

// The slot depth parents up, stopping at the holder.
fn ancestor( s: i32, depth: i32 ) -> i32 {
	if ( depth <= 0 ) { return NO_SLOT; }
	var result = parentOf( s );
	for ( var n = 1; n < depth && parentOf( result ) != result; n++ ) { result = parentOf( result ); }
	return result;
}

fn attract( s: i32, source: i32, strength: f32 ) {
	let d = position( s ) - position( source );
	let span = length( d );
	if ( !( span > 1e-6 ) ) { return; }
	setVelocity( s, velocity( s ) + d * ( strength * unit / span ) );
}

// AF4410 modes 0..11: an additive origin and an optional frame.
fn setPosition( s: i32, value: vec3f, flag: u32, sibling: i32 ) {
	let originMode = flag % 3u;
	let parent = parentOf( s );
	if ( ( originMode == 2u || flag >= 9u ) && sibling < 0 ) { return; }
	var work = value * unit;
	if ( flag >= 3u ) {
		let basis = select( select( sibling, parent, flag < 9u ), s, flag < 6u );
		work = affine( frameOf( basis ), value );
	}
	var at = position( s );
	if ( originMode == 1u ) { at = position( parent ); }
	if ( originMode == 2u ) { at = position( sibling ); }
	setPositionOf( s, at + work );
}

// SetPosition / SetVelocity / Force; with frames, only those on frame.
fn vectors( s: i32, program: u32, frame: i32, sibling: i32, timed: bool ) {
	if ( program == 0u ) { return; }
	let ops = pw( program + ${I.P_VECTOR_COUNT}u );
	let first = pw( program + ${I.P_VECTORS}u );
	for ( var o = 0u; o < ops; o++ ) {
		let op = first + o * ${I.VECTOR_WORDS}u;
		if ( timed && !onFrame( pw( op + ${I.V_FRAMES}u ), frame ) ) { continue; }
		let kind = pw( op + ${I.V_KIND}u );
		let flag = pw( op + ${I.V_FLAGS}u );
		let value = pv3( op + ${I.V_VALUE}u );
		if ( kind == ${I.VK_POSITION}u ) { setPosition( s, value, flag, sibling ); continue; }
		if ( flag == 3u && sibling < 0 ) { continue; }
		var work = value * unit;
		let basis = select( select( sibling, parentOf( s ), flag == 2u ), s, flag == 1u );
		if ( flag != 0u ) { work = affine( frameOf( basis ), value ); }
		setVelocity( s, work + select( vec3f( 0.0 ), velocity( s ), kind == ${I.VK_FORCE}u ) );
	}
}

// A rotation command: the frame replaced, or a basis turned by it.
fn rotationCommand( s: i32, rotation: mat4x4f, flags: u32, ban: bool, sibling: i32 ) {
	if ( flags == 0u ) { setFrame( s, rotation ); unitFrame( s ); return; }
	let basis = frameOf( select( select( sibling, parentOf( s ), flags == 2u ), s, flags == 1u ) );
	// AF4559 appends BAN frames; AF448A prepends constant rotations.
	if ( flags == 1u && ban ) { setFrame( s, rotation * basis ); return; }
	setFrame( s, basis * rotation );
}

// A random-sample command's sample written into slot s.
fn sampleCommand( s: i32, program: u32, sample: u32, sibling: i32 ) {
	let bits = pw( program + ${I.P_BITS}u );
	let parent = parentOf( s );
	var coneFlags = pi( program + ${I.P_CONE_FLAGS}u );
	if ( coneFlags == ${I.UNSET} ) { coneFlags = pi( program + ${I.P_CONE_FORCE_FLAGS}u ); }
	if ( coneFlags == ${I.UNSET} ) { coneFlags = 0; }
	if ( coneFlags == 3 && sibling < 0 ) { return; }
	var sphereFlags = pi( program + ${I.P_SPHERE_FLAGS}u );
	if ( sphereFlags == ${I.UNSET} ) { sphereFlags = ${SPHERE_POS_PARENT}; }
	let sphere = ( bits & ${I.PB_SPHERE}u ) != 0u;
	if ( sphere && sphereFlags == ${SPHERE_POS_SIBLING} && sibling < 0 ) { return; }
	let basis = select( select( parent, sibling, coneFlags == 3 ), s, coneFlags == 1 );
	let o = sampleParticle( sample, frameOf( basis ) );
	if ( sphere ) {
		let anchor = select( select( parent, sibling, sphereFlags == ${SPHERE_POS_SIBLING} ), s,
			sphereFlags == ${SPHERE_POS_SELF} );
		setPositionOf( s, o.position + position( anchor ) );
	}
	if ( ( bits & ${I.PB_CONE_POS}u ) != 0u ) { setPositionOf( s, o.position + position( s ) ); }
	if ( ( bits & ${I.PB_CONE}u ) != 0u ) { setVelocity( s, o.velocity ); }
	if ( ( bits & ${I.PB_CONE_FORCE}u ) != 0u ) { setVelocity( s, o.velocity + velocity( s ) ); }
	if ( ( bits & ${I.PB_SCALE}u ) != 0u ) { setv3( sl( s, ${I.SL_SCALE}u ), o.scale ); }
}

// A command's program step that is not a sample; false when it samples.
fn programCommand( s: i32, program: u32, age: i32, sibling: i32 ) -> bool {
	let bits = pw( program + ${I.P_BITS}u );
	if ( ( bits & ${I.PB_VECTORS}u ) != 0u ) { vectors( s, program, age, sibling, false ); return true; }
	if ( ( bits & ${I.PB_RVELOCITY}u ) != 0u ) {
		setmat( sl( s, ${I.SL_LOCAL}u ), pmat( pw( program + ${I.P_RVELOCITY}u ) ) );
		return true;
	}
	if ( ( bits & ${I.PB_SPIN}u ) != 0u ) {
		setmat( sl( s, ${I.SL_SHAPE}u ), pmat( pw( program + ${I.P_SPIN}u ) ) );
		return true;
	}
	if ( ( bits & ${I.PB_SHAPE}u ) != 0u ) {
		setmat( sl( s, ${I.SL_ROTATION}u ), pmat( pw( program + ${I.P_SHAPE}u ) ) );
		return true;
	}
	if ( ( bits & ${I.PB_ATTRACTION}u ) != 0u ) {
		attract( s, parentOf( s ), pf( program + ${I.P_ATTRACTION}u ) );
		return true;
	}
	return false;
}

// One command of slot s at age, when it fires.
fn command( s: i32, at: u32, age: i32, sibling: i32 ) {
	if ( !onFrame( pw( at + ${I.C_FRAMES}u ), age ) ) { return; }
	let flags = pw( at + ${I.C_FLAGS}u );
	let rotations = pw( at + ${I.C_ROTATION_COUNT}u );
	if ( rotations > 0u ) {
		if ( flags == 3u && sibling < 0 ) { return; }
		let key = min( u32( age ), rotations - 1u );
		let rotation = pmat( pw( at + ${I.C_ROTATIONS}u ) + key * 16u );
		rotationCommand( s, rotation, flags, pw( at + ${I.C_BAN}u ) == 1u, sibling );
		return;
	}
	let positions = pw( at + ${I.C_POSITION_COUNT}u );
	if ( positions > 0u ) {
		let key = min( u32( age ), positions - 1u );
		setPosition( s, pv3( pw( at + ${I.C_POSITIONS}u ) + key * 3u ), flags, sibling );
		return;
	}
	// Word 0 is the plan header: a command without a program does nothing.
	let program = pw( at + ${I.C_PROGRAM}u );
	if ( program == 0u ) { return; }
	if ( programCommand( s, program, age, sibling ) ) { return; }
	sampleCommand( s, program, pw( at + ${I.C_SAMPLE}u ), sibling );
}

fn commands( s: i32, n: u32, age: i32, sibling: i32 ) {
	let list = ew( n, ${I.E_COMMANDS}u );
	let total = ew( n, ${I.E_COMMAND_COUNT}u );
	for ( var c = 0u; c < total; c++ ) { command( s, list + c * ${I.COMMAND_WORDS}u, age, sibling ); }
}

// ---------------------------------------------------------------- tick

// AF13D0's links for slot s on a tick: keep its origin, turn its position
// about the position ancestor, take the matrix ancestor's turn, turn its
// velocity, carry it by the follow ancestor's move.
fn linkElement( s: i32, n: u32, motion: bool ) {
	let local = motion && has( n, ${I.F_LOCAL_MOTION}u );
	if ( has( n, ${I.F_WORLD}u ) ) {
		if ( local ) { setFrame( s, frameOf( s ) * smat( sl( s, ${I.SL_LOCAL}u ) ) ); }
		return;
	}
	if ( has( n, ${I.F_KEEP_ORIGIN}u ) ) { setv3( sl( s, ${I.SL_ORIGIN}u ), position( s ) ); }
	let positionParent = ancestor( s, ei( n, ${I.E_POSITION_DEPTH}u ) );
	let matrixParent = ancestor( s, max( 0, ei( n, ${I.E_MATRIX_DEPTH}u ) ) );
	let velocityParent = ancestor( s, ei( n, ${I.E_VELOCITY_DEPTH}u ) );
	let follow = ancestor( s, ei( n, ${I.E_FOLLOW_DEPTH}u ) );
	if ( positionParent >= 0 ) {
		let pivot = origin( positionParent );
		setPositionOf( s, affine( deltaOf( positionParent ), position( s ) - pivot ) + pivot );
	}
	if ( matrixParent >= 0 ) { setFrame( s, deltaOf( matrixParent ) * frameOf( s ) ); }
	if ( local ) { setFrame( s, frameOf( s ) * smat( sl( s, ${I.SL_LOCAL}u ) ) ); }
	if ( velocityParent >= 0 ) { setVelocity( s, affine( deltaOf( velocityParent ), velocity( s ) ) ); }
	if ( follow >= 0 ) { setPositionOf( s, position( s ) + position( follow ) - origin( follow ) ); }
}

// advanceParticle for one program frame: velocity, and the random scale
// on its frames.
fn advanceMotion( s: i32, n: u32 ) {
	let frame = si( sl( s, ${I.SL_FRAMES}u ) ) + 1;
	setPositionOf( s, position( s ) + velocity( s ) );
	let program = select( ew( n, ${I.E_PROGRAM}u ), 0u, has( n, ${I.F_COMMANDS}u ) );
	seti( sl( s, ${I.SL_FRAMES}u ), frame );
	if ( program == 0u || ( pw( program + ${I.P_BITS}u ) & ${I.PB_SCALE}u ) == 0u || frame >= 32 ) { return; }
	if ( ( pw( program + ${I.P_SCALE_FRAMES}u ) & ( 1u << u32( frame ) ) ) == 0u ) { return; }
	setv3( sl( s, ${I.SL_SCALE}u ), sampleScale( program, draw() ) );
}

fn groupEntry( n: u32, parent: i32 ) -> i32 {
	let up = ei( n, ${I.E_PARENT}u );
	if ( up < 0 ) { return ei( n, ${I.E_GROUPS}u ); }
	return ei( n, ${I.E_GROUPS}u ) + parent - base( u32( up ) );
}

fn removeOrder( n: u32, s: i32 ) {
	let first = ei( n, ${I.E_ORDERS}u );
	let total = orderCount( n );
	var k = 0;
	while ( k < total && order( first + k ) != s ) { k++; }
	if ( k == total ) { return; }
	for ( var i = k; i + 1 < total; i++ ) { setOrder( first + i, order( first + i + 1 ) ); }
	setOrderCount( n, total - 1 );
}

// AF2AC0: an identity released; a dead parent whose last child this was
// follows.
fn release( first: i32, emitter: u32 ) {
	var s = first;
	var n = i32( emitter );
	loop {
		setw( sl( s, ${I.SL_FLAGS}u ), flagsOf( s ) | ${I.SLOT_RELEASED}u );
		if ( ei( u32( n ), ${I.E_ORDERS}u ) >= 0 ) { removeOrder( u32( n ), s ); }
		let parent = parentOf( s );
		let children = si( sl( parent, ${I.SL_CHILDREN}u ) ) - 1;
		seti( sl( parent, ${I.SL_CHILDREN}u ), children );
		n = ei( u32( n ), ${I.E_PARENT}u );
		let held = ( flagsOf( parent ) & ( ${I.SLOT_ALIVE}u | ${I.SLOT_RELEASED}u ) ) != 0u;
		if ( n < 0 || held || children != 0 ) { return; }
		s = parent;
	}
}

fn shiftSlots( shift: vec3f ) {
	let emitters = pw( ${I.PLAN_EMITTERS}u );
	for ( var n = 0u; n < emitters; n++ ) {
		for ( var s = base( n ); s < base( n ) + count( n ); s++ ) {
			if ( !occupied( s ) ) { continue; }
			setPositionOf( s, position( s ) + shift );
			setv3( sl( s, ${I.SL_ORIGIN}u ), origin( s ) + shift );
			setv3( sl( s, ${I.SL_PREVIOUS}u ), sv3( sl( s, ${I.SL_PREVIOUS}u ) ) + shift );
		}
	}
	setPositionOf( ${I.ROOT_SLOT}, position( ${I.ROOT_SLOT} ) + shift );
}

fn snapshotSlot( s: i32, entry: i32 ) {
	let at = pw( ${I.PLAN_SNAPSHOTS}u ) + u32( entry ) * ${I.SNAPSHOT_WORDS}u;
	setv3( at + ${I.SN_SCALE}u, sv3( sl( s, ${I.SL_SCALE}u ) ) );
	setmat( at + ${I.SN_ROTATION}u, smat( sl( s, ${I.SL_ROTATION}u ) ) );
	setmat( at + ${I.SN_MATRIX}u, frameOf( s ) );
	setw( sl( s, ${I.SL_FLAGS}u ), flagsOf( s ) | ${I.SLOT_SNAPSHOT}u );
}

fn running( tick: i32 ) -> bool { return f32( clockStart + tick ) / TICKS_PER_SECOND < stopSeconds; }

// The start of a tick for live slot s of emitter n: its previous
// position and tick pose, its clock (a loop moves it on), its death.
fn retireSlot( n: u32, s: i32, b: i32, tick: i32 ) {
	setv3( sl( s, ${I.SL_PREVIOUS}u ), position( s ) );
	let snapshots = ei( n, ${I.E_SNAPSHOTS}u );
	let frames = ei( n, ${I.E_FRAMES}u );
	if ( snapshots >= 0 ) { snapshotSlot( s, snapshots + b ); }
	var clock = si( sl( s, ${I.SL_CLOCK}u ) );
	let root = ei( n, ${I.E_PARENT}u ) < 0;
	let loops = has( n, ${I.F_LOOP}u ) || ( keepRoots && root && running( tick ) );
	if ( loops && frames > 0 && tick - clock >= frames ) { clock += ( tick - clock ) / frames * frames; }
	seti( sl( s, ${I.SL_CLOCK}u ), clock );
	let age = tick - clock;
	seti( sl( s, ${I.SL_AGE}u ), age );
	if ( age < frames ) { return; }
	setw( sl( s, ${I.SL_FLAGS}u ), flagsOf( s ) & ~${I.SLOT_ALIVE}u );
	if ( has( n, ${I.F_EMISSION}u ) ) {
		let entry = groupEntry( n, parentOf( s ) );
		setGroupTotal( entry, groupTotal( entry ) - 1.0 );
	}
	setv3( sl( s, ${I.SL_ORIGIN}u ), position( s ) );
	setmat( sl( s, ${I.SL_DELTA}u ), identity() );
}

fn retireSlots( tick: i32 ) {
	let emitters = pw( ${I.PLAN_EMITTERS}u );
	for ( var n = 0u; n < emitters; n++ ) {
		for ( var b = 0; b < count( n ); b++ ) {
			if ( alive( base( n ) + b ) ) { retireSlot( n, base( n ) + b, b, tick ); }
		}
	}
}

fn releaseSlots() {
	let emitters = pw( ${I.PLAN_EMITTERS}u );
	let mask = ${I.SLOT_OCCUPIED}u | ${I.SLOT_ALIVE}u | ${I.SLOT_RELEASED}u;
	for ( var n = 0u; n < emitters; n++ ) {
		for ( var s = base( n ); s < base( n ) + count( n ); s++ ) {
			let free = ( flagsOf( s ) & mask ) == ${I.SLOT_OCCUPIED}u && si( sl( s, ${I.SL_CHILDREN}u ) ) == 0;
			if ( free ) { release( s, n ); }
		}
	}
}

// particle-emission.ts particleEmission on the parent's integer frame:
// the births it makes, the accumulator updated.
fn emission( n: u32, entry: i32, parentAge: i32 ) -> i32 {
	let age = parentAge - ei( n, ${I.E_EMIT_START}u );
	let period = ei( n, ${I.E_EMIT_PERIOD}u );
	if ( age >= ei( n, ${I.E_EMIT_DURATION}u ) || age < 0 || period <= 0 || age % period != 0 ) { return 0; }
	let total = groupTotal( entry );
	let rate = bitcast<f32>( ew( n, ${I.E_EMIT_RATE}u ) );
	let next = min( f32( ei( n, ${I.E_EMIT_LIMIT}u ) ), total + rate );
	setGroupTotal( entry, next );
	return i32( trunc( next ) ) - i32( trunc( total ) );
}

// The first released slot of emitter n, else its next new one.
fn reserveSlot( n: u32 ) -> i32 {
	let used = count( n );
	for ( var b = 0; b < used; b++ ) {
		if ( ( flagsOf( base( n ) + b ) & ${I.SLOT_RELEASED}u ) != 0u ) { return b; }
	}
	return used;
}

// Each live group of emitter n emits; each birth reserves its slot.
fn emitGroups( n: u32, tick: i32 ) {
	let up = ei( n, ${I.E_PARENT}u );
	let groups = select( orderCount( u32( max( up, 0 ) ) ), 1, up < 0 );
	let first = select( ei( u32( max( up, 0 ) ), ${I.E_ORDERS}u ), 0, up < 0 );
	for ( var k = 0; k < groups; k++ ) {
		let parent = select( order( first + k ), ${I.ROOT_SLOT}, up < 0 );
		if ( !alive( parent ) ) { continue; }
		let births = emission( n, groupEntry( n, parent ), si( sl( parent, ${I.SL_AGE}u ) ) );
		for ( var c = 0; c < births; c++ ) {
			let slot = reserveSlot( n );
			if ( slot >= ei( n, ${I.E_SLOTS}u ) ) { return; }
			let s = base( n ) + slot;
			setw( sl( s, ${I.SL_FLAGS}u ), 0u );
			seti( sl( s, ${I.SL_BIRTH}u ), tick );
			seti( sl( s, ${I.SL_PARENT}u ), parent );
			setCount( n, max( count( n ), slot + 1 ) );
		}
	}
}

fn latestKey( n: u32, parent: i32 ) -> i32 {
	let up = ei( n, ${I.E_PARENT}u );
	return select( parent - base( u32( max( up, 0 ) ) ), 0, up < 0 );
}

// Each live element's predecessor of the same parent in birth order.
fn findSiblings( n: u32 ) {
	let up = ei( n, ${I.E_PARENT}u );
	let parents = select( ei( u32( max( up, 0 ) ), ${I.E_SLOTS}u ), 1, up < 0 );
	for ( var i = 0; i < parents; i++ ) { setLatest( i, NO_SLOT ); }
	let first = ei( n, ${I.E_ORDERS}u );
	for ( var k = 0; k < orderCount( n ); k++ ) {
		let s = order( first + k );
		if ( !alive( s ) ) { continue; }
		let at = latestKey( n, parentOf( s ) );
		seti( sl( s, ${I.SL_SIBLING}u ), latest( at ) );
		setLatest( at, s );
	}
}

// A newborn's counters and links.
fn bornLinks( n: u32, s: i32, b: i32, parent: i32 ) {
	setw( sl( s, ${I.SL_FLAGS}u ), ${I.SLOT_OCCUPIED}u | ${I.SLOT_ALIVE}u );
	setCount( n, max( count( n ), b + 1 ) );
	setw( sl( s, ${I.SL_LINK}u ), 0u );
	let serial = si( ${I.ST_SERIAL}u ) + 1;
	seti( ${I.ST_SERIAL}u, serial );
	seti( sl( s, ${I.SL_SERIAL}u ), serial );
	seti( sl( s, ${I.SL_CLOCK}u ), si( sl( s, ${I.SL_BIRTH}u ) ) );
	seti( sl( s, ${I.SL_AGE}u ), 0 );
	seti( sl( s, ${I.SL_FRAMES}u ), 0 );
	seti( sl( s, ${I.SL_CHILDREN}u ), 0 );
	seti( sl( s, ${I.SL_PARENT}u ), parent );
	if ( has( n, ${I.F_SIBLING}u ) ) { setLatest( latestKey( n, parent ), s ); }
	seti( sl( parent, ${I.SL_CHILDREN}u ), si( sl( parent, ${I.SL_CHILDREN}u ) ) + 1 );
	let children = ew( n, ${I.E_CHILDREN}u );
	for ( var c = 0u; c < ew( n, ${I.E_CHILD_COUNT}u ); c++ ) {
		setGroupTotal( ei( pw( children + c ), ${I.E_GROUPS}u ) + b, 0.0 );
	}
	let first = ei( n, ${I.E_ORDERS}u );
	if ( first < 0 ) { return; }
	setOrder( first + orderCount( n ), s );
	setOrderCount( n, orderCount( n ) + 1 );
}

// A newborn's frame: the parent's, translation only, or authored.
fn bornFrame( n: u32, s: i32, parent: i32 ) {
	setFrame( s, frameOf( parent ) );
	setmat( sl( s, ${I.SL_DELTA}u ), identity() );
	setv3( sl( s, ${I.SL_ORIGIN}u ), position( parent ) );
	setmat( sl( s, ${I.SL_LOCAL}u ), identity() );
	setmat( sl( s, ${I.SL_SHAPE}u ), identity() );
	if ( ei( n, ${I.E_MATRIX_DEPTH}u ) < 0 ) {
		var m = identity();
		m[3] = frameOf( s )[3];
		setFrame( s, m );
		unitFrame( s );
	}
	let matrix = ew( n, ${I.E_MATRIX}u );
	if ( matrix != 0u && !has( n, ${I.F_COMMANDS}u ) ) { setFrame( s, pmat( matrix ) ); unitFrame( s ); }
}

// Slot s, emitter n's slot b, born from parent (sibling its predecessor).
fn bornSlot( n: u32, b: i32, parent: i32, sibling: i32 ) {
	let s = base( n ) + b;
	let program = select( ew( n, ${I.E_PROGRAM}u ), 0u, has( n, ${I.F_COMMANDS}u ) );
	let o = sampleParticle( program, frameOf( parent ) );
	var inherited = velocity( parent );
	setPositionOf( s, o.position + position( parent ) );
	setv3( sl( s, ${I.SL_PREVIOUS}u ), position( s ) );
	setVelocity( s, o.velocity );
	setv3( sl( s, ${I.SL_SCALE}u ), o.scale );
	var rotation = identity();
	if ( program != 0u && ( pw( program + ${I.P_BITS}u ) & ${I.PB_SHAPE}u ) != 0u ) {
		rotation = pmat( pw( program + ${I.P_SHAPE}u ) );
	}
	setmat( sl( s, ${I.SL_ROTATION}u ), rotation );
	bornLinks( n, s, b, parent );
	bornFrame( n, s, parent );
	let follow = ancestor( s, ei( n, ${I.E_FOLLOW_DEPTH}u ) );
	if ( follow >= 0 ) { inherited -= velocity( follow ); }
	setPositionOf( s, position( s ) + inherited );
	let cone = program != 0u && ( pw( program + ${I.P_BITS}u ) & ${I.PB_CONE}u ) != 0u;
	if ( has( n, ${I.F_COMMANDS}u ) || !cone ) { setVelocity( s, velocity( s ) + inherited ); }
	if ( program != 0u && ( pw( program + ${I.P_BITS}u ) & ${I.PB_VECTORS}u ) != 0u ) {
		vectors( s, program, 0, sibling, true );
	}
}

// The keyframe of a table of count entries at age.
fn keyAt( age: i32, total: u32 ) -> u32 { return min( u32( age ), total - 1u ); }

// The per-frame steps of a live slot: links, commands, update program,
// keyframes and frame turn.
fn liveSlot( n: u32, s: i32, parent: i32, sibling: i32 ) {
	let age = si( sl( s, ${I.SL_AGE}u ) );
	setw( sl( s, ${I.SL_LINK}u ), ew( n, ${I.E_ROOT_LINK}u ) );
	commands( s, n, age, sibling );
	let commanded = has( n, ${I.F_COMMANDS}u );
	let program = select( ew( n, ${I.E_PROGRAM}u ), 0u, commanded );
	let bits = select( 0u, pw( program + ${I.P_BITS}u ), program != 0u );
	if ( ( bits & ${I.PB_RVELOCITY}u ) != 0u && onFrame( ew( n, ${I.E_ROTATION_FRAMES}u ), age ) ) {
		setmat( sl( s, ${I.SL_LOCAL}u ), pmat( pw( program + ${I.P_RVELOCITY}u ) ) );
	}
	if ( ( bits & ${I.PB_SPIN}u ) != 0u && onFrame( ew( n, ${I.E_SPIN_FRAMES}u ), age ) ) {
		setmat( sl( s, ${I.SL_SHAPE}u ), pmat( pw( program + ${I.P_SPIN}u ) ) );
	}
	if ( ( bits & ${I.PB_ATTRACTION}u ) != 0u && onFrame( ew( n, ${I.E_ATTRACTION_FRAMES}u ), age ) ) {
		attract( s, parent, pf( program + ${I.P_ATTRACTION}u ) );
	}
	let scales = ew( n, ${I.E_SCALE_COUNT}u );
	if ( scales > 0u ) { setv3( sl( s, ${I.SL_SCALE}u ), pv3( ew( n, ${I.E_SCALES}u ) + keyAt( age, scales ) * 3u ) ); }
	let positions = ew( n, ${I.E_POSITION_COUNT}u );
	if ( !commanded && positions > 0u ) {
		let at = pv3( ew( n, ${I.E_POSITIONS}u ) + keyAt( age, positions ) * 3u );
		setPositionOf( s, affine( frameOf( parent ), at ) + position( parent ) );
	}
	let rotations = ew( n, ${I.E_ROTATION_COUNT}u );
	if ( !commanded && rotations > 0u ) {
		setFrame( s, pmat( ew( n, ${I.E_ROTATIONS}u ) + keyAt( age, rotations ) * 16u ) );
		unitFrame( s );
	}
}

// The slot's parent for this tick, or NO_SLOT.
fn tickParent( n: u32, s: i32, b: i32 ) -> i32 {
	if ( has( n, ${I.F_EMISSION}u ) ) { return parentOf( s ); }
	let up = ei( n, ${I.E_PARENT}u );
	if ( up < 0 ) { return ${I.ROOT_SLOT}; }
	let at = pi( ew( n, ${I.E_BIRTHS}u ) + ew( n, ${I.E_BIRTH_COUNT}u ) + u32( b ) );
	if ( at < 0 || at >= count( u32( up ) ) || !occupied( base( u32( up ) ) + at ) ) { return NO_SLOT; }
	return base( u32( up ) ) + at;
}

// The slot's predecessor for its commands, or NO_SLOT.
fn tickSibling( n: u32, s: i32, b: i32, parent: i32, existing: bool ) -> i32 {
	if ( has( n, ${I.F_EMISSION}u ) ) {
		if ( !has( n, ${I.F_SIBLING}u ) ) { return NO_SLOT; }
		if ( !existing ) { return latest( latestKey( n, parent ) ); }
		return select( NO_SLOT, si( sl( s, ${I.SL_SIBLING}u ) ), alive( s ) );
	}
	if ( b == 0 ) { return NO_SLOT; }
	let parents = ew( n, ${I.E_BIRTHS}u ) + ew( n, ${I.E_BIRTH_COUNT}u );
	let same = pi( parents + u32( b - 1 ) ) == pi( parents + u32( b ) );
	return select( NO_SLOT, s - 1, same && occupied( s - 1 ) );
}

// An existing live slot's tick: links, motion, spin, timed vectors.
fn advanceSlot( n: u32, s: i32, sibling: i32 ) {
	linkElement( s, n, true );
	advanceMotion( s, n );
	if ( has( n, ${I.F_SHAPE_MOTION}u ) ) {
		setmat( sl( s, ${I.SL_ROTATION}u ), smat( sl( s, ${I.SL_ROTATION}u ) ) * smat( sl( s, ${I.SL_SHAPE}u ) ) );
	}
	let program = select( ew( n, ${I.E_PROGRAM}u ), 0u, has( n, ${I.F_COMMANDS}u ) );
	if ( program != 0u && ( pw( program + ${I.P_BITS}u ) & ${I.PB_VECTORS}u ) != 0u ) {
		vectors( s, program, si( sl( s, ${I.SL_AGE}u ) ), sibling, true );
	}
}

// The age of slot s on tick, or -1 when it does not tick.
fn slotAge( n: u32, s: i32, tick: i32, existing: bool ) -> i32 {
	if ( existing ) { return si( sl( s, ${I.SL_AGE}u ) ); }
	let birth = si( sl( s, ${I.SL_BIRTH}u ) );
	let elapsed = tick - birth;
	let frames = ei( n, ${I.E_FRAMES}u );
	if ( !running( birth ) ) { return -1; }
	if ( has( n, ${I.F_LOOP}u ) && elapsed >= 0 && frames > 0 ) { return elapsed % frames; }
	return elapsed;
}

// The end of a slot's tick: a live one's pose, an expired holder's links.
fn finishSlot( n: u32, s: i32, b: i32, tick: i32, age: i32, kept: bool, previous: mat4x4f ) {
	if ( age < ei( n, ${I.E_FRAMES}u ) ) {
		if ( kept ) { setmat( sl( s, ${I.SL_DELTA}u ), frameOf( s ) * inverseOf( previous ) ); }
		seti( sl( s, ${I.SL_FRAMES}u ), age );
		if ( si( sl( s, ${I.SL_BIRTH}u ) ) != tick ) { return; }
		setv3( sl( s, ${I.SL_PREVIOUS}u ), position( s ) );
		let snapshots = ei( n, ${I.E_SNAPSHOTS}u );
		if ( snapshots >= 0 ) { snapshotSlot( s, snapshots + b ); }
		return;
	}
	if ( si( sl( s, ${I.SL_CHILDREN}u ) ) > 0 ) {
		// AF2A40 keeps an expired element on the matrix list AF13D0 walks
		// until its last child is released: its links carry its children.
		linkElement( s, n, false );
		if ( kept ) { setmat( sl( s, ${I.SL_DELTA}u ), frameOf( s ) * inverseOf( previous ) ); }
		else { setmat( sl( s, ${I.SL_DELTA}u ), identity() ); }
		return;
	}
	setv3( sl( s, ${I.SL_ORIGIN}u ), position( s ) );
	setmat( sl( s, ${I.SL_DELTA}u ), identity() );
}

// One slot of emitter n on tick: its birth, live update, or the links of
// an expired element that still holds children.
fn tickSlot( n: u32, b: i32, tick: i32 ) {
	let s = base( n ) + b;
	let existing = occupied( s );
	let age = slotAge( n, s, tick, existing );
	if ( age < 0 ) { return; }
	let parent = tickParent( n, s, b );
	if ( parent < 0 ) { return; }
	let kept = has( n, ${I.F_KEEP_MATRIX}u ) && existing;
	let previous = frameOf( s );
	let sibling = tickSibling( n, s, b, parent, existing );
	let frames = ei( n, ${I.E_FRAMES}u );
	if ( !existing ) { bornSlot( n, b, parent, sibling ); }
	else if ( age < frames ) { advanceSlot( n, s, sibling ); }
	if ( age < frames ) { liveSlot( n, s, parent, sibling ); }
	finishSlot( n, s, b, tick, age, kept, previous );
}

fn tickEmitter( n: u32, tick: i32 ) {
	let emits = has( n, ${I.F_EMISSION}u );
	if ( emits && running( tick ) ) { emitGroups( n, tick ); }
	if ( has( n, ${I.F_SIBLING}u ) ) { findSiblings( n ); }
	let births = select( i32( ew( n, ${I.E_BIRTH_COUNT}u ) ), count( n ), emits );
	for ( var b = 0; b < births; b++ ) { tickSlot( n, b, tick ); }
}

${graphRecordsWgsl}
// ---------------------------------------------------------------- main

// The holder's frame and turn for a call that ticks (advanceParticleGraph).
fn holdTransform( transform: mat4x4f ) {
	let previous = frameOf( ${I.ROOT_SLOT} );
	var m = transform;
	m[3] = vec4f( 0.0, 0.0, 0.0, m[3].w );
	setFrame( ${I.ROOT_SLOT}, m );
	setmat( sl( ${I.ROOT_SLOT}, ${I.SL_DELTA}u ), m * inverseOf( previous ) );
}

// One tick of the holder and every emitter.
fn tickGraph( tick: i32, last: i32, transform: mat4x4f, held: vec3f ) {
	let root = ${I.ROOT_SLOT};
	setv3( sl( root, ${I.SL_ORIGIN}u ), select( held, transform[3].xyz, last < 0 ) );
	setPositionOf( root, transform[3].xyz );
	if ( tick > last + 1 ) {
		setv3( sl( root, ${I.SL_ORIGIN}u ), position( root ) );
		setmat( sl( root, ${I.SL_DELTA}u ), identity() );
	}
	seti( sl( root, ${I.SL_AGE}u ), tick );
	retireSlots( tick );
	releaseSlots();
	let emitters = pw( ${I.PLAN_EMITTERS}u );
	for ( var n = 0u; n < emitters; n++ ) { tickEmitter( n, tick ); }
}

fn stepWord( at: u32 ) -> f32 { return bitcast<f32>( steps[at] ); }

// The holder this step names: its transform under the program header scale
// (character-emitters.ts graphHolderTransform's rule).
fn stepTransform( at: u32 ) -> mat4x4f {
	var m: mat4x4f;
	for ( var c = 0u; c < 4u; c++ ) {
		let w = at + ${STEP_TRANSFORM}u + c * 4u;
		m[c] = vec4f( stepWord( w ), stepWord( w + 1u ), stepWord( w + 2u ), stepWord( w + 3u ) );
	}
	let scale = vec3f( stepWord( at + ${STEP_SCALE}u ), stepWord( at + ${STEP_SCALE}u + 1u ),
		stepWord( at + ${STEP_SCALE}u + 2u ) );
	for ( var c = 0u; c < 3u; c++ ) { m[c] = vec4f( m[c].xyz * scale[c], m[c].w ); }
	return m;
}

// The holder's motion since the last tick (holderFollow): its turn, the
// current 3x3 times the inverse of the tick's (identity when that one is
// degenerate), its move from the root's position, and that position as the
// turn's pivot.
fn writeFollow( at: u32, holder: mat4x4f ) {
	let tick = frameOf( ${I.ROOT_SLOT} );
	let pivot = position( ${I.ROOT_SLOT} );
	let a = tick[0][0]; let b = tick[1][0]; let c = tick[2][0];
	let d = tick[0][1]; let e = tick[1][1]; let f = tick[2][1];
	let g = tick[0][2]; let h = tick[1][2]; let i = tick[2][2];
	let det = a * ( e * i - f * h ) - b * ( d * i - f * g ) + c * ( d * h - e * g );
	var inverse = mat3x3f( 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0 );
	if ( abs( det ) >= MIN_DETERMINANT ) {
		inverse = mat3x3f(
			( e * i - f * h ) / det, ( f * g - d * i ) / det, ( d * h - e * g ) / det,
			( c * h - b * i ) / det, ( a * i - c * g ) / det, ( b * g - a * h ) / det,
			( b * f - c * e ) / det, ( c * d - a * f ) / det, ( a * e - b * d ) / det );
	}
	let turn = mat3x3f( holder[0].xyz, holder[1].xyz, holder[2].xyz ) * inverse;
	let o = FRAMES_VIEW + steps[at + ${STEP_FRAME}u] * FRAME_VEC4S + FRAME_FOLLOW;
	frames[o] = vec4f( turn[0], 0.0 );
	frames[o + 1u] = vec4f( turn[1], 0.0 );
	frames[o + 2u] = vec4f( turn[2], 0.0 );
	frames[o + 3u] = vec4f( holder[3].xyz - pivot, 1.0 );
	frames[o + 4u] = vec4f( pivot, 0.0 );
}

// Step at's words into this thread's privates.
fn loadStep( at: u32 ) {
	P = steps[at + ${STEP_PLAN}u];
	S = steps[at + ${STEP_STATE}u];
	clockStart = bitcast<i32>( steps[at + ${STEP_START}u] );
	stopSeconds = bitcast<f32>( steps[at + ${STEP_STOP}u] );
	keepRoots = steps[at + ${STEP_KEEP}u] != 0u;
	unit = stepWord( at + ${STEP_SCALE}u );
}

// The instance's shift and ticks up to the step's target, in order.
fn advance( at: u32 ) {
	let last = bitcast<i32>( steps[at + ${STEP_FROM}u] );
	let goal = bitcast<i32>( steps[at + ${STEP_TARGET}u] );
	cursor = sw( ${I.ST_INDEX}u );
	let shift = vec3f( bitcast<f32>( steps[at + ${STEP_SHIFT_X}u] ), 0.0, bitcast<f32>( steps[at + ${STEP_SHIFT_Z}u] ) );
	if ( any( shift != vec3f( 0.0 ) ) ) { shiftSlots( shift ); }
	let transform = stepTransform( at );
	if ( goal > last ) {
		let held = position( ${I.ROOT_SLOT} );
		holdTransform( transform );
		for ( var t = last + 1; t <= goal; t++ ) { tickGraph( t, last, transform, held ); }
	}
	setw( ${I.ST_INDEX}u, cursor );
	writeFollow( at, transform );
}

@compute @workgroup_size( ${GRAPH_WORKGROUP} )
fn main( @builtin( workgroup_id ) group: vec3u, @builtin( local_invocation_index ) local: u32 ) {
	if ( group.x >= steps[0] ) { return; }
	let at = ${STEPS_HEADER}u + group.x * ${STEP_WORDS}u;
	loadStep( at );
	if ( local == 0u ) { advance( at ); }
	storageBarrier();
	writeTickRecords( local );
}
`;
