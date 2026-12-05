/*
===========================================================================

world-terrain.ts - which terrain ranges a group draws, at which LOD, with
which seams

The terrain a group submits depends on the eye cell and the view: every
range at the LOD its distance from the eye cell selects, then the frustum
culls the ranges whose sphere falls outside it - the main frustum or the
water mirror's - as the native client does each frame (A2D1B0).

Port-only: without a mirror the frustum is the cull envelope's
(cull-envelope.ts), so a turning camera re-chooses only when it leaves the
envelope; the superset it draws is clipped by the rasterizer. The two
halves change at different rates: the LOD band moves only when the eye
crosses a cell or the detail inputs change, and the frustum pass fills a
reused scratch list, so a view that culls the same set as the last one
neither copies nor uploads indices again. A terrain layer member is culled
on the GPU against the live view (index-cull.ts, port-only): its
candidates are the whole LOD band, so only the eye cell re-chooses it.

Seams: a range next to a coarser neighbour moves its odd edge vertices
onto the coarser edge (the neighbour-LOD rule), once per eye cell.

===========================================================================
*/
import type { RenderFrameProbe } from "@/engine/contracts/runtime";
import type { TerrainRange, WorldCamera, WorldGroup } from "@/engine/contracts/scene";
import type { GeometryCommands, GeometryDraw } from "../internal/gpu-contract";
import { createCullEnvelope } from "@/engine/foundation/rendering/cull-envelope";
import { prepareViewFrustum, terrainLod, visibleFrustumSphere } from "@/engine/foundation/rendering/world-math";
import type { createShadowSurfaces } from "./shadow-surfaces";
import type { createTerrainLayers } from "./terrain-layers";
import type { WalkTable } from "./walk-table";
import { terrainSelection, type GroupSelection, type WorldSelections } from "./world-selections";

// A cell's height grid: 17 x 17 samples, its last row and column 16.
const GRID_SIDE = 17;
const GRID_LAST = 16;
// Seam mask bits: the neighbour north, east, south, west is coarser.
const SEAM_NORTH = 1;
const SEAM_EAST = 2;
const SEAM_SOUTH = 4;
const SEAM_WEST = 8;
// The LOD band key's bits: full detail, the level-of-detail option.
const LOD_KEY_FULL = 2;
const LOD_KEY_LEVELS = 1;
// A seam record's vertex and height words.
const SEAM_WORDS = 2;
const POSITION_WORDS = 3;
// The choice key of an exact per-view cull (with a water mirror).
const VIEW_KEY = -1;
// The terrain choice key before any choice.
const NO_KEY = -2;
// G6B: a terrain layer member's walk row holds no view stamp (stamps are
// never negative) but its choice epoch, encoded below this base: its
// candidates are the whole LOD band, so only the eye cell and the detail
// inputs (invalidate, rechoose) choose again, never a view.
const LAYERED_VIEW_BASE = -1;

/*
================
TerrainFrame

One walk's terrain inputs: the eye cell, the detail inputs, the mirror's
frustum and the frame's GPU commands and probe.
================
*/
export type TerrainFrame = {
	geometry: GeometryCommands;
	eyeCellX: number;
	eyeCellZ: number;
	fullDetail: boolean;
	levelOfDetail: boolean;
	reflectionFrustum: Float64Array | undefined;
	probe: RenderFrameProbe | undefined;
	sampleDetails: boolean;
};

/*
================
TerrainPorts
================
*/
export type TerrainPorts = {
	selections: WorldSelections;
	layers: ReturnType<typeof createTerrainLayers>;
	draws: Map<WorldGroup, GeometryDraw>;
	surfaces: ReturnType<typeof createShadowSurfaces>;
	orderOf: ( group: WorldGroup ) => number;
};

/*
================
neighbourCoarser

Whether the cell (x, z) draws at a coarser LOD than lod from the eye cell.
================
*/
function neighbourCoarser( frame: TerrainFrame, x: number, z: number, lod: number ): boolean {
	return lodAt( frame, (x - frame.eyeCellX) ** 2 + (z - frame.eyeCellZ) ** 2 ) > lod;
}

/*
================
lodAt

Graphic option 0x17 clear forces LOD 0 for every cell, the distance bands
aside (8B7F1D), as the "full" detail does.
================
*/
function lodAt( frame: TerrainFrame, distanceSquared: number ): number {
	return frame.fullDetail || !frame.levelOfDetail ? 0 : terrainLod( distanceSquared );
}

