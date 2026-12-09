/*
===========================================================================

particle-graph-frames.ts - each graph instance's frame, shared by its
streams

What a retained graph stream's rows read each frame instead of carrying it
(particle-shader.ts): the graph's time on its own clock and its tick
fraction, published once a frame by the simulation that already computes
them (character-emitters.ts advanceGraphEmitter), its holder follow
(particle-holder-link.ts), which the graph's step writes on the GPU after
this table's upload (particle-graph-shader.ts), and the frame's view axes.
The mirror holds an identity follow for every slot: an upload whose span
covers a slot no step wrote this frame leaves its elements where they
ticked, never collapsed.
Every stream of a graph names the same frame, so a frame's dynamic input
goes up in one write of the table instead of one actor row a stream.

A frame lives at a stable slot. Graph ids only grow, so they never index
the table; a released slot returns to the free list after the frame's
dispatches are recorded (upload), and each claim advances the slot's
generation: a row still naming a slot whose generation moved on draws
nothing.

===========================================================================
*/
import { cameraAxes } from "@/engine/foundation/rendering/effect-billboard";
import {
	GRAPH_FRAME_FLOATS,
	GRAPH_FRAME_FOLLOW,
	GRAPH_FRAME_FRACTION,
	GRAPH_FRAME_GENERATION,
	GRAPH_FRAME_TIME,
	GRAPH_FRAMES_START,
	GRAPH_VIEW_FLOATS,
	GRAPH_VIEWS,
	GRAPH_VIEW_Y,
	VEC4_FLOATS
} from "./particle-layout";
import { createResidentStore } from "./particle-resident";
import type { Retire } from "./retirement";

// Generations stay exact in a float: they wrap before 2^24, skipping 0.
const GENERATION_LIMIT = 1 << 24;
// A view basis: three axes of three.
const AXES = 3;
const BASIS_FLOATS = 9;
// No slot.
const NO_SLOT = -1;
// The identity follow's ones: the turn's diagonal and the move's w.
const FOLLOW_ONES = [ 0, 5, 10, 15 ];

/*
================
GraphFramePorts
================
*/
export type GraphFramePorts = {
	device: GPUDevice;
	retire: Retire;
	storageLimit: number;
};

/*
================
frameOffset

Slot's frame in floats.
================
*/
function frameOffset( slot: number ): number {
	return GRAPH_FRAMES_START + slot * GRAPH_FRAME_FLOATS;
}

/*
================
createGraphFrames
================
*/
export function createGraphFrames( ports: GraphFramePorts ) {
	const store = createResidentStore( {
		device: ports.device,
		retire: ports.retire,
		storageLimit: ports.storageLimit,
		label: "particle-graph-frames"
	} );
	const slots = new Map<number, number>(), generations: number[] = [], free: number[] = [], released: number[] = [];
	const basis = new Float64Array( BASIS_FLOATS );
	const freeViews: number[] = [];
	let top = 0, topView = 0;

	/*
	================
	writeAxes

	The view axes of mode at the header's offset, as the CPU path wrote a
	stream's (particle-streams.ts beginParticleFrame).
	================
	*/
	function writeAxes( view: Float32Array, mode: "camera" | "y", offset: number ) {
		const floats = store.floats();
		cameraAxes( view, mode, basis );
		for ( let column = 0; column < AXES; column++ ) {
			for ( let row = 0; row < AXES; row++ ) {
				floats[offset + column * VEC4_FLOATS + row] = basis[column * AXES + row]!;
			}
		}
	}

	return {
		/*
		================
		claim

		Graph id's slot: a free one, or the next; its generation advances.
		================
		*/
		claim( id: number ) {
			const slot = free.pop() ?? top++;
			store.ensure( frameOffset( slot + 1 ) );
			const generation = ((generations[slot] ?? 0) % (GENERATION_LIMIT - 1)) + 1;
			generations[slot] = generation;
			const at = frameOffset( slot );
			store.floats().fill( 0, at, at + GRAPH_FRAME_FLOATS );
			store.floats()[at + GRAPH_FRAME_GENERATION] = generation;
			for ( const one of FOLLOW_ONES ) store.floats()[at + GRAPH_FRAME_FOLLOW + one] = 1;
			store.mark( at, GRAPH_FRAME_FLOATS );
			slots.set( id, slot );
		},
		/*
		================
		release

		Graph id's slot leaves; it is reused after this frame's dispatches.
		Its generation clears in the table now, so a row still naming the
		slot draws nothing from the next upload (no generation is 0).
		================
		*/
		release( id: number ) {
			const slot = slots.get( id );
			if ( slot === undefined ) return;
			slots.delete( id );
			released.push( slot );
			const at = frameOffset( slot );
			store.floats()[at + GRAPH_FRAME_GENERATION] = 0;
			store.mark( at + GRAPH_FRAME_GENERATION, 1 );
		},
		/*
		================
		hold

		Graph id's frame names no generation while held (a graph still
		catching up, particle-graphs.ts MAX_STEP_TICKS), so its rows draw
		nothing, and names its generation again once released.
		================
		*/
		hold( id: number, held: boolean ) {
			const slot = slots.get( id );
			if ( slot === undefined ) return;
			const at = frameOffset( slot ) + GRAPH_FRAME_GENERATION, value = held ? 0 : generations[slot]!;
			if ( store.floats()[at] === value ) return;
			store.floats()[at] = value;
			store.mark( at, 1 );
		},
		/*
		================
		slot / generation

		Graph id's slot and its generation (NO_SLOT, 0: none).
		================
		*/
		slot: ( id: number ): number => slots.get( id ) ?? NO_SLOT,
		generation( id: number ): number {
			const slot = slots.get( id );
			return slot === undefined ? 0 : generations[slot]!;
		},
		/*
		================
		publish

		Graph id's frame: its time and tick fraction.
		================
		*/
		publish( id: number, time: number, fraction: number ) {
			const slot = slots.get( id );
			if ( slot === undefined ) return;
			const at = frameOffset( slot ), floats = store.floats();
			floats[at + GRAPH_FRAME_TIME] = time;
			floats[at + GRAPH_FRAME_FRACTION] = fraction;
			store.mark( at, GRAPH_FRAME_FRACTION + 1 );
		},
		/*
		================
		claimView / releaseView

		A characters pass's view header, which its retained rows name
		(particle-streams.ts writeRetainedRow), and its return.
		================
		*/
		claimView(): number {
			const index = freeViews.pop() ?? topView++;
			if ( index >= GRAPH_VIEWS ) throw Error( "Particle graph view headers exhausted" );
			store.ensure( GRAPH_FRAMES_START );
			return index;
		},
		releaseView( index: number ) {
			freeViews.push( index );
		},
		/*
		================
		view

		Pass index's camera and y view axes, in its own header.
		================
		*/
		view( view: Float32Array, index: number ) {
			const at = index * GRAPH_VIEW_FLOATS;
			writeAxes( view, "camera", at );
			writeAxes( view, "y", at + GRAPH_VIEW_Y );
			store.mark( at, GRAPH_VIEW_FLOATS );
		},
		/*
		================
		upload

		The frames published since the last upload go up in one write; the
		slots released before it become free.
		================
		*/
		upload(): number {
			const bytes = store.upload();
			for ( const slot of released.splice( 0 ) ) free.push( slot );
			return bytes;
		},
		buffer: () => store.buffer(),
		dispose: () => store.dispose()
	};
}

export type GraphFrames = ReturnType<typeof createGraphFrames>;
