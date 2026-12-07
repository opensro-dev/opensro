/*
===========================================================================

terrain-sounds.ts - footstep surface types from the terrain tile textures

Decodes each region's tile texture ids and maps them to the native
footstep surface table, so a mover's pose selects its step sound. A
region row is one tile frame: outdoors the sector's 96x96 grid over
its local coordinates; a dungeon region carries its own frame over
the region's coordinates (dungeonSoundTiles in the build), because a
cave pose is region-frame, not sector-local.

===========================================================================
*/

import type { Pose } from "@/engine/contracts/gameplay";
import { base64Bytes } from "@/engine/foundation/assets/base64";
import { planeKindOf } from "@/engine/foundation/world/plane";

export interface SoundTerrain {
	readonly regionId: number;
	readonly types: Uint8Array;
	// The frame the types grid covers: origin of tile (0, 0) and the
	// grid's extent in tiles, on each axis.
	readonly originX: number;
	readonly originZ: number;
	readonly tilesX: number;
	readonly tilesZ: number;
	// Stacked floor layers (dungeon rows, #5822): per tile a run of
	// layers ascending by height, tile i's run starting at
	// layerOffsets[i]. Present only on rows the build stamped with
	// layers; types then holds the lowest layer's surface, the answer
	// a pose without a height still gets.
	readonly layerOffsets?: Uint32Array;
	readonly layerHeights?: Float32Array;
	readonly layerTypes?: Uint8Array;
}
interface TerrainSoundBundle {
	source: { sectorX: number; sectorY: number; };
	navmesh?: {
		regions: {
			dx: number;
			dz: number;
			tileTextureIds?: string;
			tileLayerOffsets?: string;
			tileLayerHeights?: string;
			tileLayerTextureIds?: string;
			tileOriginX?: number;
			tileOriginZ?: number;
			tilesX?: number;
			tilesZ?: number;
		}[];
	};
	terrainTextures: { tileCatalog: { referencedTiles: { textureId: number; flags?: number; }[]; }; };
}
// A sector's tile grid edge and tile size: 96 tiles of 20 world units.
const TILES_PER_AXIS = 96;
const TILE_SIZE = 20;
// The native ground query answers every tile with its texture's surface
// classification; a texture with no classification is surface 0 (DIRT),
// the default decodeSoundTerrain already applies per tile. Ground the
// loaded bundle does not classify at all (a dungeon floor no nav cell
// covers) takes the same answer, so a footstep cue always has a
// surface to key on.
const UNCLASSIFIED_SOUND_SURFACE = "DIRT";

