/*
===========================================================================

navigation.ts - navigation asset worker decoder

Decodes published outdoor navigation bundles (including 3x3 neighborhood
coverage across city and field sectors) and dungeon navigation manifests
into admitted NavigationProduct instances.

===========================================================================
*/

import { createJsonDocuments } from "@/engine/foundation/assets/json-documents";
import { receivedJson } from "@/engine/foundation/assets/received-file";
import type {
	DungeonManifest,
	NavBsr,
	NavBundle,
	NavigationProduct,
	NavMesh,
	NavPlacement,
	NavResources,
	ObjectNavWire
} from "@/engine/contracts/navigation";
import { dungeonNavigation } from "@/engine/foundation/navigation/dungeon-navigation";
import { objectNavigation } from "@/engine/foundation/navigation/object-navigation";
import { terrainObjectCells } from "@/engine/foundation/navigation/terrain-object-cells";
import { objectLinks, validateLinks } from "@/engine/foundation/navigation/topology";
import { featuresAt } from "@/engine/foundation/world/plane";
import { REGION_SIZE, sectorX, sectorY } from "@/engine/foundation/world/world-space";

const CATALOG_PATH = "/assets/world/world-region-catalog.json";
// The last sector on each axis of the outdoor grid.
const SECTOR_X_MAX = 255;
const SECTOR_Z_MAX = 127;
// A region id holds its sector's x in the low byte and z in the high one,
// written in the catalogue as 0x plus four hex digits.
const SECTOR_Z_SHIFT = 8;
const REGION_ID_RADIX = 16;
const REGION_ID_DIGITS = 4;

/*
================
Catalog
================
*/
type Catalog = { regionsById: Record<string, { area: string; bundlePublicPath: string; }[]>; };

/*
================
Neighbour

A sector of the 3x3 neighbourhood the bundle does not cover, and the
outdoor bundle that does.
================
*/
interface Neighbour {
	readonly dx: number;
	readonly dz: number;
	readonly x: number;
	readonly z: number;
	readonly path: string;
}

/*
================
MeshClaim

The navigation meshes an index set provides: inline ones decoded at
once, published files to read, and every path already provided.
================
*/
interface MeshClaim {
	readonly meshes: Map<string, NavMesh[]>;
	readonly files: { key: string; path: string; }[];
	readonly claimed: Set<string>;
}

/*
================
parseJson

A file this decoder read or was given, freed once parsed.
================
*/
function parseJson<T>( bytes: Uint8Array ): T {
	return receivedJson( bytes ) as T;
}

/*
================
missingNeighbours

The neighbourhood's sectors the bundle's own rows leave uncovered and
that have an outdoor bundle, in row order (dz, then dx). Their reads
start together: one after another they were most of a city entry's
navigation wait.
================
*/
function missingNeighbours(
	sx: number,
	sz: number,
	covered: readonly { dx: number; dz: number; }[],
	catalog: Catalog
) {
	const list: Neighbour[] = [];
	for ( let dz = -1; dz <= 1; dz++ ) {
		for ( let dx = -1; dx <= 1; dx++ ) {
			const path = neighbourPath( sx + dx, sz + dz, catalog );
			if ( path && !covered.some( r => r.dx === dx && r.dz === dz ) ) {
				list.push( { dx, dz, x: sx + dx, z: sz + dz, path } );
			}
		}
	}
	return list;
}

/*
================
neighbourPath
================
*/
function neighbourPath( x: number, z: number, catalog: Catalog ) {
	if ( x < 0 || x > SECTOR_X_MAX || z < 0 || z > SECTOR_Z_MAX ) return undefined;
	const id = (x | (z << SECTOR_Z_SHIFT)).toString( REGION_ID_RADIX ).padStart( REGION_ID_DIGITS, "0" );
	return catalog.regionsById[`0x${id}`]?.find( r => r.area === "outdoor" )?.bundlePublicPath;
}

/*
================
indexSources

Each source's resource index once, in source order: inline, or the path
to read. A source with no index must place no objects.
================
*/
function indexSources( sources: readonly NavBundle[] ): (NavResources | string)[] {
	const loaded = new Set<string>(), list: (NavResources | string)[] = [];
	for ( const source of sources ) {
		const path = source.objects.resourceIndexPublicPath;
		if ( !source.objects.resources && !path ) {
			requireNoObjects( source );
			continue;
		}
		if ( !source.objects.resources && loaded.has( path ) ) continue;
		loaded.add( path );
		list.push( source.objects.resources ?? path );
	}
	return list;
}

