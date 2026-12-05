/*
===========================================================================

world-walk.ts - the selection walk: which walked groups the frame draws

Runs over the walk table (walk-table.ts) whenever the view, the fades, the
target cell, a terrain layer or a render mode moved, and marks every group
the frame draws in the order table (world-order.ts):

- sky: always;
- an unchanged view replays last walk's verdict of unfaded groups;
- terrain: its ranges for the eye cell and view (world-terrain.ts), decided
  from the table when the cell and the choice stamp still hold;
- instanced: every resident placement's fade ticks, whatever the frustum;
  the list of faded-in placements is rebuilt only when one alpha changed,
  and the group's sphere decides it;
- plain objects: their sphere, or the GPU cull once adopted.

A dungeon room's groups take part only while the active block's
visibility list names it.

===========================================================================
*/
import type { RenderFrameProbe } from "@/engine/contracts/runtime";
import type { WorldGroup, WorldScene } from "@/engine/contracts/scene";
import type { GeometryCommands, GeometryDraw } from "../internal/gpu-contract";
import { visibleFrustumSphere } from "@/engine/foundation/rendering/world-math";
import {
	fadeKeeps,
	FADE_KEEPS_IN,
	FADE_KEEPS_OUT,
	residentSlots,
	SLOT_SCENERY,
	SLOT_UNFADED,
	WALK_INSTANCED,
	WALK_SKY,
	WALK_TERRAIN
} from "./walk-table";
import { FADE_IN, FADE_OUT, type WorldFades } from "./world-fades";
import { MATRIX_FLOATS, objectFadeDistance } from "./world-groups";
import { WALK_SPHERE_WORDS, type WorldOrder } from "./world-order";
import { instanceSelection, type GroupSelection, type WorldSelections } from "./world-selections";
import type { WorldTerrain } from "./world-terrain";

// A triangle's indices.
const TRIANGLE_INDICES = 3;
// A placement's published alpha when fully shown, and its slot's mark when
// faded out.
const ALPHA_OPAQUE = 255;
const ALPHA_HIDDEN = -1;
// Opacity is the published alpha over this.
const ALPHA_SCALE = 255;
// Origin words per placement slot.
const ORIGIN_WORDS = 3;

/*
================
WalkFrame

The walk's per-frame inputs, written in place by the world renderer (no
per-frame object).
================
*/
export type WalkFrame = {
	geometry: GeometryCommands | null;
	scene: WorldScene | null;
	dungeonBlock: number | undefined;
	viewChanged: boolean;
	eye: readonly number[];
	targetCellX: number;
	targetCellZ: number;
	frustum: Float64Array | null;
	reflectionFrustum: Float64Array | undefined;
	sceneryRange: number;
	dt: number;
	probe: RenderFrameProbe | undefined;
	sampleDetails: boolean;
};

/*
================
WalkPorts
================
*/
export type WalkPorts = {
	order: WorldOrder;
	fades: WorldFades;
	terrain: WorldTerrain;
	selections: WorldSelections;
	draws: Map<WorldGroup, GeometryDraw>;
};

