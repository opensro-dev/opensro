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

===========================================================================
*/
import type { CharacterActor, CharacterPrimitive } from "@/engine/contracts/character";
import { particleSlot, SLOT_ALIVE, type ParticleGraphState } from "@/engine/foundation/animation/particle-graph-slots";
import { particleGraphTime } from "@/engine/foundation/animation/particle-graph-clock";
import { PARTICLE_TICKS_PER_SECOND } from "@/engine/foundation/animation/particle-presentation";
import {
	createRibbonChain,
	pushRibbonPoint,
	ribbonPolyline,
	ribbonSpline,
	ribbonStrip,
	type RibbonChain
} from "@/engine/foundation/rendering/particle-ribbon";
import { identity } from "@/engine/foundation/rendering/world-math";
import { hypot3 } from "@/engine/foundation/math/hypot";
import type { GeometryDraw } from "../internal/gpu-contract";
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

type Element = {
	graph: ParticleGraphState | undefined;
	emitter: number;
	history: EmitterHistory;
	graphTime: number;
};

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
	// The actor whose elements are being collected (collectRibbonGroups).
	const element: Element = { graph: undefined, emitter: 0, history: undefined!, graphTime: 0 };

	/*
	================
	insertByBirth

	Element b into ribbonOrder[0..count], newest first by birth; ties keep
	slot order.
	================
	*/
	function insertByBirth( graph: ParticleGraphState, base: number, count: number, b: number ) {
		let at = count;
		while ( at > 0 && graph.birth[base + ribbonOrder[at - 1]!]! < graph.birth[base + b]! ) {
			ribbonOrder[at] = ribbonOrder[at - 1]!;
			at--;
		}
		ribbonOrder[at] = b;
	}

	/*
	================
	orderRibbonElements

	Newest first into ribbonOrder: graph emitter n's live elements by birth
	(ties keep slot order), or the emission's births in reverse. Returns the
	count.
	================
	*/
	function orderRibbonElements( graph: ParticleGraphState | undefined, n: number | undefined, births: number ) {
		const elements = graph && n !== undefined, base = elements ? graph.plan.base[n]! : 0;
		const total = elements ? graph.counts[n]! : births;
		if ( ribbonOrder.length < total ) ribbonOrder = new Int32Array( total * ORDER_GROWTH );
		let count = 0;
		for ( let i = 0; i < total; i++ ) {
			if ( !elements ) ribbonOrder[count++] = total - 1 - i;
			else if ( graph.flags[base + i]! & SLOT_ALIVE ) insertByBirth( graph, base, count++, i );
		}
		return count;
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

	Element b's point into its group, when it is alive at the actor's time.
	A live element's parent holds it, so its slot names one parent. A graph
	element's frame already carries the header scale; a birth's does not.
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
		const { graph, emitter, history } = element, matrices = history.matrices[p]!;
		const s = graph ? particleSlot( graph, emitter, b ) : -1;
		const birth = graph ? graph.clockBirth[s]! / PARTICLE_TICKS_PER_SECOND : emission.births[b]!;
		if ( !graph && actor.emissionEnd !== undefined && birth >= actor.emissionEnd ) return;
		const points = groupChain( graph ? graph.parent[s]! : NO_GROUP );
		const elapsed = (graph ? element.graphTime : actor.time) - birth;
		const age = emission.loop && elapsed >= 0 ? elapsed % emission.lifetime : elapsed;
		const at = b * MATRIX_FLOATS;
		if ( age < 0 || age >= emission.lifetime || !Number.isFinite( matrices[at + MATRIX_LAST] ) ) return;
		const material = primitive.materialFrames!;
		const frameIndex = Math.min( ribbon.widths.length - 1, Math.floor( age * ribbon.fps ) );
		const color = Math.min( material.colors.length / COLOR_WORDS - 1, Math.floor( age * material.fps ) );
		const scale = hypot3( matrices[at]!, matrices[at + 1]!, matrices[at + 2]! ) *
			(graph ? 1 : group.model.nodes[0]!.scale[0]!);
		const width = (ribbon.widths[frameIndex] ?? 1) * scale;
		const alpha = frame.opacity( actor );
		pushRibbonPoint( points, matrices, at + TRANSLATION, material.colors, color * COLOR_WORDS, alpha, width );
	}

	/*
	================
	collectRibbonGroups

	One actor's ribbon points into ribbonGroups, a chain per element group.
	Graph elements are born on the graph's own clock.
	================
	*/
	function collectRibbonGroups( frame: PrepareFrame, group: GroupFrame, p: number, actor: CharacterActor ) {
		const primitive = group.model.primitives[p]!, history = emitters.history( actor.gid )!;
		const graph = primitive.particleEmitter === undefined ? undefined : history.graph;
		const graphTime = history.graph ? particleGraphTime( history.graph, actor.time ) : actor.time;
		element.graph = graph;
		element.emitter = primitive.particleEmitter ?? 0;
		element.history = history;
		element.graphTime = graphTime;
		const count = orderRibbonElements( graph, primitive.particleEmitter, primitive.emission!.births.length );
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
