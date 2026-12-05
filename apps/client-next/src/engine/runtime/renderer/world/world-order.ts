/*
===========================================================================

world-order.ts - the drawn scene's draw order, its walk table and the
static GPU-culled block

These are derived from owned scene metadata. Only blended depth order is
camera-dependent; native material-set order remains fixed until
replacement. orderGroups compiles, once a scene:

- the draw order (compareGroups) and, by order index, each group's phase,
  its terrain layer or draw, and the frame scratch the walk and the
  submission share (OrderTable);
- the static object groups (staticObjectGroup), never walked: admission
  hands their draws to the GPU cull once and the frame submits them as one
  unchanging block, each run at its native place among the walked groups;
- the walk table of every other group (walk-table.ts).

===========================================================================
*/
import type { WorldGroup, WorldScene } from "@/engine/contracts/scene";
import type { GeometryCommands, GeometryDraw, WorldPersistent } from "../internal/gpu-contract";
import type { PickBounds } from "@/engine/foundation/rendering/picking";
import { compileWalkTable, setWalkLayers } from "./walk-table";
import type { createShadowSurfaces } from "./shadow-surfaces";
import type { createTerrainLayers, TerrainLayer } from "./terrain-layers";
import {
	drawPhase,
	gpuCulledGroup,
	PHASE_BLENDED,
	PHASE_OBJECTS,
	PHASE_SKY,
	PHASE_TERRAIN_BLENDED,
	staticObjectGroup,
	walkReason
} from "./world-groups";
import type { ShadowReceivers } from "./world-shadow-receivers";
import type { WorldSelections } from "./world-selections";

// A triangle's indices.
const TRIANGLE_INDICES = 3;
// The walk table's sphere words per group (centre xyz, radius, spread).
export const WALK_SPHERE_WORDS = 5;

/*
================
OrderTable

The order's arrays by order index (marks, phases, layers, draws) and the
frame scratch: the order indices the walk marked, in walk order, and the
visible order indices and transparent depths submission sorts. Static
runs: their draws, each run's first order index, the static groups.
================
*/
export type OrderTable = {
	groups: WorldGroup[];
	index: Map<WorldGroup, number>;
	marks: Uint8Array;
	phase: Int8Array;
	layers: (TerrainLayer | undefined)[];
	draws: (GeometryDraw | undefined)[];
	marked: Int32Array;
	markedCount: number;
	visible: Int32Array;
	depth: Float64Array;
	walk: ReturnType<typeof compileWalkTable>;
	// Port-only (#4692): by walk index, 1 when the GPU culls the group's draw.
	walkGpuCull: Uint8Array;
	staticGroups: WorldGroup[];
	staticDraws: GeometryDraw[];
	staticSegments: GeometryDraw[][];
	staticOrders: Int32Array;
	staticRevision: number;
	staticTriangles: number;
	// Whether the block is drawn (the map objects option), where the last
	// submission placed each run, and the block the frame records once per
	// revision (PersistentWorld).
	staticShown: boolean;
	staticAt: number[];
	staticBlock: WorldPersistent | undefined;
	walkReasons: Record<string, number>;
};

/*
================
OrderPorts
================
*/
export type OrderPorts = {
	draws: Map<WorldGroup, GeometryDraw>;
	selections: WorldSelections;
	layers: ReturnType<typeof createTerrainLayers>;
	pickBounds: WeakMap<Float32Array, PickBounds>;
	surfaces: ReturnType<typeof createShadowSurfaces>;
	receivers: ShadowReceivers;
};

