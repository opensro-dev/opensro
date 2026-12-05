/*
===========================================================================

particle-ribbon-shader.ts - particle graph ribbons, stripped on the GPU

One workgroup writes one actor's strips of one ribbon primitive from its
graph instance's state (particle-graph-shader.ts), with no CPU copy of the
graph: its live elements newest first by birth (ties in slot order), a
chain per element group (the parent that holds them, in the order the
elements first name it), each element at its drawn frame this display
frame (the last tick's rotation step and motion continued by the frame's
fraction, then carried by the holder's motion since the tick, which the
graph step wrote into the instance's graph frame). A chain is smoothed
(RenderLinkPipe AF9020) or drawn raw (LinkDPipe AF8E80, LinkObj AF73A0)
and widened into a strip facing the camera (AF80E0), as
foundation/rendering/particle-ribbon.ts describes them.

The work is spread over the workgroup's threads in steps that meet at
barriers, all in workgroup memory: the live elements are gathered, each
thread ranks its elements in the draw order and finds their group's
leader and next member, and evaluates their frames; one thread then links
the chains (the coincident-point rule and the row's point budget are a
walk over indices); last, each thread writes its own output points.

A row owns a fixed run of points (ribbonRowPoints), two packed vertices
(geometry-vertices.ts) a point, joined by a fixed index list: strips are
separated, and the run padded, by collapsed points whose segments have no
area (foundation/rendering/particle-ribbon.ts ribbonRowPoints).

===========================================================================
*/
import * as I from "@/engine/foundation/animation/particle-graph-image";
import { LINK_MATRIX, LINK_TRANSLATE, LINK_TURN } from "@/engine/foundation/animation/particle-holder-link";
import { GRAPH_FRAME_FLOATS, GRAPH_FRAME_FOLLOW, GRAPH_FRAMES_START, VEC4_FLOATS } from "./particle-layout";
import { RIBBON_MOTION, RIBBON_STEP, RIBBON_TICK } from "@/engine/foundation/animation/particle-records";
import { MAX_RIBBON_POINTS } from "@/engine/foundation/rendering/particle-ribbon";

