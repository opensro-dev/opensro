/*
===========================================================================

character-ribbons.ts - ribbon primitives' strips

Owns the ribbon scratch reused every frame (each actor's element groups,
their drawn form, the spline's work and the elements' order) and builds a
ribbon primitive's strips for every row of a batch into the batch's reused
vertex streams, uploaded as one dynamic draw. The strips move every frame;
their indices change only when an element is born or expires (a tick),
so most frames upload none: uploading them every frame was 42 queue
writes a frame at 120 effects (#4692).

A particle graph's ribbon is stripped on the GPU from its instance's state
(device/particle-ribbon-shader.ts): its draw holds a fixed run of points a
row and fixed indices, and this module only names each row's instance,
clock, opacity and holder follow.

===========================================================================
*/
import type { CharacterActor, CharacterPrimitive } from "@/engine/contracts/character";
import { particleGraphTime } from "@/engine/foundation/animation/particle-graph-clock";
import { HOLDER_FOLLOW } from "@/engine/foundation/animation/particle-holder-link";
import { PARTICLE_TICKS_PER_SECOND } from "@/engine/foundation/animation/particle-presentation";
import {
	createRibbonChain,
	pushRibbonPoint,
	ribbonPolyline,
	ribbonRowPoints,
	ribbonSpline,
	ribbonStrip,
	type RibbonChain
} from "@/engine/foundation/rendering/particle-ribbon";
import { identity } from "@/engine/foundation/rendering/world-math";
import { hypot3 } from "@/engine/foundation/math/hypot";
import type { GeometryDraw, GraphRibbonRequest } from "../internal/gpu-contract";
import type { CharacterEmitters, EmitterHistory } from "./character-emitters";
import type { GroupFrame, PrepareFrame, RibbonBuffers } from "./character-types";
import type { RenderHooks } from "./render-hooks";

// The element order scratch's first size, and its growth factor.
const ORDER_START = 64;
const ORDER_GROWTH = 2;
// A birth transform's floats, where its translation sits and its last word.
const MATRIX_FLOATS = 16;
const TRANSLATION = 12;
const MATRIX_LAST = 15;
// A strip is two vertices a point and two triangles (six indices) a
// segment; a vertex has three position, four color and two UV words.
const STRIP_SIDES = 2;
const SEGMENT_INDICES = 6;
const POSITION_WORDS = 3;
const COLOR_WORDS = 4;
const UV_WORDS = 2;
const TRIANGLE = 3;
// A ribbon point per birth, plus the spline's two extra points a segment.
const SPLINE_POINTS = 3;
const MIN_POINTS = 2;
// An element group's key when the emission is not a graph.
const NO_GROUP = 0;
// A graph ribbon row with no instance.
const NO_INSTANCE = -1;

/*
================
ribbonCapacity

The vertices a ribbon primitive's rows may write: two a point, its
emission's points with spline subdivision.
================
*/
function ribbonCapacity( primitive: CharacterPrimitive, rows: number ): number {
	const births = primitive.emission?.capacity ?? primitive.emission?.births.length ?? 1;
	return rows * Math.max( MIN_POINTS, SPLINE_POINTS * (births - 1) + 1 ) * STRIP_SIDES;
}

/*
================
newRibbon

A ribbon's vertex streams for capacity vertices. A strip is two vertices
a point, and has a point at least.
================
*/
function newRibbon( capacity: number ): RibbonBuffers {
	return {
		capacity,
		used: 0,
		positions: new Float32Array( capacity * POSITION_WORDS ),
		colors: new Float32Array( capacity * COLOR_WORDS ),
		uvs: new Float32Array( capacity * UV_WORDS ),
		indices: new Uint32Array( capacity * TRIANGLE ),
		strips: new Int32Array( capacity / STRIP_SIDES ),
		stripCount: -1
	};
}

/*
================
clearTail

The stream is reused: clears what the last frame wrote past this one.
================
*/
function clearTail( ribbon: RibbonBuffers, vertex: number ) {
	if ( vertex >= ribbon.used ) return;
	ribbon.positions.fill( 0, vertex * POSITION_WORDS, ribbon.used * POSITION_WORDS );
	ribbon.colors.fill( 0, vertex * COLOR_WORDS, ribbon.used * COLOR_WORDS );
	ribbon.uvs.fill( 0, vertex * UV_WORDS, ribbon.used * UV_WORDS );
}

