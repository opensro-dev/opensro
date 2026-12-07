/*
===========================================================================

world-picking.ts - rays against the drawn world: picks and occlusion

A pick may hit the walk's visible groups and the static groups inside the
last walked view (the GPU culls those, so the pick tests their spheres
itself). The mesh view, texture alpha and block table are per group, so
they are read once per group, not once per instance. Instanced groups test
only the placements inside the last walked view.

===========================================================================
*/
import type { Geometry } from "@/engine/contracts/geometry";
import type { WorldGroup } from "@/engine/contracts/scene";
import type { GeometryDraw } from "../internal/gpu-contract";
import { blendAdds } from "@/engine/foundation/rendering/blend-state";
import {
	createOcclusionMemo,
	createSkinnedPickVertices,
	geometryPickBounds,
	nearestOccluder,
	occludesGeometry,
	pickGeometry,
	rayIntersectsBounds,
	type PickAlpha,
	type PickBounds,
	type PickRay,
	type SkinnedPickVertices
} from "@/engine/foundation/rendering/picking";
import { visibleFrustumBox, visibleFrustumSphere } from "@/engine/foundation/rendering/world-math";
import { MATRIX_FLOATS, texturePaths, type WorldRenderModes } from "./world-groups";
import type { WorldImages } from "./world-images";
import type { WorldOrder } from "./world-order";
import type { WorldSelections } from "./world-selections";

// The interface models' ids (interface:<id>:...), the stage's two races.
const INTERFACE_IDS = [ 2, 3 ] as const;
// Animated texture frames a second, for the picked frame's alpha.
const TEXTURE_FRAMES_PER_SECOND = 10;
// The translation words of a placement matrix.
const TRANSLATION = 12;
// Position words per vertex.
const POSITION_WORDS = 3;
const AXES = 3;
// A matrix column's stride.
const COLUMN = 4;

/*
================
PickScan

Which groups one scan reads and what it answers: the nearest hit depth
before limit, or (occlusionOnly) whether anything occludes before limit.
skinned, present for one occlusion scope (occlusionScope), keeps each
skinned instance's posed vertices across the scope's queries.
================
*/
type PickScan = {
	readonly excludeWater: boolean;
	readonly terrainOnly: boolean;
	readonly occlusionOnly: boolean;
	readonly skinned?: Map<WorldGroup, SkinnedPickVertices[]>;
	// With occlusionOnly: the nearest occluder before the limit instead of the first.
	readonly nearestOccluder?: boolean;
};

/*
================
GroupScan

One group's scan state: its placements, bounds and lazily built mesh.
================
*/
type GroupScan = {
	group: WorldGroup;
	instances: Float32Array;
	bounds: PickBounds | undefined;
	mesh: Geometry | undefined;
	alpha: PickAlpha | undefined;
	indices: Uint32Array;
	opacity: Float32Array | undefined;
	blocks: Float64Array | undefined;
	ranges: readonly import("@/engine/contracts/scene").TerrainRange[] | undefined;
	skinned: SkinnedPickVertices[] | undefined;
};

/*
================
PickingPorts
================
*/
export type PickingPorts = {
	order: WorldOrder;
	modes: WorldRenderModes;
	images: WorldImages;
	draws: Map<WorldGroup, GeometryDraw>;
	selections: WorldSelections;
	pickBounds: WeakMap<Float32Array, PickBounds>;
	pickBlocks: WeakMap<WorldGroup, Float64Array>;
	pickGroups: () => readonly WorldGroup[];
};

/*
================
skipped

Groups a scan never reads.
================
*/
function skipped( group: WorldGroup, query: PickScan ): boolean {
	const material = group.material;
	if ( query.terrainOnly && !material.terrain && !material.water ) return true;
	if ( material.sky || material.lightmap || blendAdds( material ) ) return true;
	return query.excludeWater && !!material.water;
}

/*
================
interfaceGroup
================
*/
function interfaceGroup( group: WorldGroup, id: number ): boolean {
	return group.id.startsWith( "interface:" + id + ":" );
}

/*
================
growBounds

The group's world-space vertices into low and high.
================
*/
function growBounds( group: WorldGroup, low: number[], high: number[] ) {
	const g = group.geometry, m = g.instances!, p = g.positions;
	for ( let i = 0; i < p.length; i += POSITION_WORDS ) {
		for ( let axis = 0; axis < AXES; axis++ ) {
			const v = m[axis]! * p[i]! + m[axis + COLUMN]! * p[i + 1]! + m[axis + 2 * COLUMN]! * p[i + 2]! +
				m[axis + TRANSLATION]!;
			low[axis] = Math.min( low[axis]!, v );
			high[axis] = Math.max( high[axis]!, v );
		}
	}
}