/*
================
seamMask

range's seam mask from its four neighbours' LODs.
================
*/
function seamMask( frame: TerrainFrame, range: TerrainRange ): number {
	const [cx, cz] = range.cell;
	return (neighbourCoarser( frame, cx, cz - 1, range.lod ) ? SEAM_NORTH : 0) |
		(neighbourCoarser( frame, cx + 1, cz, range.lod ) ? SEAM_EAST : 0) |
		(neighbourCoarser( frame, cx, cz + 1, range.lod ) ? SEAM_SOUTH : 0) |
		(neighbourCoarser( frame, cx - 1, cz, range.lod ) ? SEAM_WEST : 0);
}

/*
================
seamHeight

The height of grid sample (x, z) under seam: an odd vertex on a coarser
edge takes the mean of its edge neighbours.
================
*/
function seamHeight( heights: ArrayLike<number>, x: number, z: number, step: number, seam: number ): number {
	const northSouth = (z === 0 && (seam & SEAM_NORTH)) || (z === GRID_LAST && (seam & SEAM_SOUTH));
	if ( northSouth && oddStep( x, step ) ) {
		return (heights[z * GRID_SIDE + x - step]! + heights[z * GRID_SIDE + x + step]!) / 2;
	}
	const eastWest = (x === 0 && (seam & SEAM_WEST)) || (x === GRID_LAST && (seam & SEAM_EAST));
	if ( eastWest && oddStep( z, step ) ) {
		return (heights[(z - step) * GRID_SIDE + x]! + heights[(z + step) * GRID_SIDE + x]!) / 2;
	}
	return heights[z * GRID_SIDE + x]!;
}

/*
================
oddStep

Whether a grid coordinate is an odd multiple of step (a vertex the coarser
neighbour does not have).
================
*/
function oddStep( value: number, step: number ): boolean {
	return (value / step) % 2 === 1;
}

/*
================
stitch

Writes range's seam heights into positions; the changed vertex span, or
null when none moved.
================
*/
function stitch( positions: Float32Array, range: TerrainRange, seam: number ): [number, number] | null {
	const step = 1 << range.lod, seamVertices = range.seamVertices!;
	let first = Infinity, last = -1;
	for ( let v = 0; v < seamVertices.length; v += SEAM_WORDS ) {
		const i = seamVertices[v]!, sample = seamVertices[v + 1]!;
		const y = seamHeight( range.heights, sample % GRID_SIDE, Math.floor( sample / GRID_SIDE ), step, seam );
		if ( positions[i * POSITION_WORDS + 1] === Math.fround( y ) ) continue;
		positions[i * POSITION_WORDS + 1] = y;
		first = Math.min( first, i );
		last = i;
	}
	return last >= 0 ? [ first, last - first + 1 ] : null;
}