/*
================
graphIndices

A graph ribbon draw's fixed indices: every row's run of points joined
point to point (two triangles a segment); collapsed points make the joins
between its strips and its padding empty.
================
*/
function graphIndices( rows: number, points: number ): Uint32Array {
	const indices = new Uint32Array( rows * (points - 1) * SEGMENT_INDICES );
	let at = 0;
	for ( let r = 0; r < rows; r++ ) {
		for ( let i = 1; i < points; i++ ) {
			const first = (r * points + i - 1) * STRIP_SIDES;
			indices.set( [ first, first + 1, first + 2, first + 2, first + 1, first + 3 ], at );
			at += SEGMENT_INDICES;
		}
	}
	return indices;
}

/*
================
newGraphRequest

A graph ribbon primitive's request for rows, reused every frame.
================
*/
function newGraphRequest( primitive: CharacterPrimitive, rows: number, points: number ): GraphRibbonRequest {
	const emission = primitive.emission!, ribbon = primitive.ribbon!, material = primitive.materialFrames!;
	return {
		emitter: primitive.particleEmitter!,
		spline: !!ribbon.spline,
		points,
		ribbon: {
			lifetime: emission.lifetime,
			loop: !!emission.loop,
			widths: ribbon.widths,
			fps: ribbon.fps,
			colors: material.colors,
			colorFps: material.fps
		},
		rows: 0,
		instances: new Int32Array( rows ).fill( NO_INSTANCE ),
		fractions: new Float32Array( rows ),
		times: new Float32Array( rows ),
		opacities: new Float32Array( rows ),
		follows: new Float32Array( rows * HOLDER_FOLLOW ),
		view: new Float32Array( MATRIX_FLOATS )
	};
}