/*
================
createWorldPicking
================
*/
export function createWorldPicking( ports: PickingPorts ) {
	const table = ports.order.table;
	let frustum: Float64Array | null = null, seconds = 0;
	let listed: WorldGroup[] | null = null, listedFrom: readonly WorldGroup[] | null = null, listedRevision = -1;

	/*
	================
	candidates

	Built at most once a walk, and only when picked.
	================
	*/
	function candidates(): readonly WorldGroup[] {
		const walked = ports.pickGroups();
		if ( !table.staticGroups.length || !ports.modes.mapObjects ) return walked;
		if ( listed && listedFrom === walked && listedRevision === table.staticRevision ) return listed;
		const groups = [ ...walked ];
		for ( const group of table.staticGroups ) if ( inView( group ) ) groups.push( group );
		listed = groups;
		listedFrom = walked;
		listedRevision = table.staticRevision;
		return groups;
	}

	/*
	================
	inView
	================
	*/
	function inView( group: WorldGroup ): boolean {
		const c = group.center;
		return !frustum || visibleFrustumSphere( frustum, c[0], c[1], c[2], group.radius );
	}

	/*
	================
	boundsOf

	A static mesh's pick bounds, made once.
	================
	*/
	function boundsOf( group: WorldGroup ): PickBounds | undefined {
		const source = group.geometry;
		let bounds = ports.pickBounds.get( source.positions );
		if ( bounds || source.bones ) return bounds;
		bounds = geometryPickBounds( source.positions );
		ports.pickBounds.set( source.positions, bounds );
		return bounds;
	}

	/*
	================
	beginGroup

	The group's scan state, or null when it shows nothing.
	================
	*/
	function beginGroup( group: WorldGroup, query: PickScan ): { scan: GroupScan; count: number; } | null {
		const cache = ports.selections.get( group ), source = group.geometry;
		if ( !ports.draws.get( group ) ) return null;
		const instances = cache?.instances ?? source.instances!;
		const count = cache?.instances ? cache.instanceCount ?? 0 : instances.length / MATRIX_FLOATS;
		if ( !count ) return null;
		const indices = cache && group.ranges ? cache.indices.subarray( 0, cache.indexCount ?? 0 ) : source.indices;
		const skinned = source.bones && query.skinned ?
			query.skinned.get( group ) ?? query.skinned.set( group, [] ).get( group )! :
			undefined;
		const scan: GroupScan = {
			group,
			instances,
			bounds: boundsOf( group ),
			mesh: undefined,
			alpha: undefined,
			indices,
			opacity: cache?.opacity,
			blocks: ports.pickBlocks.get( group ),
			ranges: group.ranges ? cache?.chosen : undefined,
			skinned
		};
		return { scan, count };
	}

	/*
	================
	placementInView

	An instanced group's placement inside the last walked view.
	================
	*/
	function placementInView( scan: GroupScan, i: number ): boolean {
		const radius = scan.group.instanceRadius;
		if ( radius === undefined || !frustum ) return true;
		const at = i * MATRIX_FLOATS, m = scan.instances;
		if ( scan.bounds ) return visibleFrustumBox( frustum, scan.bounds, m, at );
		return visibleFrustumSphere(
			frustum,
			m[at + TRANSLATION]!,
			m[at + TRANSLATION + 1]!,
			m[at + TRANSLATION + 2]!,
			radius
		);
	}

	/*
	================
	meshOf

	The group's mesh view and the alpha of its current texture frame.
	================
	*/
	function meshOf( scan: GroupScan ): Geometry {
		if ( scan.mesh ) return scan.mesh;
		const paths = texturePaths( scan.group );
		const path = paths.length ? paths[Math.floor( seconds * TEXTURE_FRAMES_PER_SECOND ) % paths.length] : undefined;
		const image = path ? ports.images.source( path ) : undefined;
		scan.alpha = image ? ports.images.pickMask( image ) : undefined;
		scan.mesh = { ...scan.group.geometry, indices: scan.indices, material: scan.group.material };
		return scan.mesh;
	}

	/*
	================
	occlusionAt

	Placement i's occlusion against nearest: the new nearest occluder
	depth, 0 when it occludes (first-hit), or nearest unchanged.
	================
	*/
	function occlusionAt( scan: GroupScan, i: number, ray: PickRay, nearest: number, query: PickScan ): number {
		const source = scan.group.geometry,
			matrix = scan.instances.subarray( i * MATRIX_FLOATS, (i + 1) * MATRIX_FLOATS );
		const mesh = meshOf( scan ), skinned = scan.skinned;
		const surface = {
			alpha: scan.alpha,
			opacity: scan.opacity?.[i] ?? 1,
			blocks: scan.blocks,
			ranges: scan.ranges
		};
		const posed = skinned ? skinned[i] ??= createSkinnedPickVertices( source ) : undefined;
		const occlusion = { palette: source.bones, surface, skinned: posed };
		if ( !query.nearestOccluder ) return occludesGeometry( ray, mesh, matrix, nearest, occlusion ) ? 0 : nearest;
		return nearestOccluder( ray, mesh, matrix, nearest, occlusion ) ?? nearest;
	}

	/*
	================
	hitAt

	Placement i's pick depth before nearest, or nearest.
	================
	*/
	function hitAt( scan: GroupScan, i: number, ray: PickRay, nearest: number ): number {
		const matrix = scan.instances.subarray( i * MATRIX_FLOATS, (i + 1) * MATRIX_FLOATS );
		const mesh = meshOf( scan );
		const surface = {
			alpha: scan.alpha,
			opacity: scan.opacity?.[i] ?? 1,
			blocks: scan.blocks,
			ranges: scan.ranges
		};
		const depth = pickGeometry( ray, mesh, matrix, scan.group.geometry.bones, surface );
		return depth !== null && depth < nearest ? depth : nearest;
	}

	/*
	================
	scanGroup

	The group's nearest depth before nearest; 0 ends an occlusion scan.
	================
	*/
	function scanGroup( group: WorldGroup, ray: PickRay, nearest: number, query: PickScan ): number {
		const begun = beginGroup( group, query );
		if ( !begun ) return nearest;
		const scan = begun.scan;
		for ( let i = 0; i < begun.count && nearest > 0; i++ ) {
			if ( !placementInView( scan, i ) ) continue;
			const matrix = scan.instances.subarray( i * MATRIX_FLOATS, (i + 1) * MATRIX_FLOATS );
			if ( scan.bounds && !rayIntersectsBounds( ray, scan.bounds, matrix, nearest ) ) continue;
			nearest = query.occlusionOnly ?
				occlusionAt( scan, i, ray, nearest, query ) :
				hitAt( scan, i, ray, nearest );
		}
		return nearest;
	}

	/*
	================
	scan
	================
	*/
	function scan( ray: PickRay, limit: number, query: PickScan ): number | null {
		let nearest = limit;
		for ( const group of candidates() ) {
			if ( skipped( group, query ) ) continue;
			nearest = scanGroup( group, ray, nearest, query );
			if ( nearest === 0 ) return 0;
		}
		return nearest < limit ? nearest : null;
	}

	/*
	================
	pick
	================
	*/
	function pick( ray: PickRay, limit: number, excludeWater = false, terrainOnly = false, occlusionOnly = false ) {
		return scan( ray, limit, { excludeWater, terrainOnly, occlusionOnly } );
	}

	return {
		pick,
		frustum: () => frustum,
		/*
		================
		view

		The last walked view and the frame's clock (the picked texture frame).
		================
		*/
		view( value: Float64Array | null, now: number ) {
			if ( value ) frustum = value;
			seconds = now;
		},
		seconds: () => seconds,
		/*
		================
		occludes
		================
		*/
		occludes: ( ray: PickRay, limit: number ) => pick( ray, limit, false, false, true ) !== null,
		/*
		================
		occlusionScope

		An occlusion test for the queries of one pick: the hover pick's nine
		rays against each candidate's hit depth. Water never occludes (the
		hover rule). A skinned prop is skinned at most once in the scope, not
		once per query; the scope must not outlive the frame's poses, so the
		caller drops it when its pick returns. Every candidate on a ray asks
		about the same ray, so the scope scans each ray once for its nearest
		occluder (createOcclusionMemo).
		================
		*/
		occlusionScope() {
			const skinned = new Map<WorldGroup, SkinnedPickVertices[]>();
			const query: PickScan = {
				excludeWater: true,
				terrainOnly: false,
				occlusionOnly: true,
				skinned,
				nearestOccluder: true
			};
			return createOcclusionMemo( ( ray, limit ) => scan( ray, limit, query ) );
		},
		/*
		================
		pickInterface

		Which race model the ray hits: 0 for the first, 1 for the second.
		================
		*/
		pickInterface( ray: PickRay ): 0 | 1 | null {
			for ( let race = 0; race < INTERFACE_IDS.length; race++ ) {
				const hit = candidates().some( group =>
					interfaceGroup( group, INTERFACE_IDS[race]! ) && !!group.geometry.instances &&
					pickGeometry( ray, group.geometry, group.geometry.instances ) !== null
				);
				if ( hit ) return race as 0 | 1;
			}
			return null;
		},
		/*
		================
		interfaceCenters

		Each race model's world-space bounds centre, or null when absent.
		================
		*/
		interfaceCenters() {
			return INTERFACE_IDS.map( id => {
				const groups = candidates().filter( group => interfaceGroup( group, id ) );
				if ( !groups.length ) return null;
				const low = [ Infinity, Infinity, Infinity ], high = [ -Infinity, -Infinity, -Infinity ];
				for ( const group of groups ) growBounds( group, low, high );
				return low.map( ( v, i ) => (v + high[i]!) / 2 ) as [number, number, number];
			} );
		},
		/*
		================
		reset
		================
		*/
		reset() {
			listed = null;
			listedFrom = null;
		}
	};
}

export type WorldPicking = ReturnType<typeof createWorldPicking>;