/*
================
createWorldTerrain
================
*/
export function createWorldTerrain( ports: TerrainPorts ) {
	const selections = ports.selections, layers = ports.layers;
	// The terrain choice stamp: a terrain group's frustum-culled choice keys
	// on its eye cell and on this stamp, remade when the envelope is (or
	// every view, with a water mirror).
	const envelope = createCullEnvelope();
	let stamp = 0, key = NO_KEY, planes: Float64Array | null = null, slack = 0;
	// Bumped when every choice must be made again (invalidate, rechoose).
	let epoch = 1;
	let frame: TerrainFrame | null = null;

	/*
	================
	lodRanges

	The cache's LOD band for the eye cell: kept, the previous cell's (a
	camera that steps back), or chosen again.
	================
	*/
	function lodRanges( group: WorldGroup, cache: GroupSelection ): TerrainRange[] {
		const f = frame!, lodKey = (f.fullDetail ? LOD_KEY_FULL : 0) | (f.levelOfDetail ? LOD_KEY_LEVELS : 0);
		const kept = cache.lodRanges && cache.lodCellX === f.eyeCellX && cache.lodCellZ === f.eyeCellZ &&
			cache.lodKey === lodKey;
		if ( kept ) return cache.lodRanges!;
		// Retain only two cell-dependent plans; geometry retirement owns both.
		const previous = cache.previousLodRanges;
		cache.previousLodRanges = cache.lodRanges ?
			{ cellX: cache.lodCellX!, cellZ: cache.lodCellZ!, lodKey: cache.lodKey!, ranges: cache.lodRanges } :
			undefined;
		const back = previous && previous.cellX === f.eyeCellX && previous.cellZ === f.eyeCellZ &&
			previous.lodKey === lodKey;
		cache.lodRanges = back ? previous.ranges : group.ranges!.filter( range => {
			const dx = range.cell[0] - f.eyeCellX, dz = range.cell[1] - f.eyeCellZ;
			return range.lod === lodAt( f, dx * dx + dz * dz );
		} );
		cache.lodCellX = f.eyeCellX;
		cache.lodCellZ = f.eyeCellZ;
		cache.lodKey = lodKey;
		return cache.lodRanges;
	}

	/*
	================
	rangeVisible
	================
	*/
	function rangeVisible( range: TerrainRange ): boolean {
		const c = range.center, mirror = frame!.reflectionFrustum;
		if ( visibleFrustumSphere( planes!, c[0], c[1], c[2], range.radius + slack ) ) return true;
		return !!mirror && visibleFrustumSphere( mirror, c[0], c[1], c[2], range.radius );
	}

	/*
	================
	frustumRanges

	The LOD band's ranges the frustum keeps, into the cache's scratch. The
	"full" detail's set is view-independent (every range at LOD 0), and a
	layer member's frustum pass is the GPU's.
	================
	*/
	function frustumRanges( cache: GroupSelection, band: TerrainRange[], layered: boolean ): readonly TerrainRange[] {
		if ( frame!.fullDetail || layered ) return band;
		const scratch = cache.scratch ?? (cache.scratch = []);
		let kept = 0;
		for ( const range of band ) if ( rangeVisible( range ) ) scratch[kept++] = range;
		scratch.length = kept;
		return scratch;
	}

	/*
	================
	sameRanges

	Whether the draw holds the same ranges in the same order as chosen.
	================
	*/
	function sameRanges( held: readonly TerrainRange[] | undefined, chosen: readonly TerrainRange[] ): boolean {
		if ( held === chosen ) return true;
		if ( !held || held.length !== chosen.length ) return false;
		for ( let i = 0; i < chosen.length; i++ ) if ( held[i] !== chosen[i] ) return false;
		return true;
	}

	/*
	================
	copyIndices

	The chosen ranges' indices into the cache (only when they changed);
	their count.
	================
	*/
	function copyIndices( group: WorldGroup, cache: GroupSelection, chosen: readonly TerrainRange[], dirty: boolean ) {
		let count = 0;
		for ( const range of chosen ) {
			const end = range.indexStart + range.indexCount;
			if ( dirty ) cache.indices.set( group.geometry.indices.subarray( range.indexStart, end ), count );
			count += range.indexCount;
		}
		return count;
	}

	/*
	================
	seamChanged

	Installed vertices and current-cell validation have different
	lifetimes. Hidden ranges keep their installed mask but must validate on
	re-entry. Records are bounded by admitted ranges and retire with their
	geometry. The range's new seam, or -1 when its stitching stands.
	================
	*/
	function seamChanged( cache: GroupSelection, range: TerrainRange ): number {
		const f = frame!, installed = cache.seams!.get( range.indexStart );
		if ( installed && (f.fullDetail || installed.cellX === f.eyeCellX && installed.cellZ === f.eyeCellZ) ) {
			return -1;
		}
		const seam = seamMask( f, range );
		if ( !installed ) {
			cache.seams!.set( range.indexStart, { mask: seam, cellX: f.eyeCellX, cellZ: f.eyeCellZ } );
			return seam;
		}
		installed.cellX = f.eyeCellX;
		installed.cellZ = f.eyeCellZ;
		if ( installed.mask === seam ) return -1;
		installed.mask = seam;
		return seam;
	}

	/*
	================
	stitchSeams

	Each chosen range's seams for the eye cell; the moved vertex spans.
	================
	*/
	function stitchSeams( group: WorldGroup, cache: GroupSelection, chosen: readonly TerrainRange[] ) {
		let spans: [number, number][] | null = null;
		for ( const range of chosen ) {
			const seam = seamChanged( cache, range );
			const span = seam < 0 ? null : stitch( group.geometry.positions, range, seam );
			if ( !span ) continue;
			(spans ??= []).push( span );
			if ( group.material.terrain ) ports.surfaces.changedPositions( range.cell[0], range.cell[1] );
		}
		return spans;
	}

	/*
	================
	install

	The new choice into the group's draw (or its layer) and the shadow
	surfaces. The filled scratch becomes the held set; the set it replaces
	becomes the next pass's scratch.
	================
	*/
	function install( group: WorldGroup, cache: GroupSelection, chosen: readonly TerrainRange[], count: number ) {
		const held = cache.chosen;
		if ( layers.member( group ) ) layers.select( group, chosen );
		else frame!.geometry.updateIndices( ports.draws.get( group )!, cache.indices.subarray( 0, count ) );
		if ( group.material.terrain ) ports.surfaces.replace( group, ports.orderOf( group ), held, chosen );
		if ( chosen === cache.scratch ) cache.scratch = held && held !== cache.lodRanges ? held as TerrainRange[] : [];
		cache.chosen = chosen;
	}

	/*
	================
	uploadPositions
	================
	*/
	function uploadPositions( group: WorldGroup, spans: [number, number][] ) {
		const positions = group.geometry.positions, geometry = frame!.geometry;
		if ( layers.member( group ) ) layers.updatePositions( geometry, group, positions, spans );
		else geometry.updatePositions( ports.draws.get( group )!, positions, undefined, undefined, spans );
	}

	/*
	================
	detail

	Brackets a terrain stage for the frame probe's sampled details.
	================
	*/
	function detail( name: string, begin: boolean ) {
		if ( !frame!.sampleDetails ) return;
		if ( begin ) frame!.probe?.detailBegin?.( name );
		else frame!.probe?.detailEnd?.( name );
	}

	/*
	================
	choose

	The group's ranges chosen again for the eye cell and view: indices,
	seams and uploads. The indices drawn.
	================
	*/
	function choose( group: WorldGroup, cache: GroupSelection, layered: boolean ): number {
		const f = frame!;
		detail( "terrain-candidates", true );
		const chosen = frustumRanges( cache, lodRanges( group, cache ), layered );
		cache.cellX = f.eyeCellX;
		cache.cellZ = f.eyeCellZ;
		cache.viewStamp = stamp;
		detail( "terrain-candidates", false );
		detail( "terrain-indices", true );
		const dirty = !sameRanges( cache.chosen, chosen );
		const count = copyIndices( group, cache, chosen, dirty );
		detail( "terrain-indices", false );
		detail( "terrain-seams", true );
		const spans = stitchSeams( group, cache, chosen );
		detail( "terrain-seams", false );
		cache.indexCount = count;
		detail( "terrain-index-upload", true );
		if ( dirty ) install( group, cache, chosen, count );
		detail( "terrain-index-upload", false );
		detail( "terrain-position-upload", true );
		if ( spans ) uploadPositions( group, spans );
		detail( "terrain-position-upload", false );
		return count;
	}

	return {
		stamp: () => stamp,
		/*
		================
		held

		Whether a walk row's terrain choice still holds for this frame's
		view: chosen at this view stamp, or a layer member's at this epoch.
		================
		*/
		held: ( view: number ): boolean => view === stamp || view === LAYERED_VIEW_BASE - epoch,
		/*
		================
		view

		The frame's terrain cull: with a mirror the exact view, chosen per
		view; otherwise the cull envelope, chosen again when it is remade.
		================
		*/
		view( frustum: Float64Array, mirror: boolean, viewChanged: boolean, camera: WorldCamera, aspect: number ) {
			if ( mirror ) {
				if ( viewChanged || key !== VIEW_KEY ) stamp++;
				key = VIEW_KEY;
				planes = frustum;
				slack = 0;
				return;
			}
			const next = envelope.envelope( camera, aspect );
			if ( next.stamp === key ) return;
			stamp++;
			key = next.stamp;
			planes = prepareViewFrustum( next.matrix );
			slack = next.slack;
		},
		/*
		================
		begin

		The walk's terrain inputs, read by select.
		================
		*/
		begin( value: TerrainFrame ) {
			frame = value;
		},
		/*
		================
		select

		The walked terrain group's indices this frame; its walk row records
		the cell and view stamp it chose for.
		================
		*/
		select( walk: WalkTable, walked: number, group: WorldGroup ): number {
			const f = frame!, cache = terrainSelection( selections, group ), layered = layers.member( group );
			const cellChanged = cache.cellX !== f.eyeCellX || cache.cellZ !== f.eyeCellZ ||
				!layered && cache.viewStamp !== stamp;
			// A layer member's choice outlives the view: the table's fast path
			// (held) takes it until the eye cell or the epoch moves.
			walk.terrainView[walked] = layered ? LAYERED_VIEW_BASE - epoch : stamp;
			if ( cache.chosen && !cellChanged ) return cache.indexCount ?? 0;
			const count = choose( group, cache, layered );
			walk.count[walked] = count;
			walk.cell[walked * 2] = f.eyeCellX;
			walk.cell[walked * 2 + 1] = f.eyeCellZ;
			return count;
		},
		/*
		================
		invalidate

		Every terrain choice is made again next frame.
		================
		*/
		invalidate() {
			envelope.invalidate();
			key = NO_KEY;
			epoch++;
		},
		/*
		================
		rechoose

		The detail inputs changed: every cell chooses again at once.
		================
		*/
		rechoose() {
			key = NO_KEY;
			epoch++;
		}
	};
}

export type WorldTerrain = ReturnType<typeof createWorldTerrain>;