/*
================
createCharacterRibbons
================
*/
export function createCharacterRibbons( emitters: CharacterEmitters, hooks: RenderHooks ) {
	// The vertex range a ribbon upload covers, [ start, count ].
	const ribbonRange: [number, number][] = [ [ 0, 0 ] ];
	// The chains of one actor's groups (ribbonChains[k] for its k-th group,
	// found by groupChains), their drawn form, the spline's work.
	const ribbonChains: RibbonChain[] = [], groupChains = new Map<unknown, RibbonChain>();
	const ribbonGroups: RibbonChain[] = [], ribbonDrawn = createRibbonChain(), ribbonWork = createRibbonChain();
	let ribbonOrder = new Int32Array( ORDER_START );
	// The strip being written: its vertex, index and strip cursors.
	const cursor = { vertex: 0, index: 0, strip: 0, relaid: false };
	// The actor whose births are being collected (collectRibbonGroups).
	let history: EmitterHistory = undefined!;
	// Each graph ribbon draw's request, kept with its vertex streams.
	const graphRequests = new WeakMap<RibbonBuffers, GraphRibbonRequest>();

	/*
	================
	orderRibbonElements

	The emission's births newest first (in reverse) into ribbonOrder.
	Returns the count.
	================
	*/
	function orderRibbonElements( births: number ) {
		if ( ribbonOrder.length < births ) ribbonOrder = new Int32Array( births * ORDER_GROWTH );
		for ( let i = 0; i < births; i++ ) ribbonOrder[i] = births - 1 - i;
		return births;
	}

	/*
	================
	groupChain

	The chain of element group key. A group opens at its first element,
	drawn or not: the groups keep the order the elements first name them.
	================
	*/
	function groupChain( key: number ): RibbonChain {
		let points = groupChains.get( key );
		if ( points ) return points;
		points = ribbonChains[ribbonGroups.length] ??= createRibbonChain();
		points.count = 0;
		groupChains.set( key, points );
		ribbonGroups.push( points );
		return points;
	}

	/*
	================
	pushElement

	Birth b's point into the chain, when it is alive at the actor's time.
	A birth's frame does not carry the header scale.
	================
	*/
	function pushElement(
		frame: PrepareFrame,
		group: GroupFrame,
		p: number,
		actor: CharacterActor,
		b: number
	) {
		const primitive = group.model.primitives[p]!, emission = primitive.emission!, ribbon = primitive.ribbon!;
		const matrices = history.matrices[p]!, birth = emission.births[b]!;
		if ( actor.emissionEnd !== undefined && birth >= actor.emissionEnd ) return;
		const points = groupChain( NO_GROUP );
		const elapsed = actor.time - birth;
		const age = emission.loop && elapsed >= 0 ? elapsed % emission.lifetime : elapsed;
		const at = b * MATRIX_FLOATS;
		if ( age < 0 || age >= emission.lifetime || !Number.isFinite( matrices[at + MATRIX_LAST] ) ) return;
		const material = primitive.materialFrames!;
		const frameIndex = Math.min( ribbon.widths.length - 1, Math.floor( age * ribbon.fps ) );
		const color = Math.min( material.colors.length / COLOR_WORDS - 1, Math.floor( age * material.fps ) );
		const scale = hypot3( matrices[at]!, matrices[at + 1]!, matrices[at + 2]! ) * group.model.nodes[0]!.scale[0]!;
		const width = (ribbon.widths[frameIndex] ?? 1) * scale;
		const alpha = frame.opacity( actor );
		pushRibbonPoint( points, matrices, at + TRANSLATION, material.colors, color * COLOR_WORDS, alpha, width );
	}

	/*
	================
	collectRibbonGroups

	One actor's ribbon points into ribbonGroups: its births' one chain.
	================
	*/
	function collectRibbonGroups( frame: PrepareFrame, group: GroupFrame, p: number, actor: CharacterActor ) {
		const primitive = group.model.primitives[p]!;
		history = emitters.history( actor.gid )!;
		const count = orderRibbonElements( primitive.emission!.births.length );
		groupChains.clear();
		ribbonGroups.length = 0;
		for ( let k = 0; k < count; k++ ) pushElement( frame, group, p, actor, ribbonOrder[k]! );
	}

	/*
	================
	writeStrip

	One group's drawn points as a strip at the cursor; a strip whose point
	count changed relays the indices.
	================
	*/
	function writeStrip( frame: PrepareFrame, ribbon: RibbonBuffers, points: RibbonChain, spline: boolean ) {
		if ( spline ) ribbonSpline( points, ribbonDrawn, ribbonWork );
		else ribbonPolyline( points, ribbonDrawn );
		if ( !ribbonDrawn.count ) return;
		ribbonStrip( ribbonDrawn, frame.view!, ribbon, cursor.vertex, cursor.index, ribbonWork );
		if ( ribbon.strips[cursor.strip] !== ribbonDrawn.count ) {
			ribbon.strips[cursor.strip] = ribbonDrawn.count;
			cursor.relaid = true;
		}
		cursor.strip++;
		cursor.vertex += ribbonDrawn.count * STRIP_SIDES;
		cursor.index += (ribbonDrawn.count - 1) * SEGMENT_INDICES;
	}

	/*
	================
	uploadRibbon

	The ribbon's first draw: dynamic vertices over its streams.
	================
	*/
	function uploadRibbon( frame: PrepareFrame, group: GroupFrame, p: number, ribbon: RibbonBuffers ): GeometryDraw {
		const { preview, view } = frame, primitive = group.model.primitives[p]!;
		return frame.geometry.upload( {
			dynamicVertices: true,
			positions: ribbon.positions,
			colors: ribbon.colors,
			uvs: ribbon.uvs,
			indices: ribbon.indices,
			transform: preview ? view! : identity(),
			world: !preview,
			instances: identity(),
			material: {
				...(group.modifierClocks?.[p]?.material ?? primitive.geometry.material!),
				...(group.rows[0]!.deferredParticle ? { deferredParticle: true } : {}),
				...(preview ? { fogDisabled: true } : {})
			}
		}, group.resource.textures[primitive.image] );
	}

	/*
	================
	graphRow

	Row r of a graph ribbon request: the actor's instance, its tick
	fraction and graph time, its opacity and its holder follow.
	================
	*/
	function graphRow(
		frame: PrepareFrame,
		request: GraphRibbonRequest,
		r: number,
		actor: CharacterActor | undefined
	) {
		const history = actor && emitters.history( actor.gid ), clock = history?.graph, follow = history?.follow;
		request.instances[r] = clock?.id ?? NO_INSTANCE;
		if ( !actor || !clock || !follow ) return;
		const graphTime = particleGraphTime( clock, actor.time );
		request.times[r] = graphTime;
		request.fractions[r] = graphTime * PARTICLE_TICKS_PER_SECOND - clock.frame;
		request.opacities[r] = frame.opacity( actor );
		request.follows.set( follow, r * HOLDER_FOLLOW );
	}

	/*
	================
	drawGraphRibbon

	A graph ribbon primitive's draw: a fixed run of points for each row of
	the batch's capacity, stripped on the GPU from each row's instance
	(GraphRibbonRequest); a row without an actor is padded empty.
	================
	*/
	function drawGraphRibbon( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const { rows, batch } = group, primitive = group.model.primitives[p]!, emission = primitive.emission!;
		const points = ribbonRowPoints( emission.capacity ?? emission.births.length ), slots = group.capacity;
		const capacity = slots * points * STRIP_SIDES;
		let ribbon = batch.ribbons[p];
		if ( ribbon?.capacity !== capacity ) {
			ribbon = batch.ribbons[p] = newRibbon( capacity );
			ribbon.indices.set( graphIndices( slots, points ) );
		}
		let request = graphRequests.get( ribbon );
		if ( !request ) graphRequests.set( ribbon, request = newGraphRequest( primitive, slots, points ) );
		request.rows = slots;
		request.view.set( frame.view! );
		for ( let r = 0; r < slots; r++ ) graphRow( frame, request, r, rows[r] );
		let draw = batch.draws[p];
		if ( !draw ) draw = batch.draws[p] = uploadRibbon( frame, group, p, ribbon );
		else if ( frame.preview ) frame.geometry.updateTransform( draw, frame.view! );
		frame.geometry.graphRibbon?.( draw, request );
		const probe = hooks.probe();
		probe?.characterCount( "ribbon-vertices", capacity );
		return draw;
	}

	return {
		/*
		================
		drawRibbon

		A ribbon primitive's strips for every row, written into the batch's
		reused vertex streams and uploaded as one dynamic draw. Only vertices
		either frame wrote can differ from the uploaded stream.
		================
		*/
		drawRibbon( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
			const geometry = frame.geometry, { rows, batch } = group, primitive = group.model.primitives[p]!;
			if ( primitive.particleEmitter !== undefined && group.model.particleGraph ) {
				return drawGraphRibbon( frame, group, p );
			}
			const capacity = ribbonCapacity( primitive, rows.length );
			let ribbon = batch.ribbons[p];
			if ( ribbon?.capacity !== capacity ) ribbon = batch.ribbons[p] = newRibbon( capacity );
			cursor.vertex = cursor.index = cursor.strip = 0;
			cursor.relaid = false;
			for ( const actor of rows ) {
				collectRibbonGroups( frame, group, p, actor );
				for ( const points of ribbonGroups ) writeStrip( frame, ribbon, points, !!primitive.ribbon!.spline );
			}
			const { vertex, index, strip } = cursor;
			const relaid = cursor.relaid || strip !== ribbon.stripCount;
			ribbon.stripCount = strip;
			const touched = Math.max( vertex, ribbon.used );
			clearTail( ribbon, vertex );
			ribbon.used = vertex;
			let draw = batch.draws[p];
			if ( !draw ) {
				draw = batch.draws[p] = uploadRibbon( frame, group, p, ribbon );
			} else {
				ribbonRange[0]![1] = touched;
				const range = touched ? ribbonRange : [];
				geometry.updatePositions( draw, ribbon.positions, ribbon.colors, ribbon.uvs, range );
				if ( frame.preview ) geometry.updateTransform( draw, frame.view! );
			}
			if ( relaid ) geometry.updateIndices( draw, ribbon.indices.subarray( 0, index ) );
			const probe = hooks.probe();
			probe?.characterCount( "ribbon-vertices", vertex );
			return draw;
		}
	};
}

export type CharacterRibbons = ReturnType<typeof createCharacterRibbons>;
