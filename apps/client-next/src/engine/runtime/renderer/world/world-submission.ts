/*
===========================================================================

world-submission.ts - the frame's draw list from the walk's marks

CObjRenderer::QueueObject (0xAAE9C0) appends; 0xA5EE80 consumes that
order. The walk's marked groups are put in draw order (the order table's
index), the phase boundaries fall out of the same pass, the transparent
tail is sorted far to near, and the draws are listed with the static runs'
places between them. Ordering costs what the walk found, not the scene
size: the static block takes no part.

Upload gives every admitted group a unique resource handle; its identity
already covers scene replacement and binding growth. Layer members share
their layer's draw: it is submitted once, at its first member. Members are
terrain, so only the opaque phases shift.

===========================================================================
*/
import type { WorldGroup } from "@/engine/contracts/scene";
import type { GeometryDraw, WorldPersistent } from "../internal/gpu-contract";
import { hypot3 } from "@/engine/foundation/math/hypot";
import type { createTerrainLayers } from "./terrain-layers";
import { PHASE_BLENDED, PHASE_OBJECTS, renderModeHides, type WorldRenderModes } from "./world-groups";
import type { WorldOrder } from "./world-order";

/*
================
SubmissionPorts
================
*/
export type SubmissionPorts = {
	order: WorldOrder;
	layers: ReturnType<typeof createTerrainLayers>;
	modes: WorldRenderModes;
};

/*
================
createWorldSubmission
================
*/
export function createWorldSubmission( ports: SubmissionPorts ) {
	const table = ports.order.table, layers = ports.layers;
	let terrainEnd = 0, transparentStart = 0, visibleCount = 0, submitPass = 0, rebuilds = 0;
	let selected: GeometryDraw[] = [], pickGroups: WorldGroup[] = [];
	// Reused lists: the next draws and the static runs' places.
	const next: GeometryDraw[] = [], at: number[] = [];

	/*
	================
	orderMarked

	The marked order indices in draw order, their marks cleared, and the
	phase boundaries.
	================
	*/
	function orderMarked() {
		const marked = table.marked.subarray( 0, table.markedCount ).sort();
		table.markedCount = 0;
		visibleCount = 0;
		terrainEnd = -1;
		transparentStart = -1;
		for ( let m = 0; m < marked.length; m++ ) {
			const index = marked[m]!, phase = table.phase[index]!;
			table.marks[index] = 0;
			if ( terrainEnd < 0 && phase >= PHASE_OBJECTS ) terrainEnd = visibleCount;
			if ( transparentStart < 0 && phase === PHASE_BLENDED ) transparentStart = visibleCount;
			table.visible[visibleCount++] = index;
		}
		if ( terrainEnd < 0 ) terrainEnd = visibleCount;
		if ( transparentStart < 0 ) transparentStart = visibleCount;
	}

	/*
	================
	sortTransparent

	Far to near. Each group's distance is taken once, not per comparison;
	ties keep draw order.
	================
	*/
	function sortTransparent( eye: readonly number[] ) {
		const depth = table.depth;
		for ( let i = transparentStart; i < visibleCount; i++ ) {
			const index = table.visible[i]!, c = table.groups[index]!.center;
			depth[index] = hypot3( c[0] - eye[0]!, c[1] - eye[1]!, c[2] - eye[2]! );
		}
		table.visible.subarray( transparentStart, visibleCount ).sort( ( a, b ) => depth[b]! - depth[a]! || a - b );
	}

	/*
	================
	listPickGroups

	The visible groups in draw order: what a pick may hit.
	================
	*/
	function listPickGroups() {
		const ordered: WorldGroup[] = new Array( visibleCount );
		for ( let i = 0; i < visibleCount; i++ ) ordered[i] = table.groups[table.visible[i]!]!;
		pickGroups = ordered;
	}

	/*
	================
	placeRuns

	Static runs ordered before index go in first. Terrain orders before
	every object, and the transparent groups after them, so their own depth
	order never meets a run.
	================
	*/
	function placeRuns( segment: number, index: number ): number {
		if ( !table.staticShown ) return segment;
		while ( segment < table.staticOrders.length && table.staticOrders[segment]! < index ) {
			at.push( next.length );
			segment++;
		}
		return segment;
	}

	/*
	================
	listDraws

	A group a negated graphic option hides leaves the frame here, at
	submission, like a draw that never resolved: the phase boundaries shift
	over it the same way.
	================
	*/
	function listDraws() {
		const pass = ++submitPass;
		let shifted = 0, segment = 0;
		next.length = 0;
		at.length = 0;
		table.staticShown = ports.modes.mapObjects && table.staticSegments.length > 0;
		for ( let i = 0; i < visibleCount; i++ ) {
			const index = table.visible[i]!, layer = table.layers[index];
			segment = placeRuns( segment, index );
			const draw = layer ? layers.drawInPass( layer, pass ) : table.draws[index]!;
			const hidden = draw === null || renderModeHides( ports.modes, table.groups[index]! );
			if ( hidden && i < terrainEnd ) shifted++;
			if ( !hidden ) next.push( draw! );
		}
		terrainEnd -= shifted;
		transparentStart -= shifted;
		placeRuns( segment, Infinity );
	}

	/*
	================
	sameList
	================
	*/
	function sameList<T>( a: readonly T[], b: readonly T[] ): boolean {
		if ( a.length !== b.length ) return false;
		for ( let i = 0; i < a.length; i++ ) if ( a[i] !== b[i] ) return false;
		return true;
	}

	/*
	================
	commitBlock

	The static runs are submitted apart from the draws (persistent): only
	the walked part and the runs' places are compared here.
	================
	*/
	function commitBlock() {
		if ( table.staticBlock?.revision === table.staticRevision && sameList( at, table.staticAt ) ) return;
		table.staticAt = at.slice();
		const block: WorldPersistent = {
			blocks: table.staticSegments,
			at: table.staticAt,
			revision: table.staticRevision
		};
		table.staticBlock = table.staticShown ? block : undefined;
	}

	return {
		terrainEnd: () => terrainEnd,
		transparentStart: () => transparentStart,
		selected: () => selected,
		pickGroups: () => pickGroups,
		rebuilds: () => rebuilds,
		persistent: (): WorldPersistent | undefined => table.staticShown ? table.staticBlock : undefined,
		/*
		================
		compose

		The walk's marked groups become the frame's draws.
		================
		*/
		compose( eye: readonly number[] ) {
			orderMarked();
			sortTransparent( eye );
			listPickGroups();
			listDraws();
			commitBlock();
			if ( sameList( next, selected ) ) return;
			selected = next.slice();
			rebuilds++;
		},
		/*
		================
		clear

		A new scene or a lost device: nothing is drawn or picked.
		================
		*/
		clear() {
			selected = [];
			pickGroups = [];
		}
	};
}

export type WorldSubmission = ReturnType<typeof createWorldSubmission>;