/*
================
createWorldWalk
================
*/
export function createWorldWalk( ports: WalkPorts ) {
	const order = ports.order, table = order.table, fadeOwner = ports.fades, fades = fadeOwner.fades;
	const frame: WalkFrame = {
		geometry: null,
		scene: null,
		dungeonBlock: undefined,
		viewChanged: true,
		eye: [ 0, 0, 0 ],
		targetCellX: 0,
		targetCellZ: 0,
		frustum: null,
		reflectionFrustum: undefined,
		sceneryRange: 0,
		dt: 0,
		probe: undefined,
		sampleDetails: false
	};
	// Selection walks so far (walk-table.ts seen), by walk index the
	// instanced groups' selection caches, and the last walk's census.
	let stamp = 0, caches: (GroupSelection | undefined)[] = [], triangles = 0, walkedGroups = 0, changing = false;

	/*
	================
	mark

	The walked group is drawn this frame, with tris triangles.
	================
	*/
	function mark( walked: number, tris: number ) {
		order.markVisible( walked );
		table.walk.seen[walked] = stamp;
		table.walk.triangles[walked] = tris;
		triangles += tris;
	}

	/*
	================
	dungeonHidden

	A dungeon room's group outside the active block's visibility list.
	================
	*/
	function dungeonHidden( group: WorldGroup ): boolean {
		const visibility = frame.scene?.dungeonVisibility;
		if ( !visibility || group.dungeonBlock === undefined ) return false;
		const blocks = frame.dungeonBlock === undefined ? undefined : visibility[frame.dungeonBlock];
		return !blocks?.includes( group.dungeonBlock );
	}

	/*
	================
	sphereVisible

	The sphere inside the view or the water mirror's.
	================
	*/
	function sphereVisible( x: number, y: number, z: number, radius: number ): boolean {
		if ( visibleFrustumSphere( frame.frustum!, x, y, z, radius ) ) return true;
		return !!frame.reflectionFrustum && visibleFrustumSphere( frame.reflectionFrustum, x, y, z, radius );
	}

	/*
	================
	detail

	Brackets an instanced stage for the probe's sampled details.
	================
	*/
	function detail( name: string, begin: boolean ) {
		if ( !frame.sampleDetails ) return;
		if ( begin ) frame.probe?.detailBegin?.( name );
		else frame.probe?.detailEnd?.( name );
	}

	/*
	================
	resolveRows

	Placement identity resolves once each fade epoch (rows change when the
	fades compact or clear). A building's material pieces share one row.
	================
	*/
	function resolveRows( walked: number, group: WorldGroup ) {
		const walk = table.walk, epoch = fadeOwner.epoch();
		if ( walk.rowsEpoch[walked] === epoch ) return;
		const descriptors = group.visibility!, base = walk.slotBase[walked]!;
		for ( let slot = 0; slot < descriptors.length; slot++ ) {
			walk.row[base + slot] = fades.row( descriptors[slot]!.id );
		}
		walk.rowsEpoch[walked] = epoch;
	}

	/*
	================
	steady

	Whether a row only takes the frame stamp: unchanged since last frame in
	a steady state, or in a steady state the group's eye distances cannot
	leave.
	================
	*/
	function steady( row: number, keeps: number, fadeFrame: number ): boolean {
		const state = fades.state( row );
		const settled = state === FADE_OUT || state === FADE_IN;
		if ( !frame.viewChanged && settled && fades.lastFrame( row ) === ((fadeFrame - 1) >>> 0) ) return true;
		return state === FADE_IN && (keeps & FADE_KEEPS_IN) !== 0 ||
			state === FADE_OUT && (keeps & FADE_KEEPS_OUT) !== 0;
	}

	/*
	================
	slotAlpha

	Ticks the fade of placement slot g; its published alpha, or -1 out.
	================
	*/
	function slotAlpha( g: number, keeps: number ): number {
		const walk = table.walk, slotKind = walk.slotKind[g]!;
		if ( slotKind === SLOT_UNFADED ) return ALPHA_OPAQUE;
		const row = walk.row[g]!, fadeFrame = fadeOwner.frame();
		fades.visit( row, fadeFrame );
		if ( fades.lastFrame( row ) !== fadeFrame && steady( row, keeps, fadeFrame ) ) fades.stamp( row, fadeFrame );
		else if ( fades.lastFrame( row ) !== fadeFrame ) {
			const at = g * ORIGIN_WORDS, origin = walk.origin;
			const distance = objectFadeDistance( frame.eye, origin[at]!, origin[at + 1]!, origin[at + 2]! );
			const range = slotKind === SLOT_SCENERY ? frame.sceneryRange : walk.range[g]!;
			fades.advance( row, distance, walk.radius[g]!, range, frame.dt, fadeFrame );
		}
		const state = fades.state( row );
		if ( fadeOwner.moving( state ) ) changing = true;
		return state !== FADE_OUT ? fades.published( row ) : ALPHA_HIDDEN;
	}

	/*
	================
	tickFades

	Fade state ticks for every resident object, whatever the frustum. Each
	resident slot keeps its published alpha, or -1 when out; true when one
	of those changed.
	================
	*/
	function tickFades( walked: number, resident: number, faded: boolean ): boolean {
		const walk = table.walk, base = walk.slotBase[walked]!;
		// Objects in a steady state this group's eye distances cannot leave
		// take only the frame stamp advanceObjectFade would give them.
		const keeps = faded ? fadeKeeps( walk, walked, frame.eye, frame.sceneryRange ) : 0;
		let changed = false;
		for ( let n = 0; n < resident; n++ ) {
			const alpha = slotAlpha( base + walk.resident[base + n]!, keeps );
			if ( walk.alpha[base + n] === alpha ) continue;
			walk.alpha[base + n] = alpha;
			changed = true;
		}
		return changed;
	}

	/*
	================
	writePlacement

	Placement source (a matrix offset) at list position count, with alpha;
	true when the list's bytes changed.
	================
	*/
	function writePlacement( cache: GroupSelection, source: Float32Array, count: number, from: number, alpha: number ) {
		let dirty = false;
		if ( cache.sourceInstances![count] !== from ) {
			cache.instances!.set( source.subarray( from, from + MATRIX_FLOATS ), count * MATRIX_FLOATS );
			cache.sourceInstances![count] = from;
			dirty = true;
		}
		if ( cache.alphas![count] === alpha ) return dirty;
		cache.alphas![count] = alpha;
		if ( cache.opacity ) cache.opacity[count] = alpha / ALPHA_SCALE;
		return true;
	}

	/*
	================
	rebuildList

	The group draws every resident placement that is faded in, in slot
	order. Native rejects each placement's bound against the frustum before
	submission (8AA9C5..8AA9D8, A2D410); here the group's sphere is tested
	and the GPU clips placements outside the view, so turning the camera
	neither re-tests nor re-uploads placements.
	================
	*/
	function rebuildList( walked: number, group: WorldGroup, resident: number ) {
		const walk = table.walk, base = walk.slotBase[walked]!, source = group.geometry.instances!;
		const cache = caches[walked] ??= instanceSelection( ports.selections, group );
		let count = 0, dirty = false;
		for ( let n = 0; n < resident; n++ ) {
			const alpha = walk.alpha[base + n]!;
			if ( alpha < 0 ) continue;
			dirty = writePlacement( cache, source, count++, walk.resident[base + n]! * MATRIX_FLOATS, alpha ) || dirty;
		}
		dirty ||= count !== (cache.instanceCount ?? 0);
		cache.instanceCount = count;
		walk.count[walked] = count;
		if ( !dirty ) return;
		const instances = cache.instances!.subarray( 0, count * MATRIX_FLOATS );
		const draw = frame.geometry!.updateInstances(
			ports.draws.get( group )!,
			instances,
			cache.opacity?.subarray( 0, count )
		);
		ports.draws.set( group, draw );
		table.draws[walk.order[walked]!] = draw;
	}

	/*
	================
	walkInstanced
	================
	*/
	function walkInstanced( walked: number, group: WorldGroup ) {
		const walk = table.walk, faded = walk.faded[walked] === 1;
		detail( "world-instance-setup", true );
		const cellX = walk.residentCell[walked * 2], cellZ = walk.residentCell[walked * 2 + 1];
		const resident = residentSlots( walk, walked, frame.targetCellX, frame.targetCellZ );
		// A new resident list renumbers the per-slot alphas.
		let listChanged = walk.count[walked]! < 0 || cellX !== frame.targetCellX || cellZ !== frame.targetCellZ;
		if ( faded ) resolveRows( walked, group );
		detail( "world-instance-setup", false );
		detail( "world-instance-loop", true );
		listChanged = tickFades( walked, resident, faded ) || listChanged;
		detail( "world-instance-loop", false );
		detail( "world-instance-upload", true );
		if ( listChanged ) rebuildList( walked, group, resident );
		detail( "world-instance-upload", false );
		const count = walk.count[walked]!;
		if ( count && instancedVisible( walked ) ) mark( walked, walk.instanceTriangles[walked]! * count );
	}

	/*
	================
	instancedVisible

	The GPU cull once adopted, else the walk table's sphere.
	================
	*/
	function instancedVisible( walked: number ): boolean {
		const walk = table.walk, draw = table.draws[walk.order[walked]!];
		if ( table.walkGpuCull[walked] === 1 && order.adoptInstancedCull( frame.geometry!, draw, walked ) ) return true;
		const sphere = walk.sphere, at = walked * WALK_SPHERE_WORDS;
		return sphereVisible( sphere[at]!, sphere[at + 1]!, sphere[at + 2]!, sphere[at + 3]! );
	}

	/*
	================
	walkPlain
	================
	*/
	function walkPlain( walked: number, group: WorldGroup ) {
		const draw = table.draws[table.walk.order[walked]!];
		const gpu = table.walkGpuCull[walked] === 1 && order.adoptObjectCull( frame.geometry!, draw, group );
		const c = group.center;
		if ( !gpu && !sphereVisible( c[0], c[1], c[2], group.radius ) ) return;
		const placements = group.geometry.instances!.length / MATRIX_FLOATS;
		mark( walked, group.geometry.indices.length / TRIANGLE_INDICES * placements );
	}

	/*
	================
	terrainHeld

	A terrain group's choice depends on the eye cell and choice stamp
	alone: unchanged, it is decided from the table, without the group's
	objects.
	================
	*/
	function terrainHeld( walked: number, eyeCellX: number, eyeCellZ: number ): boolean {
		const walk = table.walk;
		return walk.cell[walked * 2] === eyeCellX && walk.cell[walked * 2 + 1] === eyeCellZ &&
			walk.terrainView[walked] === ports.terrain.stamp();
	}

	/*
	================
	walkGroup

	One walked group, by its kind.
	================
	*/
	function walkGroup( walked: number, eyeCellX: number, eyeCellZ: number ) {
		const walk = table.walk, group = walk.groups[walked]!, kind = walk.kind[walked]!;
		if ( dungeonHidden( group ) ) return;
		if ( kind === WALK_SKY ) return mark( walked, 0 );
		if ( !frame.viewChanged && !walk.faded[walked] ) {
			if ( walk.seen[walked] === stamp - 1 ) mark( walked, walk.triangles[walked]! );
			return;
		}
		if ( kind === WALK_TERRAIN && terrainHeld( walked, eyeCellX, eyeCellZ ) ) {
			const indices = walk.count[walked]!;
			if ( indices > 0 ) mark( walked, indices / TRIANGLE_INDICES );
			return;
		}
		if ( kind === WALK_TERRAIN && group.ranges ) {
			const indices = ports.terrain.select( walk, walked, group );
			if ( indices ) mark( walked, indices / TRIANGLE_INDICES );
			return;
		}
		if ( kind === WALK_INSTANCED ) return walkInstanced( walked, group );
		walkPlain( walked, group );
	}

	return {
		frame,
		triangles: () => triangles,
		walkedGroups: () => walkedGroups,
		/*
		================
		run

		Walks every group of the table; true when a fade is mid-transition.
		================
		*/
		run( eyeCellX: number, eyeCellZ: number ): boolean {
			const groups = table.walk.groups;
			stamp++;
			triangles = 0;
			changing = false;
			table.markedCount = 0;
			walkedGroups = groups.length;
			for ( let walked = 0; walked < groups.length; walked++ ) walkGroup( walked, eyeCellX, eyeCellZ );
			return changing;
		},
		/*
		================
		idle

		A stationary frame walks nothing.
		================
		*/
		idle() {
			walkedGroups = 0;
		},
		/*
		================
		reset

		A new walk table: its selection caches resolve again.
		================
		*/
		reset() {
			caches = [];
			triangles = 0;
		}
	};
}

export type WorldWalk = ReturnType<typeof createWorldWalk>;
