/*
===========================================================================

particle-graph-records.ts - what a GPU particle graph tick publishes

The WGSL a graph tick ends with (particle-graph-shader.ts includes it):
the records and ribbon tick frames of every emitter a primitive draws,
written into the instance's state in the particle-records.ts layout, so
the particle presentation pass and the ribbon pass read them without the
CPU. Each record carries the tick pose, its motion since the previous
tick and the rotation step the tick took (tickRotationStep), so a frame
between ticks continues it by its fraction.

The fragment uses the kernel's state accessors and slot helpers; it is a
module of its own because the simulation and what it publishes change
for different reasons.

===========================================================================
*/
import * as I from "@/engine/foundation/animation/particle-graph-image";
import { LINK_MATRIX, LINK_TRANSLATE, LINK_TURN } from "@/engine/foundation/animation/particle-holder-link";
import {
	PARTICLE_RECORD,
	RECORD_BIRTH,
	RECORD_FLAGS,
	RECORD_LIVE,
	RECORD_MATRIX,
	RECORD_MATRIX_STEP,
	RECORD_MOTION,
	RECORD_PRESENTED,
	RECORD_ROTATION,
	RECORD_ROTATION_STEP,
	RECORD_SCALE,
	RECORD_SCALE_MOTION,
	RECORD_TICK,
	RECORD_VELOCITY,
	RIBBON_MOTION,
	RIBBON_STEP,
	RIBBON_TICK
} from "@/engine/foundation/animation/particle-records";

// The ribbon tick frame's live word (particle-records.ts RIBBON_TICK).
const RIBBON_LIVE = 7;

