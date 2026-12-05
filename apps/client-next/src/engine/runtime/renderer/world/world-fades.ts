/*
===========================================================================

world-fades.ts - placement fade state across frames and scenes

Object fades by placement (object-fades.ts) and the bookkeeping around
them: the fade frame stamps, the frame the last walk selected at, the
frames a stationary camera deferred, whether any fade is still moving,
and the scene the fades belong to. Placements keep their fade identity
across outdoor scenes: a crossing must not fade every retained building
in again. Row numbers change when the fades are compacted or cleared;
epoch tells a group to resolve its rows again.

===========================================================================
*/
import type { WorldScene } from "@/engine/contracts/scene";
import { planeKindOf } from "@/engine/foundation/world/plane";
import { createObjectFades } from "./object-fades";

// Fade states (object-fades.ts): out, fading in, in, fading out.
export const FADE_OUT = 0;
export const FADE_IN = 2;
const FADE_ENTERING = 1;
const FADE_LEAVING = 3;

/*
================
createWorldFades
================
*/
export function createWorldFades() {
	const fades = createObjectFades();
	let epoch = 0, frame = 0, selectedFrame = -1, seconds: number | null = null, scene: WorldScene | null = null;
	// The stationary early-out's deferred frame stamp, and whether a fade
	// moved during the last walk.
	let retainedFrame: number | null = null, changing = true;

	/*
	================
	keepPlaced

	Only the placements of scene keep their fades.
	================
	*/
	function keepPlaced( next: WorldScene ) {
		const placed = new Set<string>();
		for ( const group of next.groups ) {
			for ( const descriptor of group.visibility ?? [] ) placed.add( descriptor.id );
		}
		fades.keepOnly( placed );
	}

	return {
		fades,
		epoch: () => epoch,
		frame: () => frame,
		selectedFrame: () => selectedFrame,
		changing: () => changing,
		/*
		================
		commit

		The drawn scene changed from previous to next: an outdoor crossing in
		the same world keeps its placements' fades, any other change clears.
		================
		*/
		commit( previous: WorldScene | null, next: WorldScene ) {
			const sameWorld = !!previous && scene === previous && previous.residency === next.residency &&
				planeKindOf( previous.originRegion ) === "outdoor" && planeKindOf( next.originRegion ) === "outdoor";
			if ( sameWorld ) {
				keepPlaced( next );
				epoch++;
				scene = next;
				changing = true;
				return;
			}
			if ( scene === next ) return;
			fades.clear();
			epoch++;
			retainedFrame = null;
			changing = true;
			scene = next;
			seconds = null;
		},
		/*
		================
		begin

		The frame's fade step: its elapsed seconds, and a new frame stamp.
		================
		*/
		begin( now: number ): number {
			const dt = seconds === null ? 0 : Math.max( 0, now - seconds );
			seconds = now;
			frame = (frame + 1) >>> 0;
			return dt;
		},
		/*
		================
		defer

		Every resident object would receive this frame stamp without changing
		selection or opacity. Materialize those stamps only on the next walk.
		================
		*/
		defer() {
			retainedFrame = frame;
		},
		/*
		================
		beginWalk

		Only the stationary early-out defers frame stamps. An ordinary walk
		has already committed them; do not replay those writes next frame.
		================
		*/
		beginWalk() {
			if ( retainedFrame !== null ) fades.stampActive( retainedFrame );
			retainedFrame = null;
			fades.clearActive();
		},
		/*
		================
		endWalk
		================
		*/
		endWalk( moving: boolean ) {
			selectedFrame = frame;
			changing = moving;
		},
		/*
		================
		moving

		Whether a fade state is mid-transition.
		================
		*/
		moving: ( state: number ) => state === FADE_ENTERING || state === FADE_LEAVING,
		/*
		================
		shown

		Whether a placement row was selected shown by the last walk.
		================
		*/
		shown: ( row: number ) => fades.visited( row ) === selectedFrame && fades.published( row ) > 0,
		/*
		================
		clear
		================
		*/
		clear() {
			fades.clear();
			epoch++;
			scene = null;
		}
	};
}

export type WorldFades = ReturnType<typeof createWorldFades>;