/*
================
requireNoObjects
================
*/
function requireNoObjects( source: NavBundle ) {
	if ( source.navmesh.regions.some( r => r.objects?.length ) ) throw Error( "Missing navigation resource index" );
}

/*
================
addBsr

The index's BSR rows for the placed object ids.
================
*/
function addBsr( bsr: Map<number, NavBsr>, index: NavResources, ids: ReadonlySet<number> ) {
	for ( const row of index.bsr ) {
		if ( ids.has( row.objectId ) ) bsr.set( row.objectId, row );
	}
}

/*
================
claimIndexMeshes

The wanted meshes one index provides that no earlier index did: the
first provider of a path wins, as when they were read in turn.
================
*/
function claimIndexMeshes( index: NavResources, wanted: ReadonlySet<string>, claim: MeshClaim ) {
	for ( const mesh of index.meshes ?? [] ) {
		const key = mesh.sourcePath.toLowerCase();
		if ( !wanted.has( key ) || claim.claimed.has( key ) ) continue;
		claim.claimed.add( key );
		claim.meshes.set( key, objectNavigation( mesh, key ) );
	}
	if ( index.meshes ) return;
	for ( const file of index.meshFiles ?? [] ) {
		const key = file.sourcePath.toLowerCase();
		if ( !wanted.has( key ) || claim.claimed.has( key ) ) continue;
		claim.claimed.add( key );
		claim.files.push( { key, path: file.publicPath } );
	}
}

/*
================
navigationMeshes

The wanted navigation meshes, the published files read together.
================
*/
async function navigationMeshes(
	indices: readonly NavResources[],
	wanted: ReadonlySet<string>,
	read: ( path: string ) => Promise<Uint8Array>
) {
	const claim: MeshClaim = { meshes: new Map(), files: [], claimed: new Set() };
	for ( const index of indices ) claimIndexMeshes( index, wanted, claim );
	const files = await Promise.all( claim.files.map( file => read( file.path ) ) );
	for ( let i = 0; i < files.length; i++ ) {
		claim.meshes.set(
			claim.files[i]!.key,
			objectNavigation( parseJson<{ mesh: ObjectNavWire; }>( files[i]! ).mesh, claim.files[i]!.key )
		);
	}
	return claim.meshes;
}