/*
================
terrainSoundName
================
*/
// 8F99A0 indexes this table with the terrain query's high word.
export function terrainSoundName( index: number ): string | undefined {
	return [
		"DIRT",
		"SAND",
		"ASHFIELD",
		"STONE",
		"METAL",
		"WOOD",
		"MUD",
		"WATER",
		"DEEPWATER",
		"SNOW",
		"GRASS",
		"LONGGRASS",
		"FOREST",
		"CLOUD"
	][index];
}
/*
================
decodeSoundTerrain
================
*/
export function decodeSoundTerrain( bundle: TerrainSoundBundle ): readonly SoundTerrain[] {
	const flags = new Map<number, number>();
	for ( const tile of bundle.terrainTextures.tileCatalog.referencedTiles ) {
		if ( tile.flags === undefined ) continue;
		if ( !Number.isInteger( tile.flags ) || !terrainSoundName( tile.flags ) ) {
			throw Error( "Invalid terrain sound type" );
		}
		flags.set( tile.textureId, tile.flags );
	}
	const seen = new Set<number>();
	return (bundle.navmesh?.regions ?? []).filter( row => row.tileTextureIds !== undefined ).map( row => {
		const x = bundle.source.sectorX + row.dx, z = bundle.source.sectorY + row.dz;
		if ( ![ x, z ].every( n => Number.isInteger( n ) && n >= 0 && n <= 255 ) ) {
			throw Error( "Invalid sound terrain region" );
		}
		const regionId = z * 256 + x;
		if ( seen.has( regionId ) ) throw Error( "Duplicate sound terrain region" );
		seen.add( regionId );
		// A row without an authored frame is the outdoor sector grid;
		// a dungeon row carries its region frame (origin may be
		// negative, the extent is the floor's own, not 96x96).
		const originX = row.tileOriginX ?? 0, originZ = row.tileOriginZ ?? 0;
		const tilesX = row.tilesX ?? TILES_PER_AXIS, tilesZ = row.tilesZ ?? TILES_PER_AXIS;
		const framed = [ originX, originZ ].every( Number.isFinite ) &&
			[ tilesX, tilesZ ].every( n => Number.isInteger( n ) && n >= 1 );
		if ( !framed ) throw Error( "Invalid sound terrain frame" );
		const tileCount = tilesX * tilesZ;
		const bytes = base64Bytes( row.tileTextureIds! );
		if ( bytes.length !== tileCount * 2 ) throw Error( "Invalid terrain sound tiles" );
		const view = new DataView( bytes.buffer ), types = new Uint8Array( tileCount );
		for ( let i = 0; i < types.length; i++ ) types[i] = flags.get( view.getUint16( i * 2, true ) ) ?? 0;
		const layers = decodeSoundLayers( row, tileCount, flags );
		return { regionId, types, originX, originZ, tilesX, tilesZ, ...(layers ?? {}) };
	} );
}
/*
================
decodeSoundLayers

The stacked floor layers of one region row (#5822): three parallel
base64 arrays - per-tile run offsets into the layer runs, the layer
heights (ascending inside each tile), and the layer texture ids read
through the same classification as the tile grid. All three ride
together or none do; a row that lies about their shapes is refused
like a lying tile grid. A row the build stamped without layers
decodes to undefined, and its tiles answer with the lowest layer.
================
*/
function decodeSoundLayers(
	row: { tileLayerOffsets?: string; tileLayerHeights?: string; tileLayerTextureIds?: string; },
	tileCount: number,
	flags: ReadonlyMap<number, number>
): { layerOffsets: Uint32Array; layerHeights: Float32Array; layerTypes: Uint8Array; } | undefined {
	if (
		row.tileLayerOffsets === undefined && row.tileLayerHeights === undefined &&
		row.tileLayerTextureIds === undefined
	) return undefined;
	if (
		row.tileLayerOffsets === undefined || row.tileLayerHeights === undefined ||
		row.tileLayerTextureIds === undefined
	) throw Error( "Invalid terrain sound layers" );
	const offsetBytes = base64Bytes( row.tileLayerOffsets );
	if ( offsetBytes.length !== (tileCount + 1) * 4 ) throw Error( "Invalid terrain sound layers" );
	const offsetView = new DataView( offsetBytes.buffer ), layerOffsets = new Uint32Array( tileCount + 1 );
	for ( let i = 0; i <= tileCount; i++ ) layerOffsets[i] = offsetView.getUint32( i * 4, true );
	if ( layerOffsets[0] !== 0 ) throw Error( "Invalid terrain sound layers" );
	for ( let i = 1; i <= tileCount; i++ ) {
		if ( layerOffsets[i]! < layerOffsets[i - 1]! ) throw Error( "Invalid terrain sound layers" );
	}
	const layerCount = layerOffsets[tileCount]!;
	const heightBytes = base64Bytes( row.tileLayerHeights ), textureBytes = base64Bytes( row.tileLayerTextureIds );
	if ( heightBytes.length !== layerCount * 4 || textureBytes.length !== layerCount * 2 ) {
		throw Error( "Invalid terrain sound layers" );
	}
	const heightView = new DataView( heightBytes.buffer ), textureView = new DataView( textureBytes.buffer );
	const layerHeights = new Float32Array( layerCount ), layerTypes = new Uint8Array( layerCount );
	// Layer heights ascend inside a tile; a tile's run starts exactly
	// at one of the offsets, which is how the flat pass knows a new
	// tile's first layer may stand below the previous tile's last.
	const starts = new Set( layerOffsets );
	for ( let i = 0; i < layerCount; i++ ) {
		const height = heightView.getFloat32( i * 4, true );
		if ( !Number.isFinite( height ) || (i > 0 && !starts.has( i ) && height <= layerHeights[i - 1]!) ) {
			throw Error( "Invalid terrain sound layers" );
		}
		layerHeights[i] = height;
		layerTypes[i] = flags.get( textureView.getUint16( i * 2, true ) ) ?? 0;
	}
	return { layerOffsets, layerHeights, layerTypes };
}
/*
================
sampleSoundTerrain

The surface under a pose, read on the row's own tile frame: outdoor
poses are sector-local, dungeon poses are region-frame, and each
row's origin/extent says which ground its grid covers. A tile the
build stamped with stacked floor layers answers the layer nearest
the pose's height (#5822); every other tile answers its one
surface. A pose the loaded world does not classify (no row for its
region, or off the row's grid) is unclassified ground, not silence:
the footstep selector keys on the surface, and an empty answer
would mute every step there (#5538).
================
*/
export function sampleSoundTerrain( rows: readonly SoundTerrain[], pose: Pose ): string {
	const row = rows.find( row => row.regionId === pose.regionId );
	if ( !row ) return UNCLASSIFIED_SOUND_SURFACE;
	const x = Math.floor( (pose.x - row.originX) / TILE_SIZE );
	const z = Math.floor( (pose.z - row.originZ) / TILE_SIZE );
	if ( x < 0 || x >= row.tilesX || z < 0 || z >= row.tilesZ ) return UNCLASSIFIED_SOUND_SURFACE;
	const index = z * row.tilesX + x;
	if ( !row.layerOffsets || !row.layerHeights || !row.layerTypes ) {
		return terrainSoundName( row.types[index]! ) ?? UNCLASSIFIED_SOUND_SURFACE;
	}
	// Stacked floors (#5822): the step lands on the layer nearest the
	// pose's height, so an upper walkway answers its own surface. A
	// pose carrying no height reads the lowest layer, the answer the
	// grid gave before layers shipped.
	const start = row.layerOffsets[index]!, end = row.layerOffsets[index + 1]!;
	if ( start === end ) return UNCLASSIFIED_SOUND_SURFACE;
	const height = pose.y ?? -Infinity;
	let best = start;
	for ( let i = start + 1; i < end; i++ ) {
		if ( Math.abs( row.layerHeights[i]! - height ) < Math.abs( row.layerHeights[best]! - height ) ) best = i;
	}
	return terrainSoundName( row.layerTypes[best]! ) ?? UNCLASSIFIED_SOUND_SURFACE;
}
/*
================
sampleFootstepSurface

The footstep surface under a pose, with the dungeon floor grid read only
while the Experimental "Dungeon floor footsteps" row is on (port-only,
#5802): off, a dungeon pose is unclassified ground (DIRT) as #5538 left
it. Outdoor poses sample their rows either way.
================
*/
export function sampleFootstepSurface(
	rows: readonly SoundTerrain[],
	pose: Pose,
	dungeonFloors: boolean
): string {
	return sampleSoundTerrain( dungeonFloors || planeKindOf( pose.regionId ) !== "cave" ? rows : [], pose );
}
