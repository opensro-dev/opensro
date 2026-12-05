/*
===========================================================================

particle-ribbon-shader.ts - particle graph ribbons, stripped on the GPU

One invocation writes one actor's strips of one ribbon primitive from its
graph instance's state (particle-graph-shader.ts), with no CPU copy of the
graph: its live elements newest first by birth (ties in slot order), a
chain per element group (the parent that holds them, in the order the
elements first name it), each element at its drawn frame this display
frame (the last tick's rotation step and motion continued by the frame's
fraction, then carried by the holder's motion since the tick). A chain is smoothed
(RenderLinkPipe AF9020) or drawn raw (LinkDPipe AF8E80, LinkObj AF73A0)
and widened into a strip facing the camera (AF80E0), as
foundation/rendering/particle-ribbon.ts describes them.

A row owns a fixed run of points (ribbonRowPoints), two packed vertices
(geometry-vertices.ts) a point, joined by a fixed index list: strips are
separated, and the run padded, by collapsed points whose segments have no
area (foundation/rendering/particle-ribbon.ts ribbonRowPoints).

===========================================================================
*/
import * as I from "@/engine/foundation/animation/particle-graph-image";
import {
	FOLLOW_PIVOT,
	LINK_MATRIX,
	LINK_TRANSLATE,
	LINK_TURN
} from "@/engine/foundation/animation/particle-holder-link";
import { RIBBON_MOTION, RIBBON_STEP, RIBBON_TICK } from "@/engine/foundation/animation/particle-records";
import { MAX_RIBBON_POINTS } from "@/engine/foundation/rendering/particle-ribbon";