/*
================
createWorldOrder
================
*/
export function createWorldOrder( ports: OrderPorts ) {
	const layers = ports.layers, draws = ports.draws;
	let objectOrder = new Map<string, number>(), eventLayers: ReadonlySet<number> = new Set();
	const objectCulled = new WeakSet<GeometryDraw>();
	let staticSet: ReadonlySet<WorldGroup> = new Set(), staticAdopted = false;
	const table: OrderTable = {
		groups: [],
		index: new Map(),
		marks: new Uint8Array( 0 ),
		phase: new Int8Array( 0 ),
		layers: [],
		draws: [],
		marked: new Int32Array( 0 ),
		markedCount: 0,
		visible: new Int32Array( 0 ),
		depth: new Float64Array( 0 ),
		walk: compileWalkTable( [], ports.pickBounds ),
		walkGpuCull: new Uint8Array( 0 ),
		staticGroups: [],
		staticDraws: [],
		staticSegments: [],
		staticOrders: new Int32Array( 0 ),
		staticRevision: 0,
		staticTriangles: 0,
		staticShown: false,
		staticAt: [],
		staticBlock: undefined,
		walkReasons: {}
	};

	/*
	================
	objectSetOrder

	Opaque objects keep their material set's scene order, then their index
	in it.
	================
	*/
	function objectSetOrder( a: WorldGroup, b: WorldGroup ): number {
		const set = objectOrder.get( a.materialOrder?.set ?? a.id )! - objectOrder.get( b.materialOrder?.set ?? b.id )!;
		if ( set ) return set;
		return (a.materialOrder?.index ?? 0) - (b.materialOrder?.index ?? 0);
	}

	/*
	================
	compareGroups
	================
	*/
	function compareGroups( a: WorldGroup, b: WorldGroup ): number {
		const phaseA = drawPhase( a ), phaseB = drawPhase( b );
		if ( phaseA !== phaseB ) return phaseA - phaseB;
		if ( phaseA === PHASE_SKY ) return a.material.sky! - b.material.sky!;
		if ( phaseA === PHASE_TERRAIN_BLENDED ) {
			return (a.material.order ?? 0) - (b.material.order ?? 0) || a.id.localeCompare( b.id );
		}
		const objects = phaseA === PHASE_OBJECTS ? objectSetOrder( a, b ) : 0;
		if ( objects ) return objects;
		return phaseA === PHASE_BLENDED ? 0 : a.id.localeCompare( b.id );
	}

	/*
	================
	isStatic

	A static group: never walked, and its draw is admitted and opaque.
	================
	*/
	function isStatic( group: WorldGroup ): boolean {
		const draw = draws.get( group );
		return staticObjectGroup( group, layers.member( group ) ) && !!draw && !draw.blended;
	}

	/*
	================
	countReasons

	The census: the order's groups by walkReason.
	================
	*/
	function countReasons( groups: readonly WorldGroup[] ) {
		table.walkReasons = {};
		for ( const group of groups ) {
			const reason = walkReason( group, layers.member( group ), staticSet.has( group ) );
			table.walkReasons[reason] = (table.walkReasons[reason] ?? 0) + 1;
		}
	}

	/*
	================
	staticRuns

	The static groups' runs in draw order: each run keeps its native place
	among the walked groups (submission inserts it before the first visible
	walked group ordered after it), so the submitted order is the native
	QueueObject order, ties and all.
	================
	*/
	function staticRuns( groups: readonly WorldGroup[] ) {
		const segments: GeometryDraw[][] = [], orders: number[] = [];
		for ( let index = 0; index < groups.length; index++ ) {
			if ( !staticSet.has( groups[index]! ) ) continue;
			if ( !orders.length || !staticSet.has( groups[index - 1]! ) ) {
				segments.push( [] );
				orders.push( index );
			}
			segments.at( -1 )!.push( draws.get( groups[index]! )! );
		}
		table.staticSegments = segments;
		table.staticOrders = Int32Array.from( orders );
		table.staticRevision++;
		table.staticAt = [];
		table.staticBlock = undefined;
	}

	/*
	================
	orderStatic
	================
	*/
	function orderStatic( groups: readonly WorldGroup[] ) {
		table.staticGroups = groups.filter( isStatic );
		staticSet = new Set( table.staticGroups );
		table.staticDraws = table.staticGroups.map( group => draws.get( group )! );
		table.staticTriangles = table.staticGroups.reduce(
			( sum, group ) => sum + group.geometry.indices.length / TRIANGLE_INDICES,
			0
		);
		staticAdopted = false;
	}

	/*
	================
	compileWalk

	The walk table of every group the GPU does not decide alone.
	================
	*/
	function compileWalk( sceneGroups: readonly WorldGroup[], pickBounds: WeakMap<Float32Array, PickBounds> ) {
		const walked = sceneGroups.filter( group => !staticSet.has( group ) );
		table.walk = compileWalkTable( walked, pickBounds, eventLayers );
		table.walkGpuCull = Uint8Array.from( walked, group => gpuCulledGroup( group, layers.member( group ) ) ? 1 : 0 );
		for ( let i = 0; i < walked.length; i++ ) table.walk.order[i] = table.index.get( walked[i]! )!;
		return walked.length;
	}

	/*
	================
	rebuildSurfaces

	Shadow surfaces follow the draw order, so they are rebuilt from the
	retained selections.
	================
	*/
	function rebuildSurfaces( groups: readonly WorldGroup[] ) {
		ports.surfaces.reset();
		ports.receivers.clear();
		for ( let index = 0; index < groups.length; index++ ) {
			const group = groups[index]!, chosen = ports.selections.get( group )?.chosen;
			if ( group.material.terrain && chosen ) ports.surfaces.replace( group, index, undefined, chosen );
		}
		ports.surfaces.commit();
	}

	/*
	================
	orderGroups

	Sets the draw order of the current scene and compiles its walk table;
	returns the walked groups' count (their selection caches).
	================
	*/
	function orderGroups( sceneGroups: readonly WorldGroup[] ): number {
		const groups = [ ...sceneGroups ].sort( compareGroups );
		table.groups = groups;
		table.index = new Map( groups.map( ( group, index ) => [ group, index ] ) );
		table.marks = new Uint8Array( groups.length );
		table.marked = new Int32Array( groups.length );
		table.phase = Int8Array.from( groups, drawPhase );
		table.layers = groups.map( group => layers.layerOf( group ) );
		table.draws = groups.map( group => draws.get( group ) );
		table.visible = new Int32Array( groups.length );
		table.depth = new Float64Array( groups.length );
		orderStatic( groups );
		countReasons( groups );
		staticRuns( groups );
		const walked = compileWalk( sceneGroups, ports.pickBounds );
		rebuildSurfaces( groups );
		return walked;
	}

	/*
	================
	adoptObjectCull

	A GPU-culled group stays in the frame's list while resident: its draw is
	handed to the GPU cull once (object-cull.ts tests the same sphere
	against the same planes each view), and the walk counts it visible.
	================
	*/
	function adoptObjectCull( geometry: GeometryCommands, draw: GeometryDraw | undefined, group: WorldGroup ) {
		if ( !draw ) return false;
		if ( objectCulled.has( draw ) ) return true;
		geometry.cullObject( draw, [ group.center[0], group.center[1], group.center[2], group.radius ] );
		objectCulled.add( draw );
		return true;
	}

	/*
	================
	adoptInstancedCull

	adoptObjectCull for an instanced group: its sphere is the walk table's
	(every placement's bound), at walk index walked.
	================
	*/
	function adoptInstancedCull( geometry: GeometryCommands, draw: GeometryDraw | undefined, walked: number ) {
		if ( !draw ) return false;
		if ( objectCulled.has( draw ) ) return true;
		const sphere = table.walk.sphere, at = walked * WALK_SPHERE_WORDS;
		geometry.cullObject( draw, [ sphere[at]!, sphere[at + 1]!, sphere[at + 2]!, sphere[at + 3]! ] );
		objectCulled.add( draw );
		return true;
	}

	return {
		table,
		orderGroups,
		adoptObjectCull,
		adoptInstancedCull,
		/*
		================
		setObjectOrder

		Each material set's first appearance in the scene's group list.
		================
		*/
		setObjectOrder( scene: WorldScene | null ) {
			objectOrder = new Map();
			for ( const group of scene?.groups ?? [] ) {
				const key = group.materialOrder?.set ?? group.id;
				if ( !objectOrder.has( key ) ) objectOrder.set( key, objectOrder.size );
			}
		},
		/*
		================
		adoptStatic

		The static groups' draws, handed to the GPU cull on the first walk.
		================
		*/
		adoptStatic( geometry: GeometryCommands ) {
			if ( staticAdopted ) return;
			for ( let i = 0; i < table.staticGroups.length; i++ ) {
				adoptObjectCull( geometry, table.staticDraws[i], table.staticGroups[i]! );
			}
			staticAdopted = true;
		},
		/*
		================
		markVisible

		The walked group at walk index walked is visible this frame.
		================
		*/
		markVisible( walked: number ) {
			const index = table.walk.order[walked]!;
			table.marked[table.markedCount++] = index;
			table.marks[index] = 1;
		},
		/*
		================
		visible

		Whether the last walk marked group (before submission clears marks).
		================
		*/
		visible: ( group: WorldGroup ) => table.marks[table.index.get( group ) ?? -1] === 1,
		/*
		================
		worldLayers

		The seasonal layers to draw (world-layers.ts), kept across scenes.
		================
		*/
		worldLayers( value: ReadonlySet<number> ) {
			eventLayers = value;
			setWalkLayers( table.walk, value );
		},
		eventLayers: () => eventLayers,
		/*
		================
		clearObjectOrder
		================
		*/
		clearObjectOrder() {
			objectOrder.clear();
		}
	};
}

export type WorldOrder = ReturnType<typeof createWorldOrder>;