export const graphRecordsWgsl = /* wgsl */ `
// ------------------------------------------------------------- records

// particle-presentation.ts tickRotationStep: the rotation the last tick
// took from previous to current, as axis and angle; 0 when it did not
// turn, or its step is no rotation or too large to be motion.
fn tickRotationStep( previous: mat4x4f, current: mat4x4f ) -> vec4f {
	let p = mat3x3f( previous[0].xyz, previous[1].xyz, previous[2].xyz );
	let c = mat3x3f( current[0].xyz, current[1].xyz, current[2].xyz );
	if ( all( p[0] == c[0] ) && all( p[1] == c[1] ) && all( p[2] == c[2] ) ) { return vec4f( 0.0 ); }
	let det = determinant( p );
	if ( !( abs( det ) >= MIN_DETERMINANT ) ) { return vec4f( 0.0 ); }
	let inverse = mat3x3f(
		vec3f( p[1].y * p[2].z - p[2].y * p[1].z, p[2].y * p[0].z - p[0].y * p[2].z, p[0].y * p[1].z - p[1].y * p[0].z ),
		vec3f( p[2].x * p[1].z - p[1].x * p[2].z, p[0].x * p[2].z - p[2].x * p[0].z, p[1].x * p[0].z - p[0].x * p[1].z ),
		vec3f( p[1].x * p[2].y - p[2].x * p[1].y, p[2].x * p[0].y - p[0].x * p[2].y, p[0].x * p[1].y - p[1].x * p[0].y )
	) * ( 1.0 / det );
	let turn = inverse * c;
	for ( var k = 0; k < 3; k++ ) {
		if ( abs( dot( turn[k], turn[k] ) - 1.0 ) > 2e-3 ) { return vec4f( 0.0 ); }
	}
	let angle = acos( clamp( ( turn[0].x + turn[1].y + turn[2].z - 1.0 ) / 2.0, -1.0, 1.0 ) );
	if ( angle > MAX_TICK_ROTATION || angle < 1e-7 ) { return vec4f( 0.0 ); }
	let axis = vec3f( turn[1].z - turn[2].y, turn[2].x - turn[0].z, turn[0].y - turn[1].x );
	let size = length( axis );
	if ( size < 1e-9 ) { return vec4f( 0.0 ); }
	return vec4f( axis / size, angle );
}

// particle-holder-link.ts rootTickShift: the part of the last tick's
// motion the holder links caused.
fn tickShift( s: i32, link: u32 ) -> vec3f {
	if ( link == 0u ) { return vec3f( 0.0 ); }
	let previous = sv3( sl( s, ${I.SL_PREVIOUS}u ) );
	let pivot = origin( ${I.ROOT_SLOT} );
	let d = deltaOf( ${I.ROOT_SLOT} );
	let x = previous - pivot;
	var shift = vec3f( 0.0 );
	if ( ( link & ${LINK_TURN}u ) != 0u ) { shift += d[0].xyz * x.x + d[1].xyz * x.y + d[2].xyz * x.z + pivot - previous; }
	if ( ( link & ${LINK_TRANSLATE}u ) != 0u ) { shift += position( ${I.ROOT_SLOT} ) - pivot; }
	return shift;
}

// The element frame's last tick rotation step (writeGraphRecord).
fn frameStep( s: i32, snapshot: i32, link: u32 ) -> vec4f {
	if ( snapshot < 0 ) { return vec4f( 0.0 ); }
	let at = pw( ${I.PLAN_SNAPSHOTS}u ) + u32( snapshot ) * ${I.SNAPSHOT_WORDS}u;
	var start = smat( at + ${I.SN_MATRIX}u );
	if ( ( link & ${LINK_MATRIX}u ) != 0u ) { start = deltaOf( ${I.ROOT_SLOT} ) * start; }
	return tickRotationStep( start, frameOf( s ) );
}

fn clearBlock( at: u32, words: u32 ) {
	if ( sw( at + ${RECORD_FLAGS}u ) == 0u ) { return; }
	for ( var i = 0u; i < words; i++ ) { setw( at + i, 0u ); }
}

// particle-records.ts writeGraphRecord.
fn writeRecord( at: u32, s: i32, snapshot: i32, link: u32 ) {
	var m = frameOf( s );
	let here = position( s );
	m[3] = vec4f( here, m[3].w );
	setmat( at + ${RECORD_MATRIX}u, m );
	setv3( at + ${RECORD_MOTION}u, here - sv3( sl( s, ${I.SL_PREVIOUS}u ) ) - tickShift( s, link ) );
	setv4( at + ${RECORD_MATRIX_STEP}u, frameStep( s, snapshot, link ) );
	let scale = sv3( sl( s, ${I.SL_SCALE}u ) );
	setv3( at + ${RECORD_SCALE}u, scale );
	var scaleMotion = vec3f( 0.0 );
	var rotationStep = vec4f( 0.0 );
	let rotation = smat( sl( s, ${I.SL_ROTATION}u ) );
	if ( snapshot >= 0 ) {
		let entry = pw( ${I.PLAN_SNAPSHOTS}u ) + u32( snapshot ) * ${I.SNAPSHOT_WORDS}u;
		scaleMotion = scale - sv3( entry + ${I.SN_SCALE}u );
		rotationStep = tickRotationStep( smat( entry + ${I.SN_ROTATION}u ), rotation );
	}
	setv3( at + ${RECORD_SCALE_MOTION}u, scaleMotion );
	setv3( at + ${RECORD_VELOCITY}u, velocity( s ) );
	setf( at + ${RECORD_TICK}u, f32( si( sl( s, ${I.SL_FRAMES}u ) ) ) );
	setmat( at + ${RECORD_ROTATION}u, rotation );
	setv4( at + ${RECORD_ROTATION_STEP}u, rotationStep );
	setf( at + ${RECORD_BIRTH}u, f32( si( sl( s, ${I.SL_CLOCK}u ) ) ) / TICKS_PER_SECOND );
	setf( at + ${RECORD_FLAGS}u, f32( ${RECORD_LIVE}u | ${RECORD_PRESENTED}u | link ) );
}

// particle-records.ts writeRibbonTick.
fn writeRibbonTick( at: u32, s: i32, snapshot: i32, link: u32 ) {
	setv4( at + ${RIBBON_STEP}u, frameStep( s, snapshot, link ) );
	setv3( at + ${RIBBON_MOTION}u, position( s ) - sv3( sl( s, ${I.SL_PREVIOUS}u ) ) - tickShift( s, link ) );
	setf( at + ${RIBBON_LIVE}u, 1.0 );
}

fn hideRibbonTick( at: u32 ) {
	if ( sf( at + ${RIBBON_LIVE}u ) == 0.0 ) { return; }
	for ( var i = 0u; i < ${RIBBON_TICK}u; i++ ) { setw( at + i, 0u ); }
}

// The records and ribbon tick frames of emitter n's slot b.
fn writeSlot( n: u32, b: i32 ) {
	let s = base( n ) + b;
	let records = ei( n, ${I.E_RECORDS}u );
	let ribbons = ei( n, ${I.E_RIBBONS}u );
	let recordAt = pw( ${I.PLAN_RECORDS}u ) + u32( records + b ) * ${PARTICLE_RECORD}u;
	let ribbonAt = pw( ${I.PLAN_RIBBONS}u ) + u32( ribbons + b ) * ${RIBBON_TICK}u;
	if ( !alive( s ) ) {
		if ( records >= 0 ) { clearBlock( recordAt, ${PARTICLE_RECORD}u ); }
		if ( ribbons >= 0 ) { hideRibbonTick( ribbonAt ); }
		return;
	}
	let snapshot = select( -1, ei( n, ${I.E_SNAPSHOTS}u ) + b, ( flagsOf( s ) & ${I.SLOT_SNAPSHOT}u ) != 0u );
	let link = sw( sl( s, ${I.SL_LINK}u ) );
	if ( records >= 0 ) { writeRecord( recordAt, s, snapshot, link ); }
	if ( ribbons >= 0 ) { writeRibbonTick( ribbonAt, s, snapshot, link ); }
}

// This thread's share of the drawn emitters' slots: a slot's records read
// its own words and the holder's, and write only its own blocks.
fn writeTickRecords( local: u32 ) {
	let emitters = pw( ${I.PLAN_EMITTERS}u );
	for ( var n = 0u; n < emitters; n++ ) {
		if ( ew( n, ${I.E_DRAWS}u ) == 0u ) { continue; }
		for ( var b = i32( local ); b < count( n ); b += i32( GRAPH_THREADS ) ) { writeSlot( n, b ); }
	}
}
`;