// A request row's words (particle-graphs.ts ribbon): plan, state, emitter,
// first output vertex, points, spline, descriptor offset (from the
// descriptor area's start), then the fraction, the graph time, the
// opacity, the holder follow and the view. Rows sit at a fixed stride
// after the header; the variable-length descriptors follow the last row.
export const RIBBON_ROW_WORDS = 48;
export const RR_PLAN = 0;
export const RR_STATE = 1;
export const RR_EMITTER = 2;
export const RR_VERTEX = 3;
export const RR_POINTS = 4;
export const RR_SPLINE = 5;
export const RR_DESCRIPTOR = 6;
export const RR_FRACTION = 8;
export const RR_TIME = 9;
export const RR_OPACITY = 10;
export const RR_FOLLOW = 12;
export const RR_VIEW = 32;
// The request buffer opens with the row count and the descriptor area's
// first word, padded to a vec4.
export const RIBBON_HEADER = 4;
export const RIBBON_DESCRIPTORS = 1;
// Descriptor words: lifetime, loop, width frames and rate, colour frames
// and rate, then the widths and the colours (four words a frame).
export const RD_LIFETIME = 0;
export const RD_LOOP = 1;
export const RD_WIDTHS = 2;
export const RD_WIDTH_FPS = 3;
export const RD_COLORS = 4;
export const RD_COLOR_FPS = 5;
export const RD_TABLES = 6;
// A packed vertex's floats (geometry-types.ts VERTEX_FLOATS).
export const RIBBON_VERTEX_FLOATS = 14;
// The most elements and distinct chain points one row strips.
export const MAX_RIBBON_ELEMENTS = 128;
export const RIBBON_WORKGROUP = 64;
// RR_EMITTER of a row whose instance is gone: its run is only padded.
export const EMPTY_RIBBON_ROW = 0xffffffff;
export const particleRibbonShader = /* wgsl */ `
@group(0) @binding(0) var<storage, read> plan: array<u32>;
@group(0) @binding(1) var<storage, read> state: array<u32>;
@group(0) @binding(2) var<storage, read> rows: array<u32>;
@group(0) @binding(3) var<storage, read_write> vertices: array<f32>;

const TICKS_PER_SECOND = 20.0;
const COINCIDENT = 1e-6;
const MIN_LENGTH = 1e-12;
const MAX_ELEMENTS = ${MAX_RIBBON_ELEMENTS};
const MAX_POINTS = ${MAX_RIBBON_POINTS};

var<private> P: u32;
var<private> S: u32;
var<private> R: u32;
var<private> D: u32;
var<private> order: array<i32, ${MAX_RIBBON_ELEMENTS}>;
var<private> chainPosition: array<vec3f, ${MAX_RIBBON_POINTS}>;
var<private> chainColor: array<vec4f, ${MAX_RIBBON_POINTS}>;
var<private> chainWidth: array<f32, ${MAX_RIBBON_POINTS}>;
var<private> chainCount: i32;
var<private> view: mat4x4f;
var<private> spline: bool;
var<private> outVertex: u32;
var<private> written: u32;
var<private> limit: u32;
var<private> lastVertex: vec3f;

struct Point {
	position: vec3f,
	color: vec4f,
	width: f32,
}

fn pw( i: u32 ) -> u32 { return plan[P + i]; }
fn ei( n: u32, field: u32 ) -> i32 { return bitcast<i32>( pw( ${I.PLAN_HEADER}u + n * ${I.EMITTER_WORDS}u + field ) ); }
fn sw( i: u32 ) -> u32 { return state[S + i]; }
fn si( i: u32 ) -> i32 { return bitcast<i32>( state[S + i] ); }
fn sf( i: u32 ) -> f32 { return bitcast<f32>( state[S + i] ); }
fn sv3( i: u32 ) -> vec3f { return vec3f( sf( i ), sf( i + 1u ), sf( i + 2u ) ); }
fn rf( i: u32 ) -> f32 { return bitcast<f32>( rows[i] ); }
fn rv3( i: u32 ) -> vec3f { return vec3f( rf( i ), rf( i + 1u ), rf( i + 2u ) ); }
fn sl( s: i32, field: u32 ) -> u32 { return pw( ${I.PLAN_SLOTS}u ) + u32( s ) * ${I.SLOT_WORDS}u + field; }
fn followAxis( c: u32 ) -> vec3f { return rv3( R + ${RR_FOLLOW}u + c * 4u ); }

// An element's drawn translation and frame's first column this frame.
fn elementFrame( s: i32, tick: u32, blend: f32 ) -> vec4f {
	let frame = sl( s, ${I.SL_MATRIX}u );
	let c0 = sv3( frame );
	let c1 = sv3( frame + 4u );
	let c2 = sv3( frame + 8u );
	let axis = sv3( tick + ${RIBBON_STEP}u );
	let angle = sf( tick + ${RIBBON_STEP}u + 3u );
	var column = c0;
	if ( angle != 0.0 && blend > 0.0 ) {
		let turn = angle * blend;
		let c = cos( turn );
		let s2 = sin( turn );
		let t = 1.0 - c;
		let partial = vec3f( t * axis.x * axis.x + c, t * axis.x * axis.y + s2 * axis.z, t * axis.x * axis.z - s2 * axis.y );
		column = c0 * partial.x + c1 * partial.y + c2 * partial.z;
	}
	var at = sv3( sl( s, ${I.SL_POSITION}u ) ) + sv3( tick + ${RIBBON_MOTION}u ) * blend;
	let link = sw( sl( s, ${I.SL_LINK}u ) );
	let f0 = followAxis( 0u );
	let f1 = followAxis( 1u );
	let f2 = followAxis( 2u );
	let pivot = rv3( R + ${RR_FOLLOW}u + ${FOLLOW_PIVOT}u );
	if ( ( link & ${LINK_TURN}u ) != 0u ) { let d = at - pivot; at = f0 * d.x + f1 * d.y + f2 * d.z + pivot; }
	if ( ( link & ${LINK_TRANSLATE}u ) != 0u ) { at += followAxis( 3u ); }
	if ( ( link & ${LINK_MATRIX}u ) != 0u ) { column = f0 * column.x + f1 * column.y + f2 * column.z; }
	return vec4f( at, length( column ) );
}

// Whether slot a comes after slot b, newest first (ties in slot order).
fn later( a: i32, b: i32 ) -> bool {
	let ba = si( sl( a, ${I.SL_BIRTH}u ) );
	let bb = si( sl( b, ${I.SL_BIRTH}u ) );
	return ba < bb || ( ba == bb && a > b );
}

// The row's live elements, newest first, into order; their count.
fn orderElements( n: u32 ) -> i32 {
	let first = ei( n, ${I.E_BASE}u );
	let total = bitcast<i32>( sw( pw( ${I.PLAN_COUNTS}u ) + n ) );
	var found = 0;
	for ( var s = first; s < first + total && found < MAX_ELEMENTS; s++ ) {
		if ( ( sw( sl( s, ${I.SL_FLAGS}u ) ) & ${I.SLOT_ALIVE}u ) == 0u ) { continue; }
		var at = found;
		while ( at > 0 && later( order[at - 1], s ) ) { order[at] = order[at - 1]; at--; }
		order[at] = s;
		found++;
	}
	return found;
}

// An element's chain point, when it is alive at the row's graph time.
fn pushElement( s: i32, tick: u32, blend: f32 ) {
	let lifetime = rf( D + ${RD_LIFETIME}u );
	let elapsed = rf( R + ${RR_TIME}u ) - f32( si( sl( s, ${I.SL_CLOCK}u ) ) ) / TICKS_PER_SECOND;
	var age = elapsed;
	if ( rows[D + ${RD_LOOP}u] != 0u && elapsed >= 0.0 ) { age = elapsed - floor( elapsed / lifetime ) * lifetime; }
	if ( age < 0.0 || age >= lifetime ) { return; }
	let frame = elementFrame( s, tick, blend );
	let widths = rows[D + ${RD_WIDTHS}u];
	let colors = rows[D + ${RD_COLORS}u];
	var width = frame.w;
	if ( widths > 0u ) {
		let key = min( widths - 1u, u32( floor( age * rf( D + ${RD_WIDTH_FPS}u ) ) ) );
		width *= rf( D + ${RD_TABLES}u + key );
	}
	let key = min( colors - 1u, u32( floor( age * rf( D + ${RD_COLOR_FPS}u ) ) ) );
	let at = D + ${RD_TABLES}u + widths + key * 4u;
	let color = vec4f( rf( at ), rf( at + 1u ), rf( at + 2u ), rf( at + 3u ) * rf( R + ${RR_OPACITY}u ) );
	addDistinct( frame.xyz, color, width );
}

// A point onto the chain unless it sits on its last one (AF9020: an axis
// must move by more than COINCIDENT; AF8E80, AF73A0: by at least it).
fn addDistinct( p: vec3f, color: vec4f, width: f32 ) {
	if ( chainCount >= MAX_POINTS ) { return; }
	if ( chainCount > 0 ) {
		let step = abs( p - chainPosition[chainCount - 1] );
		let moved = select( any( step >= vec3f( COINCIDENT ) ), any( step > vec3f( COINCIDENT ) ), spline );
		if ( !moved ) { return; }
	}
	chainPosition[chainCount] = p;
	chainColor[chainCount] = color;
	chainWidth[chainCount] = width;
	chainCount++;
}

fn control( k: i32 ) -> i32 { return clamp( k - 1, 0, chainCount - 1 ); }

// Drawn point j of the chain: its own, or the uniform cubic B-spline at
// thirds with linear colour (quantized to 8 bits) and width.
fn drawnPoint( j: i32 ) -> Point {
	if ( !spline ) { return Point( chainPosition[j], chainColor[j], chainWidth[j] ); }
	if ( j >= ( chainCount - 1 ) * 3 ) {
		let last = chainCount - 1;
		return Point( chainPosition[last], chainColor[last], chainWidth[last] );
	}
	let i = j / 3;
	let t = f32( j % 3 ) / 3.0;
	let t2 = t * t;
	let t3 = t2 * t;
	let w0 = pow( 1.0 - t, 3.0 ) / 6.0;
	let w1 = ( 3.0 * t3 - 6.0 * t2 + 4.0 ) / 6.0;
	let w2 = ( -3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0 ) / 6.0;
	let w3 = t3 / 6.0;
	let c1 = control( i + 1 );
	let c2 = control( i + 2 );
	let p = chainPosition[control( i )] * w0 + chainPosition[c1] * w1 + chainPosition[c2] * w2 +
		chainPosition[control( i + 3 )] * w3;
	let color = trunc( ( chainColor[c1] * ( 1.0 - t ) + chainColor[c2] * t ) * 255.0 ) / 255.0;
	return Point( p, color, chainWidth[c1] * ( 1.0 - t ) + chainWidth[c2] * t );
}

fn projected( p: vec3f ) -> vec2f {
	let clip = view * vec4f( p, 1.0 );
	var w = clip.w;
	if ( w == 0.0 ) { w = 1e-12; }
	return clip.xy / w;
}

fn writeVertex( p: vec3f, color: vec4f, uv: vec2f ) {
	let at = outVertex * ${RIBBON_VERTEX_FLOATS}u;
	vertices[at] = p.x; vertices[at + 1u] = p.y; vertices[at + 2u] = p.z;
	vertices[at + 3u] = 0.0; vertices[at + 4u] = 1.0; vertices[at + 5u] = 0.0;
	vertices[at + 6u] = uv.x; vertices[at + 7u] = uv.y;
	vertices[at + 8u] = color.x; vertices[at + 9u] = color.y; vertices[at + 10u] = color.z;
	vertices[at + 11u] = color.w;
	vertices[at + 12u] = 0.0; vertices[at + 13u] = 0.0;
	outVertex++;
	lastVertex = p;
}

// A collapsed point at p: its segments have no area.
fn collapsed( p: vec3f ) {
	writeVertex( p, vec4f( 0.0 ), vec2f( 0.0 ) );
	writeVertex( p, vec4f( 0.0 ), vec2f( 0.0 ) );
	written++;
}

// The chain as a strip (AF80E0), between collapsed points.
fn strip() {
	let points = select( chainCount, ( chainCount - 1 ) * 3 + 1, spline );
	if ( chainCount < 2 || written + u32( points ) + 2u > limit ) { return; }
	let r = vec3f( view[0].x, view[1].x, view[2].x );
	let u = vec3f( view[0].y, view[1].y, view[2].y );
	let rl = length( r );
	let ul = length( u );
	if ( rl < MIN_LENGTH || ul < MIN_LENGTH ) { return; }
	for ( var j = 0; j < points; j++ ) {
		let p = drawnPoint( j );
		let before = drawnPoint( max( 0, j - 1 ) ).position;
		let after = drawnPoint( min( points - 1, j + 1 ) ).position;
		let d = projected( before ) - projected( after );
		let side = r / rl * d.y - u / ul * d.x;
		let size = length( side );
		var offset = vec3f( 0.0 );
		if ( size > MIN_LENGTH ) { offset = side / size * p.width; }
		let v = f32( j ) / f32( max( 1, points - 1 ) );
		if ( j == 0 ) { collapsed( p.position + offset ); }
		writeVertex( p.position + offset, p.color, vec2f( v, 0.0 ) );
		writeVertex( p.position - offset, p.color, vec2f( v, 1.0 ) );
		written++;
	}
	collapsed( lastVertex );
}

// Whether order[k]'s parent names no earlier element.
fn opensGroup( k: i32 ) -> bool {
	let parent = si( sl( order[k], ${I.SL_PARENT}u ) );
	for ( var i = 0; i < k; i++ ) {
		if ( si( sl( order[i], ${I.SL_PARENT}u ) ) == parent ) { return false; }
	}
	return true;
}

// Group k's chain, stripped.
fn group( k: i32, total: i32, n: u32, blend: f32 ) {
	let parent = si( sl( order[k], ${I.SL_PARENT}u ) );
	let first = ei( n, ${I.E_BASE}u );
	let ticks = pw( ${I.PLAN_RIBBONS}u ) + u32( ei( n, ${I.E_RIBBONS}u ) ) * ${RIBBON_TICK}u;
	chainCount = 0;
	for ( var i = k; i < total; i++ ) {
		let s = order[i];
		if ( si( sl( s, ${I.SL_PARENT}u ) ) != parent ) { continue; }
		pushElement( s, ticks + u32( s - first ) * ${RIBBON_TICK}u, blend );
	}
	strip();
}

@compute @workgroup_size( ${RIBBON_WORKGROUP} )
fn main( @builtin( global_invocation_id ) id: vec3u ) {
	if ( id.x >= rows[0] ) { return; }
	R = ${RIBBON_HEADER}u + id.x * ${RIBBON_ROW_WORDS}u;
	for ( var c = 0u; c < 4u; c++ ) {
		let at = R + ${RR_VIEW}u + c * 4u;
		view[c] = vec4f( rf( at ), rf( at + 1u ), rf( at + 2u ), rf( at + 3u ) );
	}
	P = rows[R + ${RR_PLAN}u];
	S = rows[R + ${RR_STATE}u];
	D = rows[${RIBBON_DESCRIPTORS}u] + rows[R + ${RR_DESCRIPTOR}u];
	spline = rows[R + ${RR_SPLINE}u] != 0u;
	outVertex = rows[R + ${RR_VERTEX}u];
	limit = rows[R + ${RR_POINTS}u];
	written = 0u;
	lastVertex = vec3f( 0.0 );
	let n = rows[R + ${RR_EMITTER}u];
	let blend = clamp( rf( R + ${RR_FRACTION}u ), 0.0, 1.0 );
	var total = 0;
	if ( n != ${EMPTY_RIBBON_ROW}u ) { total = orderElements( n ); }
	for ( var k = 0; k < total; k++ ) {
		if ( opensGroup( k ) ) { group( k, total, n, blend ); }
	}
	while ( written < limit ) { collapsed( lastVertex ); }
}
`;