/*
================
createNavigationResources

document answers the region catalogue and the object index.
================
*/
export function createNavigationResources( document = createJsonDocuments() ) {
	return {
		async resolve(
			bytes: Uint8Array,
			regionId: number,
			read: ( path: string ) => Promise<Uint8Array>
		): Promise<NavigationProduct> {
			if ( !featuresAt( regionId ).terrainGrid ) {
				return dungeonNavigation( parseJson<DungeonManifest>( bytes ), regionId );
			}
			const bundle = parseJson<NavBundle>( bytes );
			if ( !bundle.navmesh?.regions || !bundle.source ) {
				throw new Error( "Missing native navigation regions" );
			}
			// Published city bundles may span more than the resident 3x3 neighborhood.
			// Rebase to the requested sector before producing collision placements.
			const sources = [ bundle ];
			const seed = regionId,
				sx = sectorX( regionId ),
				sz = sectorY( regionId );
			const rows = bundle.navmesh.regions
				.map( r => ({
					...r,
					dx: r.dx + bundle.source.sectorX - sx,
					dz: r.dz + bundle.source.sectorY - sz
				}) )
				.filter( r => Math.abs( r.dx ) <= 1 && Math.abs( r.dz ) <= 1 );
			if ( !rows.some( r => r.dx === 0 && r.dz === 0 ) ) {
				throw Error( "Navigation bundle does not cover requested region " + regionId );
			}
			const catalog = await document<Catalog>( CATALOG_PATH, read );
			const neighbours = missingNeighbours( sx, sz, rows, catalog );
			const neighbourBytes = await Promise.all( neighbours.map( n => read( n.path ) ) );
			for ( let i = 0; i < neighbours.length; i++ ) {
				const n = neighbours[i]!, neighbour = parseJson<NavBundle>( neighbourBytes[i]! );
				const row = neighbour.navmesh.regions.find(
					r => neighbour.source.sectorX + r.dx === n.x && neighbour.source.sectorY + r.dz === n.z
				);
				if ( !row ) throw Error( "Neighbor navigation coverage missing" );
				rows.push( { ...row, dx: n.dx, dz: n.dz } );
				sources.push( neighbour );
			}
			// The requested sector stays first. Bordering sectors list the same
			// object, a walk keeps the first of two equal candidates, and only
			// the object's own sector holds its links: a neighbour's copy ahead
			// of it stopped every walk over the Fertile Temple's bridges.
			bundle.navmesh = { ...bundle.navmesh, regions: rows };
			const placements = bundle.navmesh.regions.flatMap( r => {
				const cells = terrainObjectCells( r );
				return (r.objects ?? []).map( ( p, ordinal ) => ({
					...p,
					terrainCells: cells?.[ordinal],
					ordinal,
					region: r.dx + "," + r.dz,
					x: p.x + r.dx * REGION_SIZE,
					z: p.z + r.dz * REGION_SIZE
				}) );
			} );
			// A city index is scoped to its bundle. Neighbor sectors own their resource
			// indices too; do not resolve their object IDs through the city-only index.
			const ids = new Set( placements.map( p => p.assetId ) ),
				bsr = new Map<number, NavBsr>();
			const indices = await Promise.all(
				indexSources( sources ).map( async item =>
					typeof item === "string" ? document<NavResources>( item, read ) : item
				)
			);
			for ( const index of indices ) addBsr( bsr, index, ids );
			// 441E40 loads an object's navigation from the one mesh its BSR header
			// names (offset slot 7, primaryMeshPath); its render meshes carry none.
			const navMeshPaths = ( r: NavBsr ) => r.primaryMeshPath ? [ r.primaryMeshPath ] : [];
			const wanted = new Set<string>(
				[ ...bsr.values() ].flatMap( r => navMeshPaths( r ).map( ( s: string ) => s.toLowerCase() ) )
			);
			const meshes = await navigationMeshes( indices, wanted, read );
			const objects: NavPlacement[] = [],
				sourcePlacements: number[][] = [];
			for ( const p of placements ) {
				sourcePlacements.push( [] );
				const r = bsr.get( p.assetId );
				if ( !r ) throw new Error( "Missing navigation BSR " + p.assetId );
				for ( const path of navMeshPaths( r ) ) {
					const rows = meshes.get( path.toLowerCase() );
					if ( !rows ) throw new Error( "Missing navigation mesh " + path );
					for ( const mesh of rows ) {
						sourcePlacements[sourcePlacements.length - 1]!.push( objects.length );
						objects.push( { x: p.x, y: p.y, z: p.z, yaw: p.yaw, mesh, terrainCells: p.terrainCells } );
					}
				}
			}
			const identity = new Map( placements.map( ( p, i ) => [ p.region + ":" + p.ordinal, i ] ) );
			for ( let i = 0; i < placements.length; i++ ) {
				const p = placements[i]!,
					links = objectLinks( p.linkEdgeCount, p.linkEdges );
				for ( const at of sourcePlacements[i]! ) {
					const linked = [];
					for ( const link of links ) {
						if ( link.target === 65535 ) continue;
						const target = identity.get( p.region + ":" + link.target );
						if ( target === undefined ) throw new Error( "Missing object link placement" );
						const targets = sourcePlacements[target]!;
						if ( targets.length !== 1 || sourcePlacements[i]!.length !== 1 ) {
							throw new Error( "Ambiguous object link mesh" );
						}
						linked.push( { ...link, target: targets[0]! } );
					}
					objects[at] = { ...objects[at]!, links: linked, linked: links.length > 0 };
				}
			}
			validateLinks( objects );
			return {
				regionId: seed,
				navmesh: {
					regionSize: REGION_SIZE,
					tileSize: 20,
					tilesPerAxis: 96,
					regions: bundle.navmesh.regions.map( r => ({
						dx: r.dx,
						dz: r.dz,
						blockedTiles: r.blockedTiles,
						tileCellIds: r.tileCellIds,
						heightMap: r.heightMap,
						planeType: r.planeType,
						planeHeight: r.planeHeight,
						cells: { count: r.cells.count },
						objects: []
					}) )
				},
				objects,
				complete: true
			};
		}
	};
}