// A request row's words (particle-graphs.ts ribbon): plan, state, emitter,
// first output vertex, points, spline, descriptor offset (from the
// descriptor area's start), its graph frame slot, then the fraction, the
// graph time, the opacity and the view. Rows sit at a fixed stride
// after the header; the variable-length descriptors follow the last row.
export const RIBBON_ROW_WORDS = 28;
export const RR_PLAN = 0;
export const RR_STATE = 1;
export const RR_EMITTER = 2;
export const RR_VERTEX = 3;
export const RR_POINTS = 4;
export const RR_SPLINE = 5;
export const RR_DESCRIPTOR = 6;
export const RR_FRAME = 7;
export const RR_FRACTION = 8;
export const RR_TIME = 9;
export const RR_OPACITY = 10;
export const RR_VIEW = 12;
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
// A row has at most ribbonRowPoints( MAX_RIBBON_POINTS ) = 320 output
// points, and a strip takes at least four (two drawn, two collapsed).
export const MAX_RIBBON_STRIPS = 80;
// Kept chain points (at most a row's 320) and the one being linked (64).
export const MAX_RIBBON_CHAIN = 384;
// One workgroup a row.
export const RIBBON_WORKGROUP = 64;
// RR_EMITTER of a row whose instance is gone: its run is only padded.
export const EMPTY_RIBBON_ROW = 0xffffffff;
export const particleRibbonShader = /* wgsl */ `
@group(0) @binding(0) var<storage, read> plan: array<u32>;
@group(0) @binding(1) var<storage, read> state: array<u32>;
@group(0) @binding(2) var<storage, read> rows: array<u32>;
@group(0) @binding(3) var<storage, read_write> vertices: array<f32>;
@group(0) @binding(4) var<storage, read> frames: array<vec4f>;

const TICKS_PER_SECOND = 20.0;
const COINCIDENT = 1e-6;
const MIN_LENGTH = 1e-12;
const WORKGROUP = ${RIBBON_WORKGROUP}u;
const MAX_ELEMENTS = ${MAX_RIBBON_ELEMENTS}u;
const MAX_POINTS = ${MAX_RIBBON_POINTS}u;
const MAX_STRIPS = ${MAX_RIBBON_STRIPS}u;
const NO_STRIP = 0xffffffffu;
// The graph frames' view header and a frame, in vec4s, and a frame's follow.
const FRAMES_VIEW = ${GRAPH_FRAMES_START / VEC4_FLOATS}u;
const FRAME_VEC4S = ${GRAPH_FRAME_FLOATS / VEC4_FLOATS}u;
const FRAME_FOLLOW = ${GRAPH_FRAME_FOLLOW / VEC4_FLOATS}u;

var<private> P: u32;
var<private> S: u32;
var<private> R: u32;
var<private> D: u32;
var<private> view: mat4x4f;
var<private> spline: bool;
var<private> outVertex: u32;
var<private> limit: u32;
var<private> blend: f32;
var<private> right: vec3f;
var<private> up: vec3f;
var<private> follow: mat4x4f;
var<private> pivot: vec3f;

// The gathered live elements (slot, birth), then in draw order (slot,
// parent), each one's group links, and its evaluated point.
var<workgroup> found: atomic<u32>;
var<workgroup> elementCount: u32;
var<workgroup> gathered: array<i32, ${MAX_RIBBON_ELEMENTS}>;
var<workgroup> gatheredBirth: array<i32, ${MAX_RIBBON_ELEMENTS}>;
var<workgroup> order: array<i32, ${MAX_RIBBON_ELEMENTS}>;
var<workgroup> orderParent: array<i32, ${MAX_RIBBON_ELEMENTS}>;
var<workgroup> leads: array<u32, ${MAX_RIBBON_ELEMENTS}>;
var<workgroup> nextOf: array<i32, ${MAX_RIBBON_ELEMENTS}>;
var<workgroup> elementAt: array<vec4f, ${MAX_RIBBON_ELEMENTS}>;
var<workgroup> elementColor: array<vec4f, ${MAX_RIBBON_ELEMENTS}>;
var<workgroup> elementLive: array<u32, ${MAX_RIBBON_ELEMENTS}>;
// The kept chains (element indices) and the strips: first chain entry,
// chain points, first output point, drawn points.
var<workgroup> chain: array<u32, ${MAX_RIBBON_CHAIN}>;
var<workgroup> strips: array<vec4u, ${MAX_RIBBON_STRIPS}>;
var<workgroup> stripCount: u32;

struct Point {
	position: vec3f,
	color: vec4f,
	width: f32,
}

struct Edge {
	position: vec3f,
	offset: vec3f,
	color: vec4f,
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
fn followAxis( c: u32 ) -> vec3f { return follow[c].xyz; }
fn alive( s: i32 ) -> bool { return ( sw( sl( s, ${I.SL_FLAGS}u ) ) & ${I.SLOT_ALIVE}u ) != 0u; }

// The row's words into this thread's privates.
fn loadRow( row: u32 ) {
	R = ${RIBBON_HEADER}u + row * ${RIBBON_ROW_WORDS}u;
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
	blend = clamp( rf( R + ${RR_FRACTION}u ), 0.0, 1.0 );
	right = vec3f( view[0].x, view[1].x, view[2].x );
	up = vec3f( view[0].y, view[1].y, view[2].y );
	let at = FRAMES_VIEW + rows[R + ${RR_FRAME}u] * FRAME_VEC4S + FRAME_FOLLOW;
	follow = mat4x4f( frames[at], frames[at + 1u], frames[at + 2u], frames[at + 3u] );
	pivot = frames[at + 4u].xyz;
}

// An element's drawn translation and frame's first column this frame.
fn elementFrame( s: i32, tick: u32 ) -> vec4f {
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
	if ( ( link & ${LINK_TURN}u ) != 0u ) { let d = at - pivot; at = f0 * d.x + f1 * d.y + f2 * d.z + pivot; }
	if ( ( link & ${LINK_TRANSLATE}u ) != 0u ) { at += followAxis( 3u ); }
	if ( ( link & ${LINK_MATRIX}u ) != 0u ) { column = f0 * column.x + f1 * column.y + f2 * column.z; }
	return vec4f( at, length( column ) );
}

// This thread's share of emitter n's live slots, in no order.
fn gather( local: u32, n: u32 ) {
	if ( n == ${EMPTY_RIBBON_ROW}u ) { return; }
	let first = ei( n, ${I.E_BASE}u );
	let total = bitcast<i32>( sw( pw( ${I.PLAN_COUNTS}u ) + n ) );
	for ( var s = first + i32( local ); s < first + total; s += i32( WORKGROUP ) ) {
		if ( !alive( s ) ) { continue; }
		let at = atomicAdd( &found, 1u );
		if ( at < MAX_ELEMENTS ) { gathered[at] = s; }
	}
}

// More live slots than a row strips: the first MAX_ELEMENTS in slot order,
// as one thread finds them.
fn gatherInOrder( n: u32 ) {
	let first = ei( n, ${I.E_BASE}u );
	let total = bitcast<i32>( sw( pw( ${I.PLAN_COUNTS}u ) + n ) );
	var at = 0u;
	for ( var s = first; s < first + total && at < MAX_ELEMENTS; s++ ) {
		if ( !alive( s ) ) { continue; }
		gathered[at] = s;
		at++;
	}
}

// The gathered count, after an overflow is gathered again in slot order.
fn settle( n: u32 ) {
	let count = atomicLoad( &found );
	if ( count > MAX_ELEMENTS ) { gatherInOrder( n ); }
	elementCount = min( count, MAX_ELEMENTS );
}

// Gathered element i's place newest first (ties in slot order), and its
// slot and parent there.
fn rank( i: u32, count: u32 ) {
	let s = gathered[i];
	let birth = gatheredBirth[i];
	var at = 0u;
	for ( var j = 0u; j < count; j++ ) {
		let other = gatheredBirth[j];
		if ( other > birth || ( other == birth && gathered[j] < s ) ) { at++; }
	}
	order[at] = s;
	orderParent[at] = si( sl( s, ${I.SL_PARENT}u ) );
}

// Whether element k opens its group (its parent names no earlier one),
// and the group's next element after k.
fn link( k: u32, count: u32 ) {
	let parent = orderParent[k];
	var lead = 1u;
	for ( var j = 0u; j < k; j++ ) {
		if ( orderParent[j] == parent ) { lead = 0u; break; }
	}
	leads[k] = lead;
	var next = -1;
	for ( var j = k + 1u; j < count; j++ ) {
		if ( orderParent[j] == parent ) { next = i32( j ); break; }
	}
	nextOf[k] = next;
}

// Element k's point, when it is alive at the row's graph time.
fn evaluate( k: u32, n: u32 ) {
	let s = order[k];
	let lifetime = rf( D + ${RD_LIFETIME}u );
	let elapsed = rf( R + ${RR_TIME}u ) - f32( si( sl( s, ${I.SL_CLOCK}u ) ) ) / TICKS_PER_SECOND;
	var age = elapsed;
	if ( rows[D + ${RD_LOOP}u] != 0u && elapsed >= 0.0 ) { age = elapsed - floor( elapsed / lifetime ) * lifetime; }
	elementLive[k] = select( 1u, 0u, age < 0.0 || age >= lifetime );
	if ( elementLive[k] == 0u ) { return; }
	let first = ei( n, ${I.E_BASE}u );
	let ticks = pw( ${I.PLAN_RIBBONS}u ) + u32( ei( n, ${I.E_RIBBONS}u ) ) * ${RIBBON_TICK}u;
	let frame = elementFrame( s, ticks + u32( s - first ) * ${RIBBON_TICK}u );
	let widths = rows[D + ${RD_WIDTHS}u];
	let colors = rows[D + ${RD_COLORS}u];
	var width = frame.w;
	if ( widths > 0u ) {
		let key = min( widths - 1u, u32( floor( age * rf( D + ${RD_WIDTH_FPS}u ) ) ) );
		width *= rf( D + ${RD_TABLES}u + key );
	}
	let key = min( colors - 1u, u32( floor( age * rf( D + ${RD_COLOR_FPS}u ) ) ) );
	let at = D + ${RD_TABLES}u + widths + key * 4u;
	elementAt[k] = vec4f( frame.xyz, width );
	elementColor[k] = vec4f( rf( at ), rf( at + 1u ), rf( at + 2u ), rf( at + 3u ) * rf( R + ${RR_OPACITY}u ) );
}

// Whether p moved off the chain's last point (AF9020: an axis must move by
// more than COINCIDENT; AF8E80, AF73A0: by at least it).
fn moved( last: vec3f, p: vec3f ) -> bool {
	let step = abs( p - last );
	return select( any( step >= vec3f( COINCIDENT ) ), any( step > vec3f( COINCIDENT ) ), spline );
}

// Element i onto the chain at used with count points, unless it is full or
// i sits on its last point; the new count.
fn appendPoint( used: u32, count: u32, i: u32 ) -> u32 {
	if ( count >= MAX_POINTS ) { return count; }
	if ( count > 0u && !moved( elementAt[chain[used + count - 1u]].xyz, elementAt[i].xyz ) ) { return count; }
	chain[used + count] = i;
	return count + 1u;
}

// Group k's live elements as a chain from used; its point count.
fn chainOf( k: u32, used: u32 ) -> u32 {
	var count = 0u;
	for ( var i = i32( k ); i >= 0; i = nextOf[i] ) {
		if ( elementLive[i] != 0u ) { count = appendPoint( used, count, u32( i ) ); }
	}
	return count;
}

// Each group's chain, kept as a strip when it has two points and fits the
// row's points (AF80E0), in group order.
fn linkStrips( count: u32 ) {
	var used = 0u;
	var out = 0u;
	var made = 0u;
	let flat = length( right ) < MIN_LENGTH || length( up ) < MIN_LENGTH;
	for ( var k = 0u; k < count; k++ ) {
		if ( leads[k] == 0u ) { continue; }
		let points = chainOf( k, used );
		let drawn = select( points, ( points - 1u ) * 3u + 1u, spline && points > 0u );
		if ( flat || points < 2u || out + drawn + 2u > limit || made >= MAX_STRIPS ) { continue; }
		strips[made] = vec4u( used, points, out, drawn );
		made++;
		used += points;
		out += drawn + 2u;
	}
	stripCount = made;
}

fn chainPoint( strip: vec4u, k: i32 ) -> u32 { return chain[strip.x + u32( clamp( k, 0, i32( strip.y ) - 1 ) )]; }

// Drawn point j of strip's chain: its own, or the uniform cubic B-spline at
// thirds with linear colour (quantized to 8 bits) and width.
fn drawnPoint( strip: vec4u, j: i32 ) -> Point {
	let count = i32( strip.y );
	if ( !spline || j >= ( count - 1 ) * 3 ) {
		let e = chainPoint( strip, select( j, count - 1, spline ) );
		return Point( elementAt[e].xyz, elementColor[e], elementAt[e].w );
	}
	let i = j / 3;
	let t = f32( j % 3 ) / 3.0;
	let t2 = t * t;
	let t3 = t2 * t;
	let w0 = pow( 1.0 - t, 3.0 ) / 6.0;
	let w1 = ( 3.0 * t3 - 6.0 * t2 + 4.0 ) / 6.0;
	let w2 = ( -3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0 ) / 6.0;
	let w3 = t3 / 6.0;
	let c1 = chainPoint( strip, i );
	let c2 = chainPoint( strip, i + 1 );
	let p = elementAt[chainPoint( strip, i - 1 )].xyz * w0 + elementAt[c1].xyz * w1 + elementAt[c2].xyz * w2 +
		elementAt[chainPoint( strip, i + 2 )].xyz * w3;
	let color = trunc( ( elementColor[c1] * ( 1.0 - t ) + elementColor[c2] * t ) * 255.0 ) / 255.0;
	return Point( p, color, elementAt[c1].w * ( 1.0 - t ) + elementAt[c2].w * t );
}

fn projected( p: vec3f ) -> vec2f {
	let clip = view * vec4f( p, 1.0 );
	var w = clip.w;
	if ( w == 0.0 ) { w = 1e-12; }
	return clip.xy / w;
}

// Drawn point j of strip widened across the screen-space direction of its
// neighbours.
fn edgeOf( strip: vec4u, j: i32 ) -> Edge {
	let points = i32( strip.w );
	let p = drawnPoint( strip, j );
	let before = drawnPoint( strip, max( 0, j - 1 ) ).position;
	let after = drawnPoint( strip, min( points - 1, j + 1 ) ).position;
	let d = projected( before ) - projected( after );
	let side = right / length( right ) * d.y - up / length( up ) * d.x;
	let size = length( side );
	var offset = vec3f( 0.0 );
	if ( size > MIN_LENGTH ) { offset = side / size * p.width; }
	return Edge( p.position, offset, p.color );
}

// Strip's last vertex: its last point's lower edge.
fn stripEnd( strip: vec4u ) -> vec3f {
	let edge = edgeOf( strip, i32( strip.w ) - 1 );
	return edge.position - edge.offset;
}

fn writeVertex( at: u32, p: vec3f, color: vec4f, uv: vec2f ) {
	let f = at * ${RIBBON_VERTEX_FLOATS}u;
	vertices[f] = p.x; vertices[f + 1u] = p.y; vertices[f + 2u] = p.z;
	vertices[f + 3u] = 0.0; vertices[f + 4u] = 1.0; vertices[f + 5u] = 0.0;
	vertices[f + 6u] = uv.x; vertices[f + 7u] = uv.y;
	vertices[f + 8u] = color.x; vertices[f + 9u] = color.y; vertices[f + 10u] = color.z;
	vertices[f + 11u] = color.w;
	vertices[f + 12u] = 0.0; vertices[f + 13u] = 0.0;
}

// Output point q collapsed at p: its segments have no area.
fn collapsed( q: u32, p: vec3f ) {
	writeVertex( outVertex + q * 2u, p, vec4f( 0.0 ), vec2f( 0.0 ) );
	writeVertex( outVertex + q * 2u + 1u, p, vec4f( 0.0 ), vec2f( 0.0 ) );
}

// The strip output point q falls in, or NO_STRIP past the last.
fn stripAt( q: u32, count: u32 ) -> u32 {
	for ( var k = 0u; k < count; k++ ) {
		if ( q < strips[k].z + strips[k].w + 2u ) { return k; }
	}
	return NO_STRIP;
}

// Output point q: a strip's opening or closing collapsed point, a drawn
// point's two edges, or the run's padding at the last vertex written.
fn writePoint( q: u32, count: u32 ) {
	let k = stripAt( q, count );
	if ( k == NO_STRIP ) {
		var last = vec3f( 0.0 );
		if ( count > 0u ) { last = stripEnd( strips[count - 1u] ); }
		collapsed( q, last );
		return;
	}
	let strip = strips[k];
	let along = q - strip.z;
	if ( along == strip.w + 1u ) {
		collapsed( q, stripEnd( strip ) );
		return;
	}
	let j = i32( max( along, 1u ) - 1u );
	let edge = edgeOf( strip, j );
	if ( along == 0u ) {
		collapsed( q, edge.position + edge.offset );
		return;
	}
	let v = f32( j ) / f32( max( 1, i32( strip.w ) - 1 ) );
	writeVertex( outVertex + q * 2u, edge.position + edge.offset, edge.color, vec2f( v, 0.0 ) );
	writeVertex( outVertex + q * 2u + 1u, edge.position - edge.offset, edge.color, vec2f( v, 1.0 ) );
}

@compute @workgroup_size( ${RIBBON_WORKGROUP} )
fn main( @builtin( workgroup_id ) group: vec3u, @builtin( local_invocation_index ) local: u32 ) {
	if ( group.x >= rows[0] ) { return; }
	loadRow( group.x );
	let n = rows[R + ${RR_EMITTER}u];
	if ( local == 0u ) { atomicStore( &found, 0u ); }
	workgroupBarrier();
	gather( local, n );
	workgroupBarrier();
	if ( local == 0u ) { settle( n ); }
	let count = workgroupUniformLoad( &elementCount );
	for ( var i = local; i < count; i += WORKGROUP ) { gatheredBirth[i] = si( sl( gathered[i], ${I.SL_BIRTH}u ) ); }
	workgroupBarrier();
	for ( var i = local; i < count; i += WORKGROUP ) { rank( i, count ); }
	workgroupBarrier();
	for ( var k = local; k < count; k += WORKGROUP ) {
		link( k, count );
		evaluate( k, n );
	}
	workgroupBarrier();
	if ( local == 0u ) { linkStrips( count ); }
	let made = workgroupUniformLoad( &stripCount );
	for ( var q = local; q < limit; q += WORKGROUP ) { writePoint( q, made ); }
}
`;
