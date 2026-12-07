/*
===========================================================================

prepareCellTerrainTexture.mjs - terrain sector lightmap publication

Parse each MAPT sector and publish its embedded texture through the shared
asset owner. Runtime metadata contains a URL rather than raw payload bytes.

===========================================================================
*/
import { MAPM_TILES_PER_AXIS } from "../constants.mjs";
import { publishTerrainLightmap } from "../assets/copyTerrainLightmaps.mjs";
import { parseJmxMapTerrainTexture } from "../jmx/JMXVMAPT1001.mjs";
import { buildGameTree, extractedGamePath } from "../../../lib/gameTree.mjs";
import { toHex16 } from "../paths.mjs";

/*
================
readJmxMapTerrainTextureSector

Exclude the parser's non-enumerable payload from runtime JSON; the texture
publisher owns those bytes and their public representation.
================
*/
export async function readJmxMapTerrainTextureSector(
	sectorX,
	sectorY,
	area
) {
	assertSectorByte( sectorX, "sectorX" );
	assertSectorByte( sectorY, "sectorY" );
	if ( typeof area !== "string" || area.length === 0 ) {
		throw new TypeError( "area must be a non-empty world asset namespace" );
	}

	const gamePath = `Map/${sectorY}/${sectorX}.t`;
	const parsed = parseJmxMapTerrainTexture( buildGameTree().read( gamePath ), gamePath );
	const lightmapPublicPath = await publishTerrainLightmap( area, sectorX, sectorY, parsed.embeddedTexturePayload );

	return {
		sectorId: toHex16( (sectorY << 8) | sectorX ),
		sectorX,
		sectorY,
		sourcePath: extractedGamePath( gamePath ),
		signature: parsed.signature,
		byteLength: parsed.byteLength,
		consumedBytes: parsed.consumedBytes,
		trailingByteLength: parsed.trailingByteLength,
		lightmapPublicPath,
		embeddedTexture: parsed.embeddedTexture,
		blockGrid: parsed.blockGrid,
		nativeLightByteCount: parsed.nativeLightByteCount,
		tilesPerBlockAxis: MAPM_TILES_PER_AXIS,
		blockCount: parsed.blocks.length,
		blocks: parsed.blocks
	};
}

/*
================
assertSectorByte
================
*/
function assertSectorByte( value, label ) {
	if ( !Number.isInteger( value ) || value < 0 || value > 0xff ) {
		throw new RangeError( `${label} must be an unsigned sector byte, received ${value}` );
	}
}
