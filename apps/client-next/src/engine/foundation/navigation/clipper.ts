/*
===========================================================================

clipper.ts - the client's movement clipper over installed navmeshes

Owns the installed region grids and object placements, and clips every
predicted move the way the server's movement authority does, so a click
is walked where the server will accept it.

Two instances run: the simulation worker's movement owner (the authority
for the wire) and the main thread's navigation stream (the view the
render-thread mover steps against, GH #1439). Its state is a function of
its install sequence alone, so both are fed the same products in the
same order; a consumer checks the request id before trusting the view.

===========================================================================
*/
import { pickNavigationGround } from "@/engine/foundation/navigation/ground-pick";
import {
	navigationEvents,
	navigationEventStop,
	type NavigationEvent
} from "@/engine/foundation/navigation/navigation-events";
import {
	dungeonOwnerPath as walkDungeon,
	terrainOwnerPath as walkTerrain,
	type NavOwner
} from "@/engine/foundation/navigation/dungeon-ownership";
import { createNavigationIndex, type NavigationIndex } from "@/engine/foundation/navigation/spatial-index";
import {
	regionMoveAllowed,
	regionMoveDestination,
	regionMoveContinuation
} from "@/engine/foundation/navigation/region-move";
import { linkedEntry, linkPassages } from "@/engine/foundation/navigation/topology";
import { admitObjectProduct } from "./admission";
import { createOverBuried } from "./buried-object";
import { deckAt, deckLeft, deckWall, stepsBefore } from "./deck-wall";
import {
	leavesUnseen,
	navHeight,
	navLocal,
	navContactDetail,
	navObstacleContact
} from "@/engine/foundation/navigation/object-navigation";
import { ownedHeight, ownedPlacementStart } from "@/engine/foundation/navigation/owned-start";
import type { NavMesh, NavPlacement, NavigationProduct } from "@/engine/contracts/navigation";
import type { Pose } from "@/engine/contracts/gameplay";
import { base64Bytes } from "@/engine/foundation/assets/base64";
import { featuresAt } from "@/engine/foundation/world/plane";
import {
	coordinateFrame,
	REGION_SIZE,
	regionOffsetXZ,
	regionOriginXZ,
	regionRelativeXZ,
	sameCoordinateSpace,
	sectorX,
	sectorY
} from "@/engine/foundation/world/world-space";
// A leg that left a deck over its open edge and goes on from the ground.
const LEFT_DECK = 0x10;
// Published region navmesh, same z-major 96*96 tile/cell gate as the server's
// water_assets_schema.go. No fetch, mesh building or per-entity graph scan.
/*
================
terrainIntervals

The fractions of a chord its owner path leaves on terrain: [0, 1] minus the
object-owned spans.
================
*/
function terrainIntervals( spans: readonly { from: number; to: number; }[] ): [number, number][] {
	const out: [number, number][] = [];
	let at = 0;
	for ( const span of [ ...spans ].sort( ( a, b ) => a.from - b.from ) ) {
		if ( span.from > at ) out.push( [ at, span.from ] );
		at = Math.max( at, span.to );
	}
	if ( at < 1 ) out.push( [ at, 1 ] );
	return out;
}

