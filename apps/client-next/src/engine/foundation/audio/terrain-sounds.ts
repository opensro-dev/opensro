/*
===========================================================================

terrain-sounds.ts - footstep surface types from the terrain tile textures

Decodes each region's tile texture ids and maps them to the native
footstep surface table, so a mover's pose selects its step sound.

===========================================================================
*/

import type { Pose } from "@/engine/contracts/gameplay";
import { base64Bytes } from "@/engine/foundation/assets/base64";

export interface SoundTerrain {
	readonly regionId: number;
	readonly types: Uint8Array;
}
interface TerrainSoundBundle {
	source: { sectorX: number; sectorY: number; };
	navmesh?: { regions: { dx: number; dz: number; tileTextureIds?: string; }[]; };
	terrainTextures: { tileCatalog: { referencedTiles: { textureId: number; flags?: number; }[]; }; };
}
// A sector's tile grid edge and tile size: 96 tiles of 20 world units.
const TILES_PER_AXIS = 96;
const TILE_SIZE = 20;
const TILE_COUNT = 9216;
// The native ground query answers every tile with its texture's surface
// classification; a texture with no classification is surface 0 (DIRT),
// the default decodeSoundTerrain already applies per tile. Ground the
// loaded bundle does not classify at all (dungeon floors carry no
// terrain tile grid) takes the same answer, so a footstep cue always
// has a surface to key on.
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
		if ( row.tileTextureIds!.length !== TILE_COUNT * 2 / 3 * 4 ) throw Error( "Invalid terrain sound tiles" );
		const bytes = base64Bytes( row.tileTextureIds! );
		if ( bytes.length !== TILE_COUNT * 2 ) throw Error( "Invalid terrain sound tiles" );
		const view = new DataView( bytes.buffer ), types = new Uint8Array( TILE_COUNT );
		for ( let i = 0; i < types.length; i++ ) types[i] = flags.get( view.getUint16( i * 2, true ) ) ?? 0;
		return { regionId, types };
	} );
}
/*
================
sampleSoundTerrain

The surface under a pose. A pose the loaded world does not classify
(no row for its region, or off the sector's tile grid) is unclassified
ground, not silence: the footstep selector keys on the surface, and an
empty answer would mute every step there (dungeons, #5538).
================
*/
export function sampleSoundTerrain( rows: readonly SoundTerrain[], pose: Pose ): string {
	const row = rows.find( row => row.regionId === pose.regionId );
	if ( !row ) return UNCLASSIFIED_SOUND_SURFACE;
	const x = Math.floor( pose.x / TILE_SIZE ), z = Math.floor( pose.z / TILE_SIZE );
	if ( x < 0 || x >= TILES_PER_AXIS || z < 0 || z >= TILES_PER_AXIS ) return UNCLASSIFIED_SOUND_SURFACE;
	return terrainSoundName( row.types[z * TILES_PER_AXIS + x]! ) ?? UNCLASSIFIED_SOUND_SURFACE;
}
