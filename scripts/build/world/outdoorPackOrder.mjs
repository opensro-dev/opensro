/*
===========================================================================

outdoorPackOrder.mjs - the outdoor-world members laid out by where they are used

The client reads a large pack by block (1 MiB ranged reads of adjacent
members, client packs/blocks.ts) and an outdoor scene is a region and its
eight neighbours. Laid out by path, the content-hashed meshes a scene
places sit anywhere in the group: Jangan's 3x3 placed 293 meshes (1.2 MB)
from 57 blocks of six packs, so a cold entry downloaded, gunzipped and
checked about 50 MB, four blocks at a time.

Each region gets its sector's position on a Hilbert curve over the
256x256 sector grid, so regions near each other on the map get near
ranks. A region's own files (its bundle, its terrain lightmap) take its
rank; a mesh or object texture takes the smallest rank of the regions
that place it. Members sorted by rank then path put one scene's files
in a few adjacent blocks: Jangan 10 blocks, the median scene 6 instead
of 40 (simulated over the published index, 2026-12-05). Files no region
names (the shared catalogues) follow, in path order.

===========================================================================
*/
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { readFile } from "node:fs/promises";

// The order's name, written on the group's index row: a baseline laid out
// under another order is repacked once (assetPacks.mjs).
export const OUTDOOR_PACK_ORDER = "region-hilbert-1";
// The sector grid a region id addresses: x in the low byte, y in the high.
const SECTOR_GRID = 256;
const SECTOR_BITS = 8;
const SECTOR_MASK = 0xff;
const REGION_CATALOG = "/assets/world/world-region-catalog.json";
const OUTDOOR_AREA = "outdoor";
const GZIP_SUFFIX = ".gz";

/*
================
hilbertRank

The sector's distance along the Hilbert curve that fills the grid.
================
*/
export function hilbertRank( x, y ) {
	let rank = 0;
	for ( let span = SECTOR_GRID >> 1; span > 0; span >>= 1 ) {
		const rx = (x & span) > 0 ? 1 : 0, ry = (y & span) > 0 ? 1 : 0;
		rank += span * span * ((3 * rx) ^ ry);
		[x, y] = rotateQuadrant( x, y, rx, ry );
	}
	return rank;
}

/*
================
rotateQuadrant

The curve's turn into a lower-left or lower-right quadrant, reflected
across the whole grid.
================
*/
function rotateQuadrant( x, y, rx, ry ) {
	if ( ry !== 0 ) return [ x, y ];
	if ( rx === 1 ) return [ SECTOR_GRID - 1 - y, SECTOR_GRID - 1 - x ];
	return [ y, x ];
}

/*
================
readPublicJson

A published JSON document, raw or gzip-primary.
================
*/
async function readPublicJson( publicRoot, publicPath ) {
	const absolute = path.join( publicRoot, publicPath );
	const raw = await readFile( absolute ).catch( () => null );
	if ( raw ) return JSON.parse( raw.toString( "utf8" ) );
	return JSON.parse( gunzipSync( await readFile( absolute + GZIP_SUFFIX ) ).toString( "utf8" ) );
}

/*
================
regionBundles

Every outdoor region's published bundle with its curve rank.
================
*/
function regionBundles( catalog ) {
	const bundles = [];
	for ( const [id, rows] of Object.entries( catalog.regionsById ) ) {
		const bundlePath = rows.find( row => row.area === OUTDOOR_AREA )?.bundlePublicPath;
		const region = Number.parseInt( id, 16 );
		if ( bundlePath ) {
			bundles.push( { bundlePath, rank: hilbertRank( region & SECTOR_MASK, region >> SECTOR_BITS ) } );
		}
	}
	return bundles;
}

/*
================
resourceLookup

One resource index's rows, keyed the way a region's placements reach
them: objects to their resources, mesh and material sources to their
published files.
================
*/
function resourceLookup( index ) {
	const bsrByObject = new Map();
	for ( const row of index.bsr ) bsrByObject.set( row.objectId, [ ...(bsrByObject.get( row.objectId ) ?? []), row ] );
	const meshFiles = new Map( index.meshFiles.map( row => [ row.sourcePath.toLowerCase(), row.publicPath ] ) );
	const materialTextures = new Map( index.materialSets.map( set => [
		set.sourcePath.toLowerCase(),
		set.materials.map( material => material.texturePublicPath ).filter( Boolean )
	] ) );
	return { bsrByObject, meshFiles, materialTextures };
}

/*
================
placedFiles

The mesh and texture files a region's placements draw.
================
*/
function placedFiles( bundle, lookup ) {
	const files = new Set();
	const objects = new Set( bundle.objects.placements.map( placement => placement.objectId ) );
	for ( const objectId of objects ) {
		for ( const row of lookup.bsrByObject.get( objectId ) ?? [] ) addResourceFiles( row, lookup, files );
	}
	return files;
}

/*
================
addResourceFiles
================
*/
function addResourceFiles( row, lookup, files ) {
	for ( const mesh of row.renderMeshSection?.paths ?? row.meshPaths ) {
		const file = lookup.meshFiles.get( mesh.toLowerCase() );
		if ( file ) files.add( file );
	}
	for ( const material of row.materialPaths ?? [] ) {
		for ( const texture of lookup.materialTextures.get( material.toLowerCase() ) ?? [] ) files.add( texture );
	}
}

/*
================
outdoorMemberOrder

The outdoor group's member order: { name, rank( publicPath ) }, rank
undefined for a file no region names. Paths compare without case and by
their loose source (a derived .json.gz member ranks as its raw .json).
Null for a tree that publishes no region catalogue (a fixture): its
group keeps path order.
================
*/
export async function outdoorMemberOrder( publicRoot ) {
	const catalog = await readPublicJson( publicRoot, REGION_CATALOG ).catch( () => null );
	if ( !catalog ) return null;
	const ranks = new Map();
	const lookups = new Map();
	const keep = ( file, rank ) => {
		const key = file.toLowerCase();
		if ( !(ranks.get( key ) <= rank) ) ranks.set( key, rank );
	};
	for ( const { bundlePath, rank } of regionBundles( catalog ) ) {
		const bundle = await readPublicJson( publicRoot, bundlePath );
		const indexPath = bundle.objects?.resourceIndexPublicPath;
		if ( indexPath && !lookups.has( indexPath ) ) {
			lookups.set( indexPath, resourceLookup( await readPublicJson( publicRoot, indexPath ) ) );
		}
		keep( bundlePath, rank );
		if ( bundle.terrainTextures?.lightmapPublicPath ) keep( bundle.terrainTextures.lightmapPublicPath, rank );
		if ( !indexPath ) continue;
		for ( const file of placedFiles( bundle, lookups.get( indexPath ) ) ) keep( file, rank );
	}
	return {
		name: OUTDOOR_PACK_ORDER,
		rank: publicPath => ranks.get( publicPath.toLowerCase().replace( /\.json\.gz$/, ".json" ) )
	};
}