/*
================
createNavigation
================
*/
export function createNavigation() {
	let revision = 0, index: NavigationIndex | undefined;
	const dungeonOwnerPath = (
		rows: readonly NavPlacement[],
		a: readonly number[],
		b: readonly number[],
		owner?: NavOwner
	) => walkDungeon( rows, a, b, owner, index );
	const terrainOwnerPath = (
		rows: readonly NavPlacement[],
		a: readonly number[],
		b: readonly number[],
		owner?: NavOwner,
		terrainY?: number,
		retainedTerrain?: boolean
	) => walkTerrain( rows, a, b, owner, index, terrainY, retainedTerrain );
	let objects: readonly NavPlacement[] = [], origin = 0, complete = false;
	let blockKey = "", blockValue: number | undefined;
	const floors = new Map<string, number | undefined>();
	const rooms = new Map<string, number | undefined>();
	const eventHandlers = new Map<string, Readonly<{ enter: number; exit: number; }>>();
	const regions = new Map<number, {
		blocked: Uint8Array;
		cells: DataView;
		count: number;
		objects: boolean;
		heights?: DataView;
		planeTypes?: Uint8Array;
		planeHeights?: DataView;
	}>();
	/*
	================
	bytes
	================
	*/
	function bytes( value: unknown, length: number ) {
		if ( typeof value !== "string" || value.length > length * 2 + 8 ) {
			throw new Error( "Invalid navigation column" );
		}
		const raw = base64Bytes( value );
		if ( raw.length !== length ) {
			throw new Error( "Navigation column length mismatch" );
		}
		return raw;
	}
	/*
	================
	cell
	================
	*/
	function cell( region: number, x: number, z: number ): "open" | "blocked" | "unknown" {
		if ( !featuresAt( region ).terrainGrid ) {
			return "unknown";
		}
		const dx = Math.floor( x / REGION_SIZE ),
			dz = Math.floor( z / REGION_SIZE ),
			rx = sectorX( region ) + dx,
			rz = sectorY( region ) + dz;
		if ( rx < 0 || rx > 255 || rz < 0 || rz > 127 ) {
			return "unknown";
		}
		const grid = regions.get( rx | (rz << 8) );
		if ( !grid || grid.objects && !complete ) {
			return "unknown";
		}
		const index = Math.floor( (z - dz * REGION_SIZE) / 20 ) * 96 + Math.floor( (x - dx * REGION_SIZE) / 20 );
		return grid.blocked[index] || grid.cells.getUint32( index * 4, true ) >= grid.count ? "blocked" : "open";
	}
	/*
	================
	surfaceHeight
	Height of the surface under pose: a preferred owner cell, else the terrain
	and (when initializing) the nearest object deck by |deltaY|.
	================
	*/
	function surfaceHeight(
		pose: Pose,
		preferred?: import("@/engine/foundation/navigation/dungeon-ownership").NavOwner,
		initialize = true
	): number | null {
		const { x, y, z } = pose,
			from = pose,
			features = featuresAt( pose.regionId ),
			onTerrainPlane = features.terrainGrid;
		if ( features.residentOnly && (!complete || origin !== pose.regionId) ) return null;
		const [ox, oz] = regionOffsetXZ( origin, pose.regionId );
		if ( preferred ) {
			const p = objects[preferred.placement];
			if ( p ) {
				const q = navLocal( p, x + ox, y, z + oz ), h = navHeight( p.mesh, q[0], q[2], q[1], preferred.cell );
				if ( h !== null ) return h + p.y;
			}
		}
		let h: number | null = null, delta = Infinity;
		if ( onTerrainPlane ) {
			const dx = Math.floor( x / REGION_SIZE ),
				dz = Math.floor( z / REGION_SIZE ),
				rx = sectorX( from.regionId ) + dx,
				rz = sectorY( from.regionId ) + dz;
			const grid = rx >= 0 && rx <= 255 && rz >= 0 && rz <= 127 ? regions.get( rx | (rz << 8) ) : undefined;
			if ( grid?.heights ) {
				const fx = (x - dx * REGION_SIZE) / 20,
					fz = (z - dz * REGION_SIZE) / 20,
					ix = Math.floor( fx ),
					iz = Math.floor( fz );
				if ( ix >= 0 && iz >= 0 && ix < 96 && iz < 96 ) {
					const read = ( dx: number, dz: number ) =>
						grid.heights!.getFloat32( ((iz + dz) * 97 + ix + dx) * 4, true );
					h = (read( 0, 0 ) * (1 - fx + ix) + read( 1, 0 ) * (fx - ix)) * (1 - fz + iz) +
						(read( 0, 1 ) * (1 - fx + ix) + read( 1, 1 ) * (fx - ix)) * (fz - iz); // Client 404EE9 / server 9A12B9: the solid NVM plane raises the ground.
					const block = Math.floor( iz / 16 ) * 6 + Math.floor( ix / 16 );
					if ( grid.planeTypes && grid.planeHeights && (grid.planeTypes[block]! & 2) ) {
						h = Math.max( h, grid.planeHeights.getFloat32( block * 4, true ) );
					}
					delta = Math.abs( h - y );
				}
			}
		}
		if ( initialize || !onTerrainPlane ) {
			const candidates = index ?
				index.placements( [ x + ox, y, z + oz ] ).map( i => objects[i]! ) :
				objects;
			for ( const p of candidates ) {
				const q = navLocal( p, x + ox, y, z + oz ), local = navHeight( p.mesh, q[0], q[2], q[1] );
				if ( local !== null && Math.abs( local + p.y - y ) < delta ) {
					h = local + p.y;
					delta = Math.abs( h - y );
				}
			}
		}
		return h;
	}
	const overBuried = createOverBuried( ( x, z ) =>
		surfaceHeight( { regionId: origin, x, y: 0, z, angle: 0 }, undefined, false )
	);
	// A NavOwner indexes the installed product, and each install clones its
	// placements, so the same placed object gets a new index/mesh identity when
	// the product re-centres on another region. The native cell pointer survives
	// region borders; carry the owner across installs by the placement's world
	// geometry instead of dropping it and re-guessing the surface from height.
	/*
	================
	worldX
	================
	*/
	function worldX( p: NavPlacement, o: number ) {
		return p.x + regionOriginXZ( o )[0];
	}
	/*
	================
	worldZ
	================
	*/
	function worldZ( p: NavPlacement, o: number ) {
		return p.z + regionOriginXZ( o )[1];
	}
	/*
	================
	sameMesh
	================
	*/
	function sameMesh( a: NavMesh, b: NavMesh ) {
		if ( a.passThrough !== b.passThrough ) return false;
		for (
			const key of [
				"vertices",
				"vertexDirections",
				"cells",
				"edges",
				"bounds",
				"cellWords",
				"cellEvents",
				"edgeEvents",
				"eventNames"
			] as const
		) {
			const x = a[key], y = b[key];
			if ( !x || !y ) {
				if ( x !== y ) return false;
				continue;
			}
			if ( x.length !== y.length ) return false;
			for ( let i = 0; i < x.length; i++ ) if ( x[i] !== y[i] ) return false;
		}
		return true;
	}
	return {
		/*
		================
		anchor
		================
		*/
		anchor( owner: NavOwner | undefined ) {
			const p = owner && objects[owner.placement];
			return owner && p ?
				{
					region: coordinateFrame( origin ),
					x: worldX( p, origin ),
					y: p.y,
					z: worldZ( p, origin ),
					yaw: p.yaw,
					mesh: p.mesh,
					cell: owner.cell
				} :
				undefined;
		},
		/*
		================
		relocate
		================
		*/
		relocate(
			anchor:
				| { region: number; x: number; y: number; z: number; yaw: number; mesh: NavMesh; cell: number; }
				| undefined
		): NavOwner | undefined {
			if ( !anchor || coordinateFrame( origin ) !== anchor.region ) return undefined;
			const same = ( a: number, b: number ) => Math.abs( a - b ) < 1e-3;
			// Array lengths alone do not identify a cell. A replacement mesh
			// may have the same counts but different geometry or topology.
			const matches = objects.flatMap( ( p, i ) =>
				same( worldX( p, origin ), anchor.x ) && same( worldZ( p, origin ), anchor.z ) &&
					same( p.y, anchor.y ) && Math.abs( p.yaw - anchor.yaw ) < 1e-6 && sameMesh( p.mesh, anchor.mesh ) ?
					[ i ] :
					[]
			);
			return matches.length !== 1 || anchor.cell < 0 || anchor.cell >= anchor.mesh.cells.length / 3 ?
				undefined :
				{ placement: matches[0]!, cell: anchor.cell };
		},
		/*
		================
		available

		Admission is a coverage question. A distant blocked goal does not
		prevent walking the clear approach to it.
		================
		*/
		available( pose: Pose ) {
			return featuresAt( pose.regionId ).residentOnly ?
				complete && origin === pose.regionId :
				cell( pose.regionId, pose.x, pose.z ) !== "unknown";
		},
		stats: () => index?.stats() ?? { queries: 0, visited: 0, candidates: 0, bytes: 0 },
		/*
		================
		pick
		================
		*/
		pick( query: import("@/engine/contracts/navigation").GroundPickQuery ) {
			return complete ? pickNavigationGround( objects, origin, query ) : null;
		},
		// 403E80 resolves height during terrain stepping; 403D20 arbitrates
		// the terrain/object layer. Never substitute a render-mesh intersection.
		/*
		================
		surface
		================
		*/
		surface(
			pose: Pose,
			reference = pose,
			owner?: import("@/engine/foundation/navigation/dungeon-ownership").NavOwner,
			cursor?: import("@/engine/contracts/navigation").SurfaceCursor
		): Pose {
			if ( cursor ) {
				const same = cursor.revision === revision, preferred = same ? cursor.owner : undefined;
				cursor.revision = revision;
				cursor.owner = undefined;
				if (
					complete &&
					sameCoordinateSpace( pose.regionId, origin ) &&
					sameCoordinateSpace( reference.regionId, origin )
				) {
					const point = ( p: Pose ) => {
						const [px, pz] = regionRelativeXZ( origin, p );
						return [ px, p.y, pz ];
					};
					const path = (featuresAt( pose.regionId ).terrainGrid ? terrainOwnerPath : dungeonOwnerPath)(
						objects,
						point( reference ),
						point( pose ),
						preferred
					);
					if ( path.stop === 1 && path.owner ) owner = cursor.owner = path.owner;
				}
			}
			// Only initialization uses 403D20's nearest-height arbitration.
			// Ordinary terrain stepping uses 403E80 until an outline admits an owner.
			const h = surfaceHeight( { ...pose, y: reference.y }, owner, !cursor );
			return h === null ? pose : { ...pose, y: h };
		},
		/*
		================
		block
		================
		*/
		block( pose: Pose | null, owner?: import("@/engine/foundation/navigation/dungeon-ownership").NavOwner ) {
			if ( !pose || !featuresAt( pose.regionId ).rooms || pose.regionId !== origin || !complete ) {
				return undefined;
			}
			if ( owner ) return objects[owner.placement]?.block;
			const key = [ origin, pose.x, pose.y, pose.z ].join( ":" );
			if ( key === blockKey ) return blockValue;
			blockKey = key;
			const point = [ pose.x, pose.y, pose.z ], resolved = dungeonOwnerPath( objects, point, point, owner ).owner;
			return blockValue = resolved ? objects[resolved.placement]?.block : undefined;
		},
		/*
		================
		floor
		================
		*/
		floor( pose: Pose | null, owner?: NavOwner ) {
			if ( !pose || !featuresAt( pose.regionId ).rooms || pose.regionId !== origin || !complete ) {
				return undefined;
			}
			const key = [ revision, pose.regionId, pose.x, pose.y, pose.z, owner?.placement, owner?.cell ].join( ":" );
			if ( floors.has( key ) ) return floors.get( key );
			const point = [ pose.x, pose.y, pose.z ],
				resolved = owner ?? dungeonOwnerPath( objects, point, point ).owner;
			const floor = resolved ? objects[resolved.placement]?.floor : undefined,
				value = floor === 0xffffffff ? undefined : floor;
			if ( floors.size >= 4096 ) floors.clear();
			floors.set( key, value );
			return value;
		},
		/*
		================
		room

		The DOF block's room index (CRTDunBlock_GetRoomIndex ACFB60,
		block field +0x12C), the index CObj_GetDungeonRoomName (865690)
		feeds the dungeon's room-name vector. 0xFFFFFFFF names no room.
		================
		*/
		room( pose: Pose | null, owner?: NavOwner ) {
			if ( !pose || !featuresAt( pose.regionId ).rooms || pose.regionId !== origin || !complete ) {
				return undefined;
			}
			const key = [ revision, pose.regionId, pose.x, pose.y, pose.z, owner?.placement, owner?.cell ].join( ":" );
			if ( rooms.has( key ) ) return rooms.get( key );
			const point = [ pose.x, pose.y, pose.z ],
				resolved = owner ?? dungeonOwnerPath( objects, point, point ).owner;
			const room = resolved ? objects[resolved.placement]?.room : undefined,
				value = room === 0xffffffff ? undefined : room;
			if ( rooms.size >= 4096 ) rooms.clear();
			rooms.set( key, value );
			return value;
		},
		/*
		================
		registerEvent

		Dormant natively, kept for surface parity (#1498): the v1.150
		client's region manager records event instances from "event"
		placements, but never installs the dispatch callback - the
		dispatcher (CRegionManagerBody_DispatchNavigationEvent) returns 0
		unconditionally because both of its gating globals are only ever
		written zero at init. So no event edge ever stops or rejects a
		walk in the original client, and nothing in the port registers a
		response either; the gameplay stops the game has arrive through
		the server's movement authority, not this registry. Registering a
		response here would make local prediction diverge from native.
		================
		*/
		registerEvent( name: string, response: Readonly<{ enter: number; exit: number; }> ) {
			if (
				!name || name.length > 65536 || !response ||
				![ response.enter, response.exit ].every( n => Number.isInteger( n ) && n >= 0 && n <= 0xffffffff )
			) throw new Error( "Invalid navigation event registration" );
			if ( !eventHandlers.has( name ) && eventHandlers.size >= 65536 ) {
				throw new Error( "Navigation event registration budget" );
			}
			eventHandlers.set( name, Object.freeze( { ...response } ) );
		},
		/*
		================
		unregisterEvent
		================
		*/
		unregisterEvent( name: string ) {
			eventHandlers.delete( name );
		},
		/*
		================
		install
		================
		*/
		install( regionId: number, value: unknown ) {
			floors.clear();
			rooms.clear();
			blockKey = "";
			blockValue = undefined;
			if (
				!value || typeof value !== "object" || !Number.isInteger( regionId ) || regionId <= 0 ||
				regionId > 65535
			) throw new Error( "Invalid navigation admission" );
			const product = value as NavigationProduct;
			let residencyBytes = 0;
			if ( product.complete === true ) residencyBytes = admitObjectProduct( product, regionId );
			if ( featuresAt( regionId ).residentOnly ) {
				if ( !product.complete ) throw new Error( "Dungeon coverage is missing" );
				// The product arrived by message, so it is already this worker's own copy,
				// and navigation never writes into it (the oracle runs it deep-frozen).
				const copy = product.objects, nextIndex = createNavigationIndex( copy );
				if ( residencyBytes + nextIndex.bytes > 64 * 1024 * 1024 ) throw Error( "Navigation residency budget" );
				index = nextIndex;
				revision++;
				regions.clear();
				objects = copy;
				origin = regionId;
				complete = true;
				return;
			}

			if ( !Number.isInteger( regionId ) || regionId <= 0 || !featuresAt( regionId ).terrainGrid ) {
				throw new Error( "Outdoor navigation region required" );
			}
			const b = value as {
				navmesh?: {
					regionSize?: number;
					tileSize?: number;
					tilesPerAxis?: number;
					regions?: {
						dx: number;
						dz: number;
						heightMap?: string;
						planeType?: string;
						planeHeight?: string;
						blockedTiles: string;
						tileCellIds: string;
						cells: {
							count: number;
						};
						objects?: unknown[];
					}[];
				};
			};
			const nav = b?.navmesh;
			if (
				!nav || nav.regionSize !== REGION_SIZE || nav.tileSize !== 20 || nav.tilesPerAxis !== 96 ||
				!Array.isArray( nav.regions ) || nav.regions.length > 9
			) {
				throw new Error( "Unsupported published navigation schema" );
			}
			const admitted = [];
			for ( const row of nav.regions ) {
				if (
					!Number.isInteger( row.dx ) || !Number.isInteger( row.dz ) || Math.abs( row.dx ) > 1 ||
					Math.abs( row.dz ) > 1 || !Number.isInteger( row.cells?.count ) || row.cells.count < 0 ||
					row.cells.count > 65536
				) {
					throw new Error( "Invalid navigation region" );
				}
				const blocked = bytes( row.blockedTiles, 9216 ), ids = bytes( row.tileCellIds, 36864 );
				const rx = sectorX( regionId ) + row.dx, rz = sectorY( regionId ) + row.dz;
				if ( rx < 0 || rx > 255 || rz < 0 || rz > 127 ) {
					throw new Error( "Invalid navigation sector" );
				}
				if ( (row.planeType === undefined) !== (row.planeHeight === undefined) ) {
					throw Error( "Incomplete navigation plane" );
				}
				const planeTypes = row.planeType === undefined ? undefined : bytes( row.planeType, 36 );
				const planeHeights = row.planeHeight === undefined ?
					undefined :
					new DataView( bytes( row.planeHeight, 36 * 4 ).buffer );
				if ( planeHeights ) {
					for ( let i = 0; i < 36; i++ ) {
						if ( !Number.isFinite( planeHeights.getFloat32( i * 4, true ) ) ) {
							throw Error( "Invalid navigation plane height" );
						}
					}
				}
				admitted.push( {
					id: rx | (rz << 8),
					grid: {
						blocked,
						planeTypes,
						planeHeights,
						cells: new DataView( ids.buffer ),
						count: row.cells.count,
						objects: !!row.objects?.length,
						heights: row.heightMap ? new DataView( bytes( row.heightMap, 97 * 97 * 4 ).buffer ) : undefined
					}
				} );
			}
			if ( new Set( admitted.map( row => row.id ) ).size !== admitted.length ) {
				throw new Error( "Duplicate navigation region" );
			}
			for ( const { grid } of admitted ) {
				if ( grid.heights ) {
					for ( let i = 0; i < 97 * 97; i++ ) {
						if ( !Number.isFinite( grid.heights.getFloat32( i * 4, true ) ) ) {
							throw new Error( "Invalid terrain height" );
						}
					}
				}
			}
			if ( regions.size + admitted.filter( row => !regions.has( row.id ) ).length > 64 ) {
				throw new Error( "Navigation residency limit exceeded" );
			}
			const copy = product.complete ? product.objects : [];
			const nextIndex = createNavigationIndex( copy );
			if ( residencyBytes + nextIndex.bytes > 64 * 1024 * 1024 ) throw Error( "Navigation residency budget" );
			index = nextIndex;
			revision++;
			regions.clear();
			objects = copy;
			origin = regionId;
			complete = product.complete === true;
			for ( const row of admitted ) {
				regions.set( row.id, row.grid );
			}
		},
		/*
		================
		clip
		Clips one predicted move against terrain and object meshes.
		================
		*/
		clip(
			from: Pose,
			to: Pose,
			output?: {
				sourceOwner?: import("@/engine/foundation/navigation/dungeon-ownership").NavOwner;
				// The mover stands on terrain it walked to (the server's
				// retained TerrainOwner), not at a fresh FindNavCell point:
				// a placed object's cell it already stands in seats it
				// (#3006). Only meaningful when sourceOwner is undefined.
				sourceTerrainRetained?: boolean;
				owners?: readonly import("@/engine/foundation/navigation/dungeon-ownership").NavOwnerSpan[];
				context?: number;
				events?: readonly NavigationEvent[];
				status?: number;
				owner?: { placement: number; cell: number; };
				slide: boolean;
				normal?: readonly number[];
				cell?: number;
				edge?: number;
			}
		): Pose | null {
			if ( output ) {
				output.owners = [];
				output.events = [];
				output.status = 0;
				output.owner = undefined;
				output.normal = undefined;
				output.cell = undefined;
				output.edge = undefined;
			}
			let status = 0, sourceOwner = output?.sourceOwner, firstLeg = true;
			let sourceTerrainRetained = output?.sourceTerrainRetained ?? false;
			let reachedOwner: NavOwner | undefined;
			const segment = ( from: Pose, to: Pose ): Pose | null => {
				status = 0;
				reachedOwner = undefined;
				if ( !sameCoordinateSpace( from.regionId, to.regionId ) ) return null;
				if ( featuresAt( from.regionId ).sectorFrames ) {
					const [tx, tz] = regionRelativeXZ( from.regionId, to );
					to = {
						...to,
						regionId: from.regionId,
						x: tx,
						z: tz
					};
				}
				/*
				================
				canonicalPose
				================
				*/
				function canonicalPose( p: Pose ): Pose | null {
					if ( !featuresAt( p.regionId ).sectorFrames ) return p;
					const dx = Math.floor( p.x / REGION_SIZE ),
						dz = Math.floor( p.z / REGION_SIZE ),
						rx = sectorX( p.regionId ) + dx,
						rz = sectorY( p.regionId ) + dz;
					if ( rx < 0 || rx > 255 || rz < 0 || rz > 127 ) return null;
					return { ...p, regionId: rx | (rz << 8), x: p.x - dx * REGION_SIZE, z: p.z - dz * REGION_SIZE };
				}
				const features = featuresAt( from.regionId ), onTerrainPlane = features.terrainGrid;
				if ( features.residentOnly && (!complete || origin !== from.regionId) ) return null;
				const [ox, oz] = regionOffsetXZ( origin, from.regionId );
				// An unretained start takes native FindNavCell's surface: the nearest by |deltaY|, terrain winning ties.
				if ( firstLeg && !sourceOwner && !sourceTerrainRetained ) {
					const point = [ from.x + ox, from.y, from.z + oz ],
						resident = dungeonOwnerPath( objects, point, point ).owner ?? undefined;
					const deckY = resident ? surfaceHeight( from, resident ) : null,
						terrainY = !onTerrainPlane ? null : surfaceHeight( from, undefined, false );
					sourceOwner = resident && deckY !== null && terrainY !== null &&
							Math.abs( terrainY - from.y ) <= Math.abs( deckY - from.y ) ?
						undefined :
						resident;
				}
				firstLeg = false;
				const retained = sourceOwner, placement = retained && objects[retained.placement];
				if ( retained && placement ) {
					const start = ownedPlacementStart( placement, retained.cell, [ from.x + ox, from.y, from.z + oz ] );
					from = { ...from, x: start[0]! - ox, z: start[2]! - oz };
				}
				if ( !onTerrainPlane && surfaceHeight( from ) === null ) return null;
				const deck = ( x: number, z: number, y: number ) => {
					const candidates = index ?
						index.placements( [ x + ox, y, z + oz ] ).map( i => objects[i]! ) :
						objects;
					return candidates.some( p => {
						const q = navLocal( p, x + ox, y, z + oz ), h = navHeight( p.mesh, q[0], q[2], q[1] );
						return h !== null && Math.abs( h - q[1] ) <= 2;
					} );
				};
				// Native 453fa0 delegates to the cell stepper before resolving the
				// endpoint. An outside destination can still produce a valid wall
				// contact. The chord coverage pass below rejects unlinked gaps.

				// Built once per leg: the per-object contact loop used to rebuild these
				// for every placed object, millions of arrays a minute in a town.
				const fromPoint = [ from.x + ox, from.y, from.z + oz ], toPoint = [ to.x + ox, to.y, to.z + oz ];
				const requestedSpan = Math.max( Math.abs( to.x - from.x ), Math.abs( to.z - from.z ), .01 );
				// FindNavCell's terrain-first tie applies only to a mover with no retained cell.
				const startTerrainY = onTerrainPlane && !sourceOwner && !sourceTerrainRetained ?
					surfaceHeight( from, undefined, false ) ?? undefined :
					undefined;
				const candidatePath = !onTerrainPlane ?
					dungeonOwnerPath(
						objects,
						fromPoint,
						toPoint,
						sourceOwner
					) :
					terrainOwnerPath(
						objects,
						fromPoint,
						toPoint,
						sourceOwner,
						startTerrainY,
						sourceTerrainRetained
					);
				const ownerPath = candidatePath.owner ? candidatePath : null;
				if (
					onTerrainPlane && cell( from.regionId, from.x, from.z ) !== "open" &&
					!ownerPath?.spans.some( span => span.from === 0 ) && !deck( from.x, from.z, from.y )
				) return null;
				if ( !onTerrainPlane && !ownerPath ) return null;
				const passages = linkPassages( objects, fromPoint, toPoint, !!ownerPath, index?.passageLinks );
				let transfer = onTerrainPlane && ownerPath ?
					linkedEntry( objects, fromPoint, toPoint, ownerPath.spans ) :
					null;
				let contact = Infinity, contactKey = Infinity, retainedFraction = 1;
				let response: ReturnType<typeof navContactDetail> = null;
				if ( (globalThis as any).NAVDBG ) console.log( "CLIPSTART", { from, to, owner: ownerPath?.spans } );
				// CRTNavMeshTerrain_Move (404510) hands every placed object on the terrain
				// part of the chord to CRTNavMeshObj_EnterFromOutside (428300): the first
				// outline crossing blocks when its edge is blocked, whichever side the
				// mover comes from. Owned spans follow their own mesh below.
				const left = deckLeft( ownerPath?.spans );
				// A walker that leaves an object goes on in a new leg, which
				// meets what lies behind it.
				const last = ownerPath?.spans.at( -1 );
				const legEnd = last && last.to < 1 && !leavesUnseen( objects[last.placement]!.mesh, last.cell ) ?
					last.to :
					Infinity;
				const terrainParts = !onTerrainPlane ? [] : terrainIntervals( ownerPath?.spans ?? [] );
				// Only visit placements overlapping this chord. The spatial index
				// returns authored order, including ties on a shared edge.
				const candidates = index?.placements( fromPoint, toPoint );
				for ( let i = 0; i < (candidates ?? objects).length; i++ ) {
					const p = objects[candidates ? candidates[i]! : i]!;
					const objectSpans = ownerPath?.spans.filter( span => objects[span.placement] === p );
					if ( terrainParts.length ) {
						const terrain = navContactDetail(
							p,
							fromPoint,
							toPoint,
							objects,
							passages,
							output?.slide === true,
							true,
							undefined,
							index,
							ownerPath?.spans,
							overBuried
						);
						// Visited while the walker stands on terrain; ordered by (visit, crossing).
						const visit = terrain &&
							(objectSpans?.length ? terrain.visit : Math.max( terrain.visit, left ));
						if (
							terrain && visit !== null && terrain.fraction <= legEnd + 1e-8 &&
							terrainParts.some( ( [lo, hi] ) => visit >= lo - 1e-8 && visit <= hi + 1e-8 ) &&
							// A nearer outline entry already took the walker onto another object.
							terrainParts.some( ( [lo, hi] ) =>
								terrain.fraction >= lo - 1e-8 && terrain.fraction <= hi + 1e-8
							) &&
							stepsBefore( { fraction: terrain.fraction, key: visit }, {
								fraction: contact,
								key: contactKey
							} )
						) {
							contact = terrain.fraction;
							contactKey = visit;
							response = terrain;
						}
					}
					// On the ground the pass above has asked for every object
					// the walker never stands on.
					const edge = onTerrainPlane && !objectSpans?.length ? null : navContactDetail(
						p,
						fromPoint,
						toPoint,
						objects,
						passages,
						output?.slide === true,
						onTerrainPlane,
						objectSpans,
						index
					);
					const owned = !ownerPath ||
						ownerPath.spans.some( span =>
							objects[span.placement] === p && edge && edge.fraction >= span.from - 1e-8 &&
							edge.fraction <= span.to + 1e-8
						);
					if (
						edge && owned &&
						stepsBefore( { fraction: edge.fraction, key: edge.fraction }, {
							fraction: contact,
							key: contactKey
						} )
					) {
						contact = edge.fraction;
						contactKey = edge.fraction;
						response = edge;
					}
					const obstacle = navObstacleContact( p, fromPoint, toPoint, objectSpans );
					if ( obstacle < contactKey ) {
						contact = obstacle;
						contactKey = obstacle;
						response = null;
					}
				}
				const wall = onTerrainPlane && ownerPath ?
					deckWall( {
						objects,
						from: fromPoint,
						to: toPoint,
						spans: ownerPath.spans,
						slide: output?.slide === true,
						index
					}, candidates ) :
					null;
				if ( wall && stepsBefore( wall, { fraction: contact, key: contactKey } ) ) {
					contact = wall.fraction;
					contactKey = wall.key;
					response = wall.response;
				}
				if ( (globalThis as any).NAVDBG ) console.log( "CONTACT", contact, JSON.stringify( response ) );
				if ( !onTerrainPlane && output?.context && ownerPath ) {
					const events = navigationEvents( objects, ownerPath.spans, output.context ).filter( e =>
						e.fraction <= contact + 1e-8
					);
					for ( let i = 0; i < events.length; i++ ) {
						const event = events[i]!, handler = eventHandlers.get( event.name );
						if ( !handler ) continue;
						const result = event.entering ? handler.enter : handler.exit;
						if ( !(result & 0x10000001) ) continue;
						output.events = events.slice( 0, i + 1 );
						status = result;
						if ( result & 0x10000000 ) return null;
						const stopped = navigationEventStop( objects, ownerPath.spans, event, [
							from.x,
							from.y,
							from.z
						], [ to.x, to.y, to.z ] );
						reachedOwner = stopped.owner;
						output.owner = stopped.owner;
						output.owners = event.edge === null && !event.entering ?
							ownerPath.spans.filter( s => s.from < event.fraction ).map( ( s, i, all ) =>
								i === all.length - 1 ? { ...s, to: 1 } : s
							) :
							dungeonOwnerPath( objects, [ from.x, from.y, from.z ], stopped.point, sourceOwner ).spans;
						return canonicalPose( {
							...to,
							x: stopped.point[0],
							y: stopped.point[1],
							z: stopped.point[2]
						} );
					}
				}
				if ( transfer && contact < transfer.fraction - 1e-9 ) transfer = null;
				if ( transfer ) {
					status = transfer.status;
					retainedFraction = contactKey = transfer.fraction;
					to = { ...to, x: transfer.point[0]! - ox, y: transfer.point[1]!, z: transfer.point[2]! - oz };
					reachedOwner = transfer.owner;
					if ( output ) {
						output.owner = transfer.owner;
						output.owners = ownerPath!.spans.filter( s => s.from < transfer!.fraction );
					}
				} else if ( response?.point ) {
					// Blocked ground under an open deck's edge: the walk ends at
					// the edge, on the deck (server exitTileBlocked).
					const atEdge = response.status === LEFT_DECK && onTerrainPlane &&
						cell( from.regionId, response.point[0] - ox, response.point[2] - oz ) === "blocked";
					status = atEdge ? 1 : response.status;
					if ( output && status === 1 ) {
						output.cell = response.cell;
						output.edge = response.edge;
						if ( output.slide ) output.normal = response.normal ?? undefined;
					}
					retainedFraction = contact;
					to = { ...to, x: response.point[0] - ox, y: response.point[1], z: response.point[2] - oz };
				} else if ( contact <= 1 ) {
					status |= 1;
					const t = Math.max(
						0,
						contact - .01 / Math.max( Math.abs( to.x - from.x ), Math.abs( to.z - from.z ), .01 )
					);
					retainedFraction = t;
					to = {
						...to,
						x: from.x + (to.x - from.x) * t,
						y: from.y + (to.y - from.y) * t,
						z: from.z + (to.z - from.z) * t
					};
				}
				if ( onTerrainPlane && !transfer ) {
					const resolved = ownerPath ?
						terrainOwnerPath(
							objects,
							[ from.x + ox, from.y, from.z + oz ],
							[ to.x + ox, to.y, to.z + oz ],
							sourceOwner
						) :
						null;
					// Stopped, the walker stands on what it walked on at the contact.
					const stopped = response !== null || contact <= 1;
					reachedOwner = status & LEFT_DECK ?
						undefined :
						stopped ?
						deckAt( ownerPath?.spans, retainedFraction ) :
						resolved?.stop === 1 ?
						resolved.owner ?? undefined :
						undefined;
					if ( output && resolved ) {
						output.owners = resolved.spans;
						output.owner = reachedOwner;
					}
					to = {
						...to,
						y: (reachedOwner && ownedHeight( objects[reachedOwner.placement]!, reachedOwner.cell, [
							to.x + ox,
							to.y,
							to.z + oz
						] )) ?? surfaceHeight( to, undefined, false ) ?? to.y
					};
				}
				if ( !onTerrainPlane ) {
					if ( ownerPath!.stop < retainedFraction ) {
						status |= 1;
						const fraction = Math.max( 0, ownerPath!.stop - .01 / requestedSpan );
						const ratio = fraction / Math.max( retainedFraction, 1e-12 );
						to = {
							...from,
							x: from.x + (to.x - from.x) * ratio,
							y: from.y + (to.y - from.y) * ratio,
							z: from.z + (to.z - from.z) * ratio
						};
					}
					const resolved = dungeonOwnerPath(
						objects,
						[ from.x, from.y, from.z ],
						[ to.x, to.y, to.z ],
						sourceOwner
					);
					reachedOwner = resolved.owner ?? undefined;
					if ( output ) {
						output.owners = resolved.spans;
						output.owner = reachedOwner;
						output.events = navigationEvents( objects, resolved.spans, output.context ?? 0 );
					}
					const endpoint = resolved.owner;
					if ( endpoint ) {
						const p = objects[endpoint.placement]!,
							q = navLocal( p, to.x, to.y, to.z ),
							h = navHeight( p.mesh, q[0], q[2], q[1], endpoint.cell );
						if ( h !== null ) to = { ...to, y: h + p.y };
					}
					return canonicalPose( to );
				}
				const dx = to.x - from.x, dz = to.z - from.z;
				let x = Math.floor( from.x / 20 ), z = Math.floor( from.z / 20 );
				const sx = Math.sign( dx ),
					sz = Math.sign( dz ),
					tx = dx ? 20 / Math.abs( dx ) : Infinity,
					tz = dz ? 20 / Math.abs( dz ) : Infinity;
				let mx = dx ? ((sx > 0 ? (x + 1) * 20 : x * 20) - from.x) / dx : Infinity,
					mz = dz ? ((sz > 0 ? (z + 1) * 20 : z * 20) - from.z) / dz : Infinity;
				for ( let n = 0; n < 256; n++ ) {
					const t = Math.min( mx, mz );
					if ( t > 1 ) {
						return canonicalPose( to );
					}
					const crossX = mx <= mz, crossZ = mz <= mx;
					// The authority's corner rule (server clipChord): at an exact corner it
					// probes the X-side cell and the diagonal, never the Z-side one, so a
					// diagonal squeeze between two blocked cells is still a wall.
					const a = crossX ? cell( from.regionId, (x + sx + .5) * 20, (z + .5) * 20 ) : "open";
					const b = crossZ && !crossX ? cell( from.regionId, (x + .5) * 20, (z + sz + .5) * 20 ) : "open";
					const c = crossX && crossZ ? cell( from.regionId, (x + sx + .5) * 20, (z + sz + .5) * 20 ) : "open";
					if ( a === "unknown" || b === "unknown" || c === "unknown" ) {
						return null;
					}
					// CRTNavMeshTerrain_Move (404510): a blocked tile is passable only on an
					// object the chord entered through its outline (an owned span). Height
					// proximity to a deck is not an entry rule.
					// Native order: an object visited at or before this crossing was
					// stepped first (its result stands), and an outline entry skips the
					// terrain between its visit and its crossing (428300).
					const original = t * retainedFraction;
					if (
						(a === "blocked" || b === "blocked" || c === "blocked") && !ownerPath?.spans.some( span =>
							original >= span.from - 1e-9 && original <= span.to + 1e-9
						) && !(ownerPath?.bridges ?? []).some( ( [lo, hi] ) =>
							original >= lo - 1e-9 && original <= hi + 1e-9
						) &&
						!(contactKey <= original)
					) {
						if ( (globalThis as any).NAVDBG ) {
							console.log( "TILEBLOCK", { t, x, z, sx, sz, a, b, c, fx: from.x, fz: from.z } );
						}
						status |= 1;
						const rest = Math.max( 0, t - .01 / Math.max( Math.abs( dx ), Math.abs( dz ) ) );
						const point = {
							...from,
							x: from.x + dx * rest,
							y: from.y + (to.y - from.y) * rest,
							z: from.z + dz * rest
						};
						// The endpoint changed at the terrain boundary. Its old
						// chord Y belongs to the rejected destination, not this
						// terrain stand (403E80). Publish matching height/owner.
						if ( output ) {
							output.owner = undefined;
							output.owners = ownerPath ?
								terrainOwnerPath( objects, [ from.x + ox, from.y, from.z + oz ], [
									point.x + ox,
									point.y,
									point.z + oz
								], sourceOwner ).spans :
								[];
						}
						return canonicalPose( { ...point, y: surfaceHeight( point, undefined, false ) ?? point.y } );
					}
					if ( crossX ) {
						x += sx;
						mx += tx;
					}
					if ( crossZ ) {
						z += sz;
						mz += tz;
					}
				}
				return null;
			};
			if ( from.regionId === to.regionId && from.x === to.x && from.y === to.y && from.z === to.z ) {
				if ( output ) output.owner = output.sourceOwner;
				return { ...from };
			}
			if ( !regionMoveAllowed( from, to ) ) {
				if ( output ) output.status = 0x10000000;
				return null;
			}
			let start = from;
			for ( let calls = 1; calls <= 6; calls++ ) {
				const target = regionMoveDestination( to, start.regionId ), point = segment( start, target );
				if ( output ) output.status = status;
				const decision = regionMoveContinuation(
					start,
					target,
					{ point, status: point ? status : 0x10000000 },
					calls
				);
				if ( decision === "stop" ) {
					return point;
				}
				if ( decision === "reject" ) {
					if ( output ) output.status = 0x10000000;
					return null;
				}
				// Continue from the reached cell, never the original source cell.
				sourceOwner = reachedOwner;
				// A leg that ends off an object stands on terrain it walked
				// to: retained for the next leg, as the server's walk keeps
				// its TerrainOwner across the seam.
				sourceTerrainRetained = !reachedOwner;
				start = point!;
			}
			if ( output ) output.status = 0x10000000;
			return null;
		},
		/*
		================
		clear
		================
		*/
		clear() {
			floors.clear();
			rooms.clear();
			index = undefined;
			revision++;
			blockKey = "";
			blockValue = undefined;
			eventHandlers.clear();
			regions.clear();
			objects = [];
			origin = 0;
			complete = false;
		}
	};
}

/*
================
NavigationView

The read side of a clipper: what a mover steps against. Install and clear
stay with the instance's owner.
================
*/
export type NavigationView = Pick<
	ReturnType<typeof createNavigation>,
	"available" | "block" | "clip" | "floor" | "pick" | "room" | "surface"
>;
